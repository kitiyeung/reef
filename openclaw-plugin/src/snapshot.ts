// The board as the Bar app reads it (GET /clawboard/v1/board): small, flat and already sorted, so the app on a
// 128 KiB heap does no work beyond drawing it. Contract: ../README.md, "Bar contract".
import type { Reason } from "./config.js";
import type { Card, Status } from "./workboard.js";

/** The Bar's columns, in the order the wheel walks them: what needs you first. */
export type Column = "review" | "blocked" | "running" | "ready" | "inbox" | "done";
export const COLUMNS: readonly Column[] = ["review", "blocked", "running", "ready", "inbox", "done"];

const COLUMN_OF: Record<Status, Column> = {
  review: "review",
  blocked: "blocked",
  running: "running",
  ready: "ready",
  triage: "inbox",
  backlog: "inbox",
  todo: "inbox",
  scheduled: "inbox",
  done: "done",
};

export interface BarCard {
  id: string;
  /** Column. */
  c: Column;
  /** Title, cut for the Bar. */
  t: string;
  /** Agent, or "" when unassigned. */
  a: string;
  /** 0 low, 1 normal, 2 high, 3 urgent. */
  p: number;
  /** Seconds in its column: since the worker started for a running card, else since the card entered its status. */
  age: number;
  /** Seconds since the worker's last heartbeat, or -1. */
  hb: number;
  /** The latest summary, comment, block reason or diagnostic, cut for the Bar; "" when none. */
  n: string;
  /**
   * Card version, sent back with actions so a stale press never moves a card that changed meanwhile: when the card
   * entered its status, so a heartbeat or a comment doesn't make a press stale.
   */
  u: number;
}

export interface BarBoard {
  v: 1;
  board: string;
  pollS: number;
  maxStarts: number;
  counts: Record<Column, number>;
  cards: BarCard[];
  reasons: string[];
}

export const MAX_TITLE = 64;
export const MAX_NOTE = 140;
export const MAX_PER_COLUMN = 5;
export const MAX_DONE = 3;
/** How long a note may stay once the board is over its budget. */
export const SHORT_NOTE = 60;
/**
 * The most a board answer may weigh. The Bar app has a 128 KiB heap and holds the old board while it parses the
 * new one: a 15 KB board ran it out of memory (#126), a 6 KB one peaked at about 97 KiB. Over the budget, every
 * column gives up its tail before any column goes, and each column's first card keeps its note (#175); the counts
 * still tell the whole story.
 */
export const MAX_BOARD_BYTES = 6 * 1024;

const PRIORITY: Record<string, number> = { low: 0, normal: 1, high: 2, urgent: 3 };

/** Text safe for a Bar font: one line, printable ASCII, no markdown noise, cut with a tilde. */
export function barText(value: string | undefined, max: number): string {
  if (!value) return "";
  const flat = value
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/`{1,3}|\*\*|__|^#+\s*/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/[^\x20-\x7E]/g, "")
    .trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}~`;
}

function latest<T extends { createdAt?: number; lastSeenAt?: number }>(items: T[] | undefined): T | undefined {
  if (!items || items.length === 0) return undefined;
  let best = items[0]!;
  for (const item of items) if ((item.createdAt ?? item.lastSeenAt ?? 0) >= (best.createdAt ?? best.lastSeenAt ?? 0)) best = item;
  return best;
}

/** The plugin's own comments (actions.ts) carry this; they are never the note, so the agent's summary stays. */
export const SIGNATURE = "on the BUSY Bar";

function signed(body: string): boolean {
  return body.includes(` ${SIGNATURE}.`) || body.includes(` ${SIGNATURE}: `);
}

/** What to say under the title: the newest of the comments and notifications, else a problem, else the notes. */
export function noteOf(card: Card): string {
  const m = card.metadata;
  const comment = latest(m?.comments?.filter((c) => !signed(c.body)));
  const notice = latest(m?.notifications);
  let text: string | undefined;
  if (comment && (!notice || comment.createdAt >= notice.createdAt)) text = comment.body;
  else if (notice) text = notice.message;
  if (!text && m?.stale) text = `Stale: ${m.stale.reason}`;
  if (!text) {
    const d = latest(m?.diagnostics);
    if (d) text = d.title;
  }
  if (!text) text = card.notes;
  return barText(text, MAX_NOTE);
}

/** Workboard's card history (its last 50 events). Not in `Card`: only the time a card entered its status is read. */
type Tracked = Card & { events?: Array<{ kind: string; at: number; fromStatus?: Status; toStatus?: Status }> };

/**
 * When the card entered its status: its last move (or its creation) into it. Every write bumps `updatedAt`, a
 * heartbeat or a comment included, so that is only the fallback once heartbeats have pushed the move out of the
 * card's 50 events (a done card falls back to `completedAt` first).
 */
