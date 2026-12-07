import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_REASONS } from "../src/config.js";
import { barText, boardBytes, noteOf, snapshot, COLUMNS, MAX_BOARD_BYTES, MAX_PER_COLUMN, MAX_DONE, SHORT_NOTE } from "../src/snapshot.js";
import type { Card } from "../src/workboard.js";
import { card } from "./fake.js";

const NOW = 10_000_000;
const OPTS = { board: "default", pollS: 10, maxStarts: 3, doneHours: 24, reasons: DEFAULT_REASONS, now: NOW };

test("statuses map to the Bar's columns, attention first", () => {
  const s = snapshot(
    [card("t", "triage"), card("b", "backlog"), card("s", "scheduled"), card("r", "ready"), card("run", "running"), card("rev", "review"), card("x", "blocked"), card("d", "done", { completedAt: NOW - 1000 }), card("o", "todo")],
    OPTS,
  );
  assert.deepEqual(s.cards.map((c) => c.c), ["review", "blocked", "running", "ready", "inbox", "inbox", "inbox", "inbox", "done"]);
  assert.deepEqual(s.counts, { review: 1, blocked: 1, running: 1, ready: 1, inbox: 4, done: 1 });
  assert.deepEqual(s.reasons, DEFAULT_REASONS.map((r) => r.label));
  assert.equal(s.v, 1);
});

test("order: urgent first then waiting longest; running and done newest first", () => {
  const s = snapshot(
    [
      card("old", "review", { updatedAt: NOW - 9000 }),
      card("new", "review", { updatedAt: NOW - 1000 }),
      card("urgent", "review", { updatedAt: NOW - 100, priority: "urgent" }),
      card("low", "review", { updatedAt: NOW - 99999, priority: "low" }),
      card("r1", "running", { startedAt: NOW - 5000 }),
      card("r2", "running", { startedAt: NOW - 10 }),
      card("d1", "done", { completedAt: NOW - 5000 }),
      card("d2", "done", { updatedAt: NOW - 10 }),
    ],
    OPTS,
  );
  assert.deepEqual(s.cards.map((c) => c.id), ["urgent", "old", "new", "low", "r2", "r1", "d2", "d1"]);
});

test("caps per column, old done and archived cards left out, counts stay true", () => {
  const many = Array.from({ length: 12 }, (_, i) => card(`r${i}`, "ready"));
  const done = Array.from({ length: 8 }, (_, i) => card(`d${i}`, "done", { completedAt: NOW - i }));
  const s = snapshot([...many, ...done, card("ancient", "done", { completedAt: NOW - 25 * 3_600_000 }), card("arch", "review", { metadata: { archivedAt: 1 } })], OPTS);
  assert.equal(s.counts.ready, 12);
  assert.equal(s.cards.filter((c) => c.c === "ready").length, MAX_PER_COLUMN);
  assert.equal(s.counts.done, 8);
  assert.equal(s.cards.filter((c) => c.c === "done").length, MAX_DONE);
  assert.equal(s.counts.review, 0);
});

test("card fields: age, heartbeat, priority, version, empty title", () => {
  const [c] = snapshot([card("a", "running", { title: "", updatedAt: NOW - 61_000, priority: "high", agentId: "main", metadata: { claim: { lastHeartbeatAt: NOW - 5000 } } })], OPTS).cards;
  assert.deepEqual(c, { id: "a", c: "running", t: "(untitled)", a: "main", p: 2, age: 61, hb: 5, n: "", u: NOW - 61_000 });
  const [d] = snapshot([card("b", "ready")], OPTS).cards;
  assert.equal(d!.hb, -1);
  // A claim's heartbeat is left behind when the card moves on; only a running card shows one.
  const [r] = snapshot([card("c", "review", { metadata: { claim: { lastHeartbeatAt: NOW - 5000 } } })], OPTS).cards;
  assert.equal(r!.hb, -1);
});

const moved = (at: number, fromStatus: string | undefined, toStatus: string, kind = "moved") => ({ kind, at, fromStatus, toStatus });

test("ages count from the start or the move into the status, not from the last heartbeat or comment (#132)", () => {
  const beat = { lastHeartbeatAt: NOW - 1000 };
  const cards = [
    // A heartbeat bumps updatedAt; a running card ages from its start.
    card("run", "running", { startedAt: NOW - 600_000, updatedAt: NOW - 1000, metadata: { claim: beat } }),
    // A comment bumps updatedAt; a review card ages from its move into review, not from a reorder within it.
    card("rev", "review", { updatedAt: NOW - 2000, events: [moved(NOW - 900_000, "running", "review"), moved(NOW - 5000, "review", "review"), moved(NOW - 2000, undefined, "review", "commented")] } as never),
    card("new", "todo", { updatedAt: NOW - 1000, events: [moved(NOW - 120_000, undefined, "todo", "created")] } as never),
    // Heartbeats pushed the move out of the card's events: done falls back to completedAt, the rest to updatedAt.
    card("done", "done", { completedAt: NOW - 300_000, updatedAt: NOW - 1000 }),
    card("blk", "blocked", { updatedAt: NOW - 7000, events: [moved(NOW - 7000, "review", "running")] } as never),
  ];
  const s = snapshot(cards, OPTS);
  const age = (id: string) => s.cards.find((c) => c.id === id)!.age;
  assert.deepEqual([age("run"), age("rev"), age("new"), age("done"), age("blk")], [600, 900, 120, 300, 7]);
  assert.equal(s.cards.find((c) => c.id === "rev")!.u, NOW - 900_000);
});

