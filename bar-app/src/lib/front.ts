// The front screen (72x16, colour). It faces the room, so it is always public: Bolt on the left, the board's key
// number in bold and a line of counts beside it. Never a title, never an agent's words.
// Design: docs/design/README.md (Clawback's design, which Reef follows) and ../../README.md, "Design".
import type { Board, Trouble } from "./board";
import type { Element } from "./screen";
import { firstFit, fit } from "./text";

export type Mood = "idle" | "work" | "alert" | "sleep";
export type Shot = "snip" | "cheer";
/** A one-shot playing now; `n` counts them, so each one is a new element (see pinch()). */
export interface ShotNow {
  kind: Shot;
  n: number;
}
/** How long each one-shot plays before the mood's loop comes back. */
export const SHOT_MS: Record<Shot, number> = { snip: 1000, cheer: 1250 };

export const ANIM = { front: "animations/pinch.anim", back: "animations/pinch_back.anim" };

/** Front palette. Status colour goes on one element only; no text darker than #A0A0A0. */
export const FRONT = {
  text: "#FFFFFFFF",
  dim: "#A0A0A0FF",
  review: "#FFC400FF",
  blocked: "#FF6A5CFF",
  running: "#4CD964FF",
  info: "#5AB4FFFF",
};

export interface FrontState {
  board: Board | null;
  trouble: Trouble | null;
  loading: boolean;
  /** A one-shot that replaces the mood's loop for SHOT_MS. */
  shot: ShotNow | null;
  /** A short public word for an event ("Approved", "Go: 2"), on line one for a moment. */
  banner: { text: string; color: string } | null;
}

const TROUBLE_WORD: Record<Trouble, string> = { token: "Token?", workboard: "Board?", mismatch: "Update?", offline: "Offline", address: "Address?", gateway_auth: "Gateway?", gateway: "Board?", gateway_down: "Gateway?" };
const X = 19;
const W = 72 - X;

export function moodOf(board: Board | null, trouble: Trouble | null): Mood {
  if (trouble || !board) return trouble ? "sleep" : "idle";
  if (board.counts.review + board.counts.blocked > 0) return "alert";
  return board.counts.running > 0 ? "work" : "idle";
}

/** Bolt as one firmware animation: the app sends one element and the frames cost nothing more.
 * Each one-shot is a new element with its own id, and so is the loop after it: once a one-shot has played to its
 * end, the firmware no longer changes that element's section (seen on firmware 1.5.1), so reusing the id would
 * leave Bolt frozen on the shot's last frame. Loop-to-loop changes on one id work. */
export function pinch(id: string, display: "front" | "back", mood: Mood, shot: ShotNow | null, x: number, y: number): Element {
  const path = display === "front" ? ANIM.front : ANIM.back;
  return shot
    ? { id: `${id}_s${shot.n}`, type: "animation", path, x, y, display, section: shot.kind, loop: false }
    : { id, type: "animation", path, x, y, display, section: mood, loop: true };
}

function text(id: string, value: string, font: string, y: number, color: string): Element {
  return { id, type: "text", text: value, font, x: X, y, align: "top_left", color, display: "front" };
}

/** "3 working, 2 ready": the counts that line one doesn't already say, most urgent first. */
function rest(b: Board, skip: string): string {
  const parts: string[] = [];
  const add = (key: string, n: number, word: string) => {
    if (key !== skip && n > 0) parts.push(`${n} ${word}`);
  };
  add("blocked", b.counts.blocked, "blocked");
  add("running", b.counts.running, "working");
  add("ready", b.counts.ready, "ready");
  add("inbox", b.counts.inbox, "new");
  add("done", b.counts.done, "done");
  let out = parts.join(", ");
  // Drop the least urgent counts until the line fits beside Bolt.
  while (parts.length > 1 && fit(out, W) !== out) {
    parts.pop();
    out = parts.join(", ");
  }
  return fit(out || "Nothing waiting", W);
}

/** Line one for a count, longest first: "12 blocked", "12 block.", "12". */
function count(n: number, word: string, short: string): string[] {
  return [`${n} ${word}`, `${n} ${short}`, `${n}`];
}

export function front(s: FrontState): Element[] {
  const b = s.board;
  const out: Element[] = [pinch("f_pinch", "front", moodOf(b, s.trouble), s.shot, 0, 0)];
  /** Line one is drawn in bold, so it is measured in bold: the first choice that fits. Each advance ends in a blank
   * spacing column, which may fall off the screen's edge, hence W + 1. */
  const lines = (one: string | string[], color: string, two: string) => {
    out.push(text("f_l1", firstFit(typeof one === "string" ? [one] : one, W + 1, "bold"), "bold", -1, color));
    out.push(text("f_l2", two, "small", 8, FRONT.dim));
  };
  if (s.loading) lines("-- cards", FRONT.text, "--");
  else if (s.trouble || !b) lines(TROUBLE_WORD[s.trouble ?? "offline"], FRONT.review, "see back");
  else if (s.banner) lines(s.banner.text, s.banner.color, rest(b, ""));
  else if (b.counts.review > 0) lines(count(b.counts.review, "review", "rev."), FRONT.review, rest(b, "review"));
  else if (b.counts.blocked > 0) lines(count(b.counts.blocked, "blocked", "block."), FRONT.blocked, rest(b, "blocked"));
  else if (b.counts.running > 0) lines(count(b.counts.running, "working", "work."), FRONT.running, rest(b, "running"));
  else if (b.counts.ready > 0) lines(count(b.counts.ready, "ready", "ready"), FRONT.info, rest(b, "ready"));
  else lines("All clear", FRONT.text, rest(b, ""));
  return out;
}