export function enteredAt(card: Card): number {
  const events = (card as Tracked).events ?? [];
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if ((e.kind === "moved" || e.kind === "created") && e.toStatus === card.status && e.fromStatus !== e.toStatus) return e.at;
  }
  return (card.status === "done" ? card.completedAt : undefined) ?? card.updatedAt;
}

/** Where a card's age counts from: a running card's start, else when it entered its status. */
function since(card: Card): number {
  return (card.status === "running" ? card.startedAt : undefined) ?? enteredAt(card);
}

function order(column: Column, a: Card, b: Card): number {
  const pa = PRIORITY[a.priority ?? "normal"] ?? 1;
  const pb = PRIORITY[b.priority ?? "normal"] ?? 1;
  // Done: newest first. Running: most recently started first. Everything else: most urgent, then waiting longest.
  if (column === "done") return (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt);
  if (column === "running") return since(b) - since(a);
  return pb - pa || enteredAt(a) - enteredAt(b);
}

export function snapshot(
  cards: Card[],
  opts: { board: string; pollS: number; maxStarts: number; doneHours: number; reasons: Reason[]; now?: number },
): BarBoard {
  const now = opts.now ?? Date.now();
  const doneSince = now - opts.doneHours * 3_600_000;
  const byColumn: Record<Column, Card[]> = { review: [], blocked: [], running: [], ready: [], inbox: [], done: [] };
  for (const card of cards) {
    if (card.metadata?.archivedAt) continue;
    const column = COLUMN_OF[card.status];
    if (!column) continue;
    if (column === "done" && (card.completedAt ?? card.updatedAt) < doneSince) continue;
    byColumn[column].push(card);
  }
  const counts = { review: 0, blocked: 0, running: 0, ready: 0, inbox: 0, done: 0 } as Record<Column, number>;
  const out: BarCard[] = [];
  for (const column of COLUMNS) {
    const list = byColumn[column].sort((a, b) => order(column, a, b));
    counts[column] = list.length;
    for (const card of list.slice(0, column === "done" ? MAX_DONE : MAX_PER_COLUMN)) {
      const beat = card.metadata?.claim?.lastHeartbeatAt;
      out.push({
        id: card.id,
        c: column,
        t: barText(card.title, MAX_TITLE) || "(untitled)",
        a: barText(card.agentId, 12),
        p: PRIORITY[card.priority ?? "normal"] ?? 1,
        age: Math.max(0, Math.round((now - since(card)) / 1000)),
        hb: column === "running" && beat ? Math.max(0, Math.round((now - beat) / 1000)) : -1,
        n: noteOf(card),
        u: enteredAt(card),
      });
    }
  }
  const board: BarBoard = {
    v: 1,
    board: opts.board,
    pollS: opts.pollS,
    maxStarts: opts.maxStarts,
    counts,
    cards: out,
    reasons: opts.reasons.map((r) => r.label),
  };
  return fitBudget(board);
}

/** Bytes on the wire: titles and notes are printable ASCII, so string length is the byte count. */
export function boardBytes(board: BarBoard): number {
  return JSON.stringify(board).length;
}

/**
 * Sheds weight until the board fits MAX_BOARD_BYTES, sharing the cuts across columns: shorter notes on the cards
 * below each column's first, then each column down to 2 cards (the longest column first), then those notes, then
 * down to 1 card. Each column's first card keeps its note unless six cards with notes still don't fit. The size is
 * measured again after each cut: a few stringified 6 to 15 KB boards per poll, simpler than keeping a running count.
 */
function fitBudget(board: BarBoard): BarBoard {
  const cards = board.cards;
  const over = () => boardBytes(board) > MAX_BOARD_BYTES;
  const leads = (i: number) => i === 0 || cards[i - 1]!.c !== cards[i]!.c;
  /** Cuts notes to `max` chars (0: drops them) from the end up, on the columns' first cards or on the rest. */
  const cutNotes = (max: number, onLeads: boolean) => {
    for (let i = cards.length - 1; i >= 0 && over(); i--) {
      const card = cards[i]!;
      if (leads(i) === onLeads && card.n.length > max) card.n = max ? barText(card.n, max) : "";
    }
  };
  /** Drops the last card of the column showing the most cards (the later column on a tie) while it shows over `keep`. */
  const dropCards = (keep: number) => {
    while (over()) {
      let end = -1;
      let most = keep;
      for (let i = 0, start = 0; i < cards.length; i++) {
        if (cards[i + 1]?.c === cards[i]!.c) continue;
        const shown = i - start + 1;
        if (shown > keep && shown >= most) [end, most] = [i, shown];
        start = i + 1;
      }
      if (end < 0) return;
      cards.splice(end, 1);
    }
  };
  cutNotes(SHORT_NOTE, false);
  dropCards(2);
  cutNotes(0, false);
  dropCards(1);
  cutNotes(SHORT_NOTE, true);
  cutNotes(0, true);
  dropCards(0);
  return board;
}
