// The board as the Reef plugin sends it (GET /clawboard/v1/board), checked field by field: the app trusts
// nothing it did not check, and keeps only what it draws.

export type Column = "review" | "blocked" | "running" | "ready" | "inbox" | "done";
/** The order the wheel walks the columns: what needs you first. */
export const COLUMNS: readonly Column[] = ["review", "blocked", "running", "ready", "inbox", "done"];

export type Action = "approve" | "queue" | "retry" | "run" | "return";
/** What is wrong when there is no board. */
export type Trouble = "token" | "offline" | "workboard" | "mismatch" | "address" | "gateway_auth" | "gateway" | "gateway_down";

/** What Start does on a card in each column, and how the hint names it; null: nothing. */
export const START: Record<Column, { action: Action; label: string } | null> = {
  review: { action: "approve", label: "approve" },
  blocked: { action: "retry", label: "retry" },
  running: null,
  ready: { action: "run", label: "run" },
  inbox: { action: "queue", label: "queue it" },
  done: null,
};

/** Cards in review or blocked can be sent back with a reason (Hold OK). */
export function canSendBack(column: Column): boolean {
  return column === "review" || column === "blocked";
}

export function zeroCounts(): Record<Column, number> {
  return { review: 0, blocked: 0, running: 0, ready: 0, inbox: 0, done: 0 };
}

export interface Card {
  id: string;
  c: Column;
  /** Title. */
  t: string;
  /** Agent, or "". */
  a: string;
  /** Priority 0-3. */
  p: number;
  /** Seconds since the card changed, when read. */
  age: number;
  /** Seconds since the last heartbeat when read, or -1. */
  hb: number;
  /** Latest summary or reason, or "". */
  n: string;
  /** Card version, sent back with actions. */
  u: number;
}

export interface Board {
  counts: Record<Column, number>;
  cards: Card[];
  reasons: string[];
  maxStarts: number;
  pollS: number;
  /** Date.now() when this board was read, so ages keep counting between reads. */
  readAt: number;
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

function int(v: unknown, fallback: number): number {
  return typeof v === "number" && isFinite(v) ? Math.round(v) : fallback;
}

export function readBoard(raw: unknown): Board {
  if (!raw || typeof raw !== "object") throw new Error("not an object");
  const o = raw as Record<string, unknown>;
  if (o.v !== 1) throw new Error("unknown board version");
  const counts = zeroCounts();
  const rawCounts = (o.counts ?? {}) as Record<string, unknown>;
  for (const c of COLUMNS) counts[c] = Math.max(0, int(rawCounts[c], 0));
  const cards: Card[] = [];
  if (Array.isArray(o.cards)) {
    for (const item of o.cards.slice(0, 48)) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const c = r.c as Column;
      const id = str(r.id, 128);
      if (!id || COLUMNS.indexOf(c) < 0) continue;
      cards.push({ id, c, t: str(r.t, 80) || "(untitled)", a: str(r.a, 16), p: int(r.p, 1), age: int(r.age, 0), hb: int(r.hb, -1), n: str(r.n, 160), u: int(r.u, 0) });
    }
  }
  const reasons = Array.isArray(o.reasons) ? o.reasons.filter((r): r is string => typeof r === "string").slice(0, 6).map((r) => r.slice(0, 24)) : [];
  return {
    counts,
    cards,
    reasons: reasons.length > 0 ? reasons : ["Needs changes"],
    maxStarts: Math.max(1, int(o.maxStarts, 3)),
    pollS: Math.min(300, Math.max(3, int(o.pollS, 10))),
    readAt: Date.now(),
  };
}

