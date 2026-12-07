// readBoard trusts nothing: every field is checked, bounded or dropped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readBoard } from "../src/lib/board.ts";

test("readBoard refuses what is not a version 1 board", () => {
  assert.throws(() => readBoard(null));
  assert.throws(() => readBoard("board"));
  assert.throws(() => readBoard({ v: 2 }));
});

test("readBoard keeps checked cards and fills defaults", () => {
  const b = readBoard({
    v: 1,
    counts: { review: 2, blocked: -1, running: 1.6, ready: "3" },
    cards: [
      { id: "a", c: "review", t: "Fix it", a: "main", p: 2, age: 5, hb: -1, n: "ok", u: 7 },
      { id: "b", c: "nowhere", t: "Bad column" },
      { c: "ready", t: "No id" },
      null,
      { id: "c", c: "ready" },
    ],
    maxStarts: 0,
    pollS: 1,
  });
  assert.deepEqual(b.counts, { review: 2, blocked: 0, running: 2, ready: 0, inbox: 0, done: 0 });
  assert.deepEqual(
    b.cards.map((c) => c.id),
    ["a", "c"],
  );
  assert.deepEqual(b.cards[1], { id: "c", c: "ready", t: "(untitled)", a: "", p: 1, age: 0, hb: -1, n: "", u: 0 });
  assert.deepEqual(b.reasons, ["Needs changes"]);
  assert.equal(b.maxStarts, 1);
  assert.equal(b.pollS, 3);
});

test("readBoard bounds lengths and list sizes", () => {
  const cards = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, c: "inbox", t: "x".repeat(200), a: "agent-with-a-long-name", n: "n".repeat(500) }));
  const b = readBoard({ v: 1, cards, reasons: ["one", 2, "a reason label that is far too long"], pollS: 9999 });
  assert.equal(b.cards.length, 48);
  assert.equal(b.cards[0]!.t.length, 80);
  assert.equal(b.cards[0]!.a.length, 16);
  assert.equal(b.cards[0]!.n.length, 160);
  assert.deepEqual(b.reasons, ["one", "a reason label that is f"]);
  assert.equal(b.pollS, 300);
});