test("in a column, the card that has waited longest in it comes first, whatever touched it since", () => {
  const s = snapshot(
    [
      card("touched", "review", { updatedAt: NOW - 10, events: [moved(NOW - 9000, "running", "review")] } as never),
      card("fresh", "review", { updatedAt: NOW - 5000, events: [moved(NOW - 5000, "running", "review")] } as never),
    ],
    OPTS,
  );
  assert.deepEqual(s.cards.map((c) => c.id), ["touched", "fresh"]);
});

test("the plugin's own comments are never the note: the agent's summary stays (#132)", () => {
  const comments = [
    { body: "Shipped: 3 files changed", createdAt: 1 },
    { body: "Approved on the BUSY Bar.", createdAt: 2 },
    { body: "Sent back on the BUSY Bar: Needs changes.", createdAt: 3 },
    { body: "Retry requested on the BUSY Bar.", createdAt: 4 },
  ];
  assert.equal(noteOf(card("a", "done", { metadata: { comments } })), "Shipped: 3 files changed");
  assert.equal(noteOf(card("a", "done", { notes: "Spec", metadata: { comments: comments.slice(1) } })), "Spec");
  assert.equal(noteOf(card("a", "review", { metadata: { comments: [{ body: "Tried it on the BUSY Bar today", createdAt: 1 }] } })), "Tried it on the BUSY Bar today");
});

test("barText flattens markdown and unicode, cuts with a tilde", () => {
  assert.equal(barText("## **Fix** the `login` [test](http://x) — now…\n\nok", 80), "Fix the login test - now... ok");
  assert.equal(barText("café ‘q’ “d” \u{1F600}", 80), "caf 'q' \"d\"");
  assert.equal(barText("abcdefghij", 5), "abcd~");
  assert.equal(barText(undefined, 5), "");
});

test("noteOf picks the newest comment or notification, then problems, then notes", () => {
  assert.equal(noteOf(card("a", "review", { metadata: { comments: [{ body: "old", createdAt: 1 }, { body: "new", createdAt: 3 }], notifications: [{ message: "note", createdAt: 2 }] } })), "new");
  assert.equal(noteOf(card("a", "review", { metadata: { comments: [{ body: "c", createdAt: 1 }], notifications: [{ message: "Done: 3 files", createdAt: 2 }] } })), "Done: 3 files");
  assert.equal(noteOf(card("a", "running", { metadata: { stale: { reason: "no activity" } } })), "Stale: no activity");
  assert.equal(noteOf(card("a", "blocked", { metadata: { diagnostics: [{ title: "Run failed", lastSeenAt: 1 }] } })), "Run failed");
  assert.equal(noteOf(card("a", "todo", { notes: "Spec here" })), "Spec here");
  assert.equal(noteOf(card("a", "todo")), "");
});

const STATUSES = ["todo", "ready", "running", "blocked", "review", "done"] as const;
const LONG = '"quoted" '.repeat(30);

/** Ten cards in each column, every title and note long and full of quotes. */
function fullBoard(): Card[] {
  return STATUSES.flatMap((status) =>
    Array.from({ length: 10 }, (_, i) =>
      card(crypto.randomUUID(), status, { title: LONG, notes: LONG, completedAt: NOW - i, updatedAt: NOW - i }),
    ),
  );
}

test("a full board with long, quote-heavy text stays under the Bar's budget (#126)", () => {
  const s = snapshot(fullBoard(), OPTS);
  assert.ok(boardBytes(s) <= MAX_BOARD_BYTES, `board is ${boardBytes(s)} bytes`);
  assert.equal(s.cards[0]!.c, "review");
  assert.equal(s.counts.ready, 10);
});

test("a full board shares the budget: every column keeps cards, each first card its note (#175)", () => {
  const s = snapshot(fullBoard(), OPTS);
  const shown = (column: string) => s.cards.filter((c) => c.c === column);
  for (const column of COLUMNS) {
    assert.ok(shown(column).length >= 1, `${column} keeps a card`);
    assert.ok(shown(column)[0]!.n.length > 0, `${column}'s first card keeps its note`);
  }
  // No column is cut further than another: the longest shows at most one card more than the shortest.
  const sizes = COLUMNS.map((c) => shown(c).length);
  assert.ok(Math.max(...sizes) - Math.min(...sizes) <= 1, `columns ${sizes.join(",")}`);
});

test("over budget, notes are shortened before any card goes", () => {
  const cards = STATUSES.flatMap((status) =>
    Array.from({ length: MAX_PER_COLUMN }, (_, i) => card(`${status}${i}`, status, { title: "t".repeat(40), notes: "n".repeat(140), completedAt: NOW - i })),
  );
  const s = snapshot(cards, OPTS);
  assert.ok(boardBytes(s) <= MAX_BOARD_BYTES, `board is ${boardBytes(s)} bytes`);
  assert.equal(s.cards.length, MAX_PER_COLUMN * 5 + MAX_DONE);
  assert.ok(s.cards.some((c) => c.n.length === SHORT_NOTE), "some notes shortened");
  assert.ok(s.cards.every((c) => c.n.length > 0), "no note dropped");
});

test("a header that eats the budget sheds the first cards' notes, then whole columns from the end", () => {
  const cards = STATUSES.map((status) => card(status, status, { title: LONG, notes: LONG, completedAt: NOW }));
  const s = snapshot(cards, { ...OPTS, board: "b".repeat(MAX_BOARD_BYTES - 800) });
  assert.ok(boardBytes(s) <= MAX_BOARD_BYTES, `board is ${boardBytes(s)} bytes`);
  assert.ok(s.cards.length > 0 && s.cards.length < STATUSES.length);
  assert.ok(s.cards.every((c) => c.n === ""));
  assert.equal(s.cards[0]!.c, "review");
});

test("a small board is sent untouched", () => {
  const s = snapshot([card("a", "ready", { notes: "keep me" })], OPTS);
  assert.equal(s.cards[0]!.n, "keep me");
});
