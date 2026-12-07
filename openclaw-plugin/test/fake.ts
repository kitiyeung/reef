// An in-memory Workboard for tests, with the same status rules the real one enforces for these calls.
import type { Card, Status, Workboard } from "../src/workboard.js";

export function card(id: string, status: Status, extra: Partial<Card> = {}): Card {
  return { id, title: `Card ${id}`, status, priority: "normal", updatedAt: 1000, ...extra };
}

export function fakeWorkboard(cards: Card[]) {
  const calls: string[] = [];
  let clock = Date.now();
  const find = (id: string) => {
    const c = cards.find((x) => x.id === id);
    if (!c) throw new Error(`card not found: ${id}`);
    return c;
  };
  const board: Workboard & { calls: string[]; cards: Card[]; fail?: string } = {
    calls,
    cards,
    async list(boardId, since) {
      calls.push(`list ${boardId}${since !== undefined ? " since" : ""}`);
      if (board.fail) throw new Error(board.fail);
      return { cards, revision: { r: clock } };
    },
    async move(id, status: Status, expected) {
      calls.push(`move ${id} ${status}`);
      const c = find(id);
      if (expected !== undefined && c.updatedAt !== expected) throw new Error("card changed");
      c.status = status;
      c.updatedAt = ++clock;
      return c;
    },
    async comment(id, body) {
      calls.push(`comment ${id} ${body}`);
      const c = find(id);
      c.metadata = { ...c.metadata, comments: [...(c.metadata?.comments ?? []), { body, createdAt: ++clock }] };
      c.updatedAt = clock;
    },
    async start(id) {
      calls.push(`start ${id}`);
      const c = find(id);
      if (c.status !== "ready") throw new Error("not ready");
      c.status = "running";
    },
    async dispatch(boardId, max) {
      calls.push(`dispatch ${boardId} ${max}`);
      let started = 0;
      for (const c of cards) if (c.status === "ready" && started < max) (c.status = "running"), started++;
      return { started, promoted: 0, failed: 0 };
    },
  };
  return board;
}
