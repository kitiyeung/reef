import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULTS, DEFAULT_REASONS, readConfig } from "../src/config.js";

test("empty config gives the defaults", () => {
  assert.deepEqual(readConfig(undefined), DEFAULTS);
  assert.deepEqual(readConfig({ gateway: null, listen: [] }), DEFAULTS);
});

test("values are trimmed and clamped", () => {
  const c = readConfig({ board: "  ops ", gateway: { url: " ws://h:1 ", token: "t" }, listen: { port: 99999, host: "" }, maxStarts: 50, pollSeconds: 1, doneHours: 2.4 });
  assert.equal(c.board, "ops");
  assert.deepEqual(c.gateway, { url: "ws://h:1", token: "t" });
  assert.equal(c.listen.port, 65535);
  assert.equal(c.listen.host, "0.0.0.0");
  assert.equal(c.maxStarts, 10);
  assert.equal(c.pollSeconds, 3);
  assert.equal(c.doneHours, 2);
});

test("reasons: bad entries dropped, long labels cut, at most six, empty falls back", () => {
  const c = readConfig({ reasons: [{ label: "Fix the tests please, it is failing", to: "ready" }, { label: "x", to: "nowhere" }, "junk", { label: "", to: "todo" }] });
  assert.deepEqual(c.reasons, [{ label: "Fix the tests please, i~", to: "ready" }]);
  assert.equal(readConfig({ reasons: Array.from({ length: 9 }, (_, i) => ({ label: `r${i}`, to: "todo" })) }).reasons.length, 6);
  assert.deepEqual(readConfig({ reasons: [] }).reasons, DEFAULT_REASONS);
  assert.deepEqual(readConfig({ reasons: "x" }).reasons, DEFAULT_REASONS);
});

test("reason labels are made safe for the Bar's ASCII fonts; one with nothing left is dropped", () => {
  const c = readConfig({ reasons: [{ label: "Später – bitte", to: "backlog" }, { label: "日本語", to: "todo" }] });
  assert.deepEqual(c.reasons, [{ label: "Spter - bitte", to: "backlog" }]);
});

test("fullHostWorkers is on only when set to true", () => {
  assert.equal(readConfig({}).fullHostWorkers, false);
  assert.equal(readConfig({ fullHostWorkers: "yes" }).fullHostWorkers, false);
  assert.equal(readConfig({ fullHostWorkers: true }).fullHostWorkers, true);
});
