// The front screen's first line is drawn in bold and must fit beside Bolt (issue #130).
import { test } from "node:test";
import assert from "node:assert/strict";
import { zeroCounts, type Board, type Column } from "../src/lib/board.ts";
import { back } from "../src/lib/back.ts";
import { front } from "../src/lib/front.ts";
import { widthOf } from "../src/lib/text.ts";

function board(counts: Partial<Record<Column, number>>): Board {
  return { counts: { ...zeroCounts(), ...counts }, cards: [], reasons: ["Needs changes"], maxStarts: 3, pollS: 5, readAt: 0 };
}

function lineOne(counts: Partial<Record<Column, number>>): string {
  const el = front({ board: board(counts), trouble: null, loading: false, shot: null, banner: null }).find((e) => e.id === "f_l1");
  return String(el!.text);
}

test("one digit keeps the whole word", () => {
  assert.equal(lineOne({ review: 3 }), "3 review");
  assert.equal(lineOne({ blocked: 1 }), "1 blocked");
  assert.equal(lineOne({ running: 2 }), "2 working");
  assert.equal(lineOne({ ready: 9 }), "9 ready");
});

test("two digits fall back to a short word, three to the number", () => {
  assert.equal(lineOne({ blocked: 12 }), "12 block.");
  assert.equal(lineOne({ running: 10 }), "10 work.");
  assert.equal(lineOne({ review: 12 }), "12 rev.");
  assert.equal(lineOne({ ready: 99 }), "99 ready");
  assert.equal(lineOne({ blocked: 120 }), "120");
});

test("line one never runs past the screen", () => {
  for (const n of [1, 9, 10, 12, 99, 100, 999, 12345]) {
    for (const col of ["review", "blocked", "running", "ready"] as const) {
      // 53 px beside Bolt, plus the last advance's blank spacing column.
      assert.ok(widthOf(lineOne({ [col]: n }), "bold") <= 54, `${col} ${n}`);
    }
  }
});

test("every trouble's words fit both screens uncut", () => {
  const troubles = ["token", "offline", "workboard", "mismatch", "address", "gateway_auth", "gateway", "gateway_down"] as const;
  for (const trouble of troubles) {
    const f = front({ board: null, trouble, loading: false, shot: null, banner: null });
    const b = back({ board: null, trouble, loading: false, demo: false, private: false, view: "list", selected: 0, reason: 0, note: null, confirmRun: null, shot: null, now: 0 });
    for (const e of f.concat(b)) if (typeof e.text === "string") assert.ok(!e.text.endsWith("~"), `${trouble}: ${e.text}`);
  }
});
