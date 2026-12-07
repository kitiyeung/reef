// The back screen (160x80, 16 grays). It faces the person at the desk and is private by default; when the settings
// make it public it shows columns, counts, agents and ages, never a card's title or what an agent wrote.
// Layout follows Clawback's design (docs/design/README.md): a small-caps caption, the content, and a hint row with
// each key in white and its action in gray. The firmware's status icons take the right column, so nothing goes past
// x 146; the scrollbar sits at x 144-145. No `tiny` font: it reads poorly on the back.
import { START, canSendBack, type Board, type Card, type Column, type Trouble } from "./board";
import { pinch, type Mood, type ShotNow } from "./front";
import type { Element } from "./screen";
import { fit, widthOf, wrap } from "./text";

export type View = "list" | "detail" | "reasons" | "dispatch";

export interface BackState {
  board: Board | null;
  trouble: Trouble | null;
  loading: boolean;
  demo: boolean;
  /** The last reads failed: the board is the last one read. */
  stale: boolean;
  /** False when the back screen may face other people. */
  private: boolean;
  view: View;
  /** Index into board.cards. */
  selected: number;
  /** Index into board.reasons, in the send-back picker. */
  reason: number;
  /** A short line that replaces the key hints for a moment, after an action. */
  note: string | null;
  /** The card waiting for a second Start before it is approved or a worker is started on it. */
  confirm: string | null;
  shot: ShotNow | null;
  now: number;
}

/** Back grays: meaning never rides on shade alone, and no text is darker than #666666. */
const C = { text: "#FFFFFFFF", dim: "#AAAAAAFF", faint: "#666666FF", track: "#333333FF" };
/** Right edge of content; the scrollbar is at 144-145. */
const RIGHT = 142;

const NAME: Record<Column, string> = { review: "In review", blocked: "Blocked", running: "Working", ready: "Ready", inbox: "Inbox", done: "Done" };

/** A 7x7 mark per column, so the list says where each card is without words: review is an eye on it (you look),
 * blocked a stop square, working a play arrow, ready an open ring, inbox a tray, done a tick. */
const GLYPH: Record<Column, string[]> = {
  review: ["..###..", ".#...#.", "#..#..#", "#.###.#", "#..#..#", ".#...#.", "..###.."],
  blocked: ["#######", "#######", "##...##", "##...##", "##...##", "#######", "#######"],
  running: ["##.....", "####...", "######.", "#######", "######.", "####...", "##....."],
  ready: ["..###..", ".#...#.", "#.....#", "#.....#", "#.....#", ".#...#.", "..###.."],
  inbox: ["#.....#", "#.....#", "#.....#", "###.###", "#..#..#", "#.....#", "#######"],
  done: [".......", "......#", ".....##", "#...##.", "##.##..", ".###...", "..#...."],
};

function xpm(rows: string[], color: string): string {
  return ["! XPM2", `${rows[0]!.length} ${rows.length} 2 1`, ". c none", `# c ${color.slice(0, 7)}`].concat(rows).join("\n");
}

const GLYPHS: Record<string, string> = {};
function glyph(column: Column, on: boolean): string {
  const key = `${column}${on ? 1 : 0}`;
  return (GLYPHS[key] ??= xpm(GLYPH[column], on ? C.text : C.faint));
}

function text(id: string, value: string, font: string, x: number, y: number, color: string, extra?: Record<string, unknown>): Element {
  return { id, type: "text", text: value || " ", font, x, y, align: "top_left", color, display: "back", ...extra };
}

function rect(id: string, x: number, y: number, width: number, height: number, color: string): Element {
  return { id, type: "rectangle", x, y, width, height, fill: "solid", fill_colors: [color], border_width: 0, display: "back" };
}

/** The top row: a small-caps caption in gray, a position or tag on the right in faint gray, and a rule. */
function caption(left: string, right: string): Element[] {
  const r = right.toUpperCase();
  const out = [text("b_cap", fit(left.toUpperCase(), RIGHT - 4 - (r ? widthOf(r) + 6 : 0)), "small", 2, 1, C.dim)];
  if (r) out.push(text("b_capR", r, "small", RIGHT, 1, C.faint, { align: "top_right" }));
  out.push(rect("b_rule", 0, 11, 146, 1, C.track));
  return out;
}

/** The bottom row: each key in white, its action in gray, small caps. Pairs drop from the end until the row fits.
 * A note (the answer to a press) replaces it for a moment. */
function hints(s: BackState, pairs: Array<[string, string]>): Element[] {
  if (s.note) return [text("b_h0k", fit(s.note, RIGHT), "small", 2, 70, C.text)];
  const width = (list: Array<[string, string]>) => list.reduce((sum, [k, a]) => sum + widthOf(k.toUpperCase()) + 3 + widthOf(a.toUpperCase()) + 7, -7);
  let shown = pairs;
  while (shown.length > 1 && 2 + width(shown) > RIGHT) shown = shown.slice(0, -1);
  const out: Element[] = [];
  let x = 2;
  shown.forEach(([key, action], i) => {
    const k = key.toUpperCase();
    const a = action.toUpperCase();
    out.push(text(`b_h${i}k`, k, "small", x, 70, C.text));
    x += widthOf(k) + 3;
    out.push(text(`b_h${i}a`, a, "small", x, 70, C.faint));
    x += widthOf(a) + 7;
  });
  return out;
}

/** "45s", "12m", "3h", "2d". */
export function span(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** Seconds since the board was read, so ages keep counting between reads. */
function since(s: BackState): number {
  return s.board ? (s.now - s.board.readAt) / 1000 : 0;
}

function title(card: Card, s: BackState): string {
  const mark = card.p >= 3 ? "!! " : card.p === 2 ? "! " : "";
  return s.private ? `${mark}${card.t}` : `${mark}Card${card.a ? ` for ${card.a}` : ""}`;
}

function noteOf(card: Card, s: BackState): string {
  return s.private ? card.n || "No summary yet." : "Details hidden: this screen is public.";
}

/** One line on where the card stands: who, how long, and for a working card its last heartbeat; while a second
 * Start is awaited, what it will do. */
export function status(card: Card, s: BackState): string {
  if (s.confirm === card.id) return `Press Start again to ${START[card.c]?.label ?? "go on"}.`;
  const who = card.a || "unassigned";
  const age = span(card.age + since(s));
  switch (card.c) {
    case "review":
      return `${who}, waiting ${age} for you`;
    case "blocked":
      return `${who}, blocked ${age}`;
    case "running":
      return `${who}, working ${age}${card.hb >= 0 ? `, beat ${span(card.hb + since(s))} ago` : ""}`;
    case "ready":
      return `${who}, ready ${age}`;
    case "inbox":
      return `${who}, in the inbox ${age}`;
    case "done":
      return `${who}, done ${age} ago`;
  }
}

/** Keys for a card: what Start does, opening it, and what holding does. */
function cardKeys(card: Card | undefined, s: BackState, open: string): Array<[string, string]> {
  if (!card) return [["Hold Start", "dispatch"], ["Back", "quit"]];
  if (s.confirm === card.id) return [["Start", card.c === "ready" ? "run now" : "approve"], ["Back", "cancel"]];
  const keys: Array<[string, string]> = [];
  const step = START[card.c];
  if (step) keys.push(["Start", step.label]);
  // Holding comes before OK: it is the one action that can't be found by pressing around.
  keys.push(canSendBack(card.c) ? ["Hold OK", "return"] : ["Hold Start", "dispatch"]);
  keys.push(["OK", open]);
  return keys;
}

/** Where this card sits in its column: "2 of 5". */
function place(s: BackState, card: Card): string {
  const b = s.board!;
  let n = 0;
  for (let i = 0; i <= s.selected; i++) if (b.cards[i]!.c === card.c) n++;
  return `${NAME[card.c]} ${n} of ${b.counts[card.c]}`;
}

const ROWS = 4;
const ROW_Y = 13;
const ROW_H = 9;

function scrollbar(at: number, count: number, top: number, height: number): Element[] {
  if (count < 2) return [];
  const thumb = Math.max(4, Math.round(height / count));
  return [rect("b_sb", 144, top, 2, height, C.track), rect("b_sbt", 144, top + Math.round(((height - thumb) * at) / (count - 1)), 2, thumb, C.dim)];
}

function list(s: BackState, card: Card): Element[] {
  const cards = s.board!.cards;
  const out = caption(place(s, card), `${s.stale ? "stale  " : s.demo ? "demo  " : ""}${s.selected + 1}/${cards.length}`);
  // The window walks the whole board in attention order; a mark on each row says its column.
  const first = Math.max(0, Math.min(s.selected - 1, cards.length - ROWS));
  for (let r = 0; r < ROWS; r++) {
    const c = cards[first + r];
    if (!c) continue;
    const y = ROW_Y + r * ROW_H;
    const on = c === card;
    const age = span(c.age + since(s));
    if (on) out.push(rect("b_sel", 0, y, 2, ROW_H - 1, C.text));
    out.push({ id: `b_g${r}`, type: "xpmbitmap", data: glyph(c.c, on), x: 4, y: y + 1, display: "back" });
    out.push(text(`b_row${r}`, fit(title(c, s), RIGHT - 14 - widthOf(age) - 4), "small", 14, y, on ? C.text : C.dim));
    out.push(text(`b_age${r}`, age, "small", RIGHT, y, on ? C.dim : C.faint, { align: "top_right" }));
  }
  out.push(...scrollbar(s.selected, cards.length, ROW_Y, ROWS * ROW_H - 1));
  out.push(rect("b_rule2", 0, 50, 146, 1, C.track));
  out.push(text("b_d1", fit(status(card, s), RIGHT), "small", 2, 52, C.dim));
  const note = noteOf(card, s);
  // Long text scrolls by itself (the firmware animates it); short text stays still.
  const scroll = widthOf(note) > RIGHT ? { width: RIGHT - 2, scroll_rate: 1200, scroll_start_delay: 1500, scroll_repeat_delay: 2500 } : {};
  out.push(text("b_d2", note, "small", 2, 61, C.text, scroll));
  return out.concat(hints(s, cardKeys(card, s, "open")));
}

function detail(s: BackState, card: Card): Element[] {
  const out = caption(place(s, card), card.a || "");
  wrap(title(card, s), RIGHT, 2).forEach((line, i) => out.push(text(`b_t${i}`, line, "small", 2, 14 + i * 9, C.text)));
  out.push(text("b_s", fit(status(card, s), RIGHT), "small", 2, 33, C.dim));
  wrap(noteOf(card, s), RIGHT, 3).forEach((line, i) => out.push(text(`b_n${i}`, line, "small", 2, 43 + i * 9, card.n && s.private ? C.text : C.faint)));
  return out.concat(hints(s, cardKeys(card, s, "close")));
}

function reasons(s: BackState, card: Card): Element[] {
  const out = caption(s.private ? `Send back: ${card.t}` : "Send back this card", "");
  const rs = s.board!.reasons;
  const top = Math.max(0, Math.min(s.reason - 2, rs.length - 6));
  for (let r = 0; r < Math.min(rs.length, 6); r++) {
    const i = top + r;
    const y = 13 + r * 9;
    const on = i === s.reason;
    if (on) out.push(rect("b_sel", 0, y, 2, 8, C.text));
    out.push(text(`b_row${r}`, fit(rs[i]!, RIGHT - 6), "small", 6, y, on ? C.text : C.dim));
  }
  if (rs.length > 6) out.push(...scrollbar(s.reason, rs.length, 13, 53));
  return out.concat(hints(s, [["Start", "send back"], ["Back", "cancel"]]));
}

/** Bolt at 2x on the left, a few lines beside it. */
function scene(s: BackState, mood: Mood, head: string, lines: string[], keys: Array<[string, string]>): Element[] {
  const out = caption("Reef", s.demo ? "demo" : "");
  out.push(pinch("b_pinch", "back", mood, s.shot, 4, 20));
  out.push(text("b_m0", fit(head, 100), "small", 42, 16, C.text));
  const body = wrap(lines.join(" "), 100, 4);
  body.forEach((line, i) => out.push(text(`b_m${i + 1}`, line, "small", 42, 27 + i * 9, C.dim)));
  return out.concat(hints(s, keys));
}

const TROUBLE: Record<Trouble, [string, string]> = {
  token: ["Token refused", "Paste the token from the listener-token file that clawboard_status names."],
  workboard: ["Workboard is off", "The plugin is up but can't reach Workboard. Run: openclaw plugins enable workboard"],
  mismatch: ["Can't read the board", "Update the app and the plugin to the same version. Retrying by itself."],
  offline: ["Can't reach the plugin", "Check the listener address in the app's settings. Retrying by itself."],
  address: ["Address not valid", "Fix the listener address in the app's settings. It looks like http://host:port."],
  gateway_auth: ["Gateway refused", "The gateway refused the plugin's token. Check clawboard's gateway.token."],
  gateway: ["Workboard refused", "The gateway refused the plugin. Its log says why. Retrying by itself."],
  gateway_down: ["Gateway not answering", "The plugin is up but can't reach the gateway. Retrying by itself."],
};

function dispatch(s: BackState): Element[] {
  const b = s.board!;
  const n = Math.min(b.counts.ready, b.maxStarts);
  const body =
    b.counts.ready > 0
      ? `Starts up to ${n} worker${n === 1 ? "" : "s"} from ${b.counts.ready} ready, one per agent.`
      : "Nothing is ready. A pass still promotes cards whose parents are done.";
  return scene(s, "work", "Run a dispatch pass?", [body], [["Start", "dispatch"], ["Back", "cancel"]]);
}

/** While the first read is on its way: the list's layout with gray bars in place of text, so nothing jumps. */
function skeleton(): Element[] {
  const out = caption("Reef", "");
  for (let r = 0; r < ROWS; r++) {
    out.push(rect(`b_k${r}`, 4, ROW_Y + r * ROW_H + 2, 7, 5, C.track));
    out.push(rect(`b_kt${r}`, 14, ROW_Y + r * ROW_H + 2, 70 + ((r * 23) % 40), 5, C.track));
  }
  out.push(rect("b_rule2", 0, 50, 146, 1, C.track));
  out.push(text("b_d1", "Reading your Workboard...", "small", 2, 52, C.dim));
  return out;
}

export function back(s: BackState): Element[] {
  if (s.loading) return skeleton();
  if (!s.board) {
    const [head, body] = TROUBLE[s.trouble ?? "offline"];
    return scene(s, "sleep", head, [body], [["Start", "try now"], ["Back", "quit"]]);
  }
  const card = s.board.cards[s.selected];
  if (s.view === "dispatch") return dispatch(s);
  if (!card) return scene(s, "idle", "All clear", ["The board is empty. Ask an agent to add cards."], [["Hold Start", "dispatch"], ["Back", "quit"]]);
  if (s.view === "reasons") return reasons(s, card);
  if (s.view === "detail") return detail(s, card);
  return list(s, card);
}
