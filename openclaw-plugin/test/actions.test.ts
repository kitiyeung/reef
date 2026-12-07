import { test } from "node:test";
import assert from "node:assert/strict";
import { perform } from "../src/actions.js";
import { readConfig } from "../src/config.js";
import { card, fakeWorkboard } from "./fake.js";

const config = readConfig({});

test("approve moves review to done, then signs it", async () => {
  const wb = fakeWorkboard([card("a", "review")]);
  const out = await perform(wb, config, { id: "a", action: "approve", u: 1000 });
  assert.deepEqual(out, { ok: true, status: "done", message: "Approved" });
  assert.deepEqual(wb.calls, ["list default", "move a done", "comment a Approved on the BUSY Bar."]);
});

test("queue, retry and run take the card where it belongs", async () => {
  const wb = fakeWorkboard([card("t", "triage"), card("b", "blocked"), card("r", "ready")]);
  assert.equal((await perform(wb, config, { id: "t", action: "queue" })).ok, true);
  assert.equal(wb.cards[0]!.status, "ready");
  assert.equal((await perform(wb, config, { id: "b", action: "retry" })).ok, true);
  assert.equal(wb.cards[1]!.status, "ready");
  assert.deepEqual(await perform(wb, config, { id: "r", action: "run" }), { ok: true, status: "running", message: "Worker starting" });
  assert.ok(wb.calls.includes("comment b Retry requested on the BUSY Bar."));
});

test("return moves with the reason as a comment; blocked to blocked only comments", async () => {
  const wb = fakeWorkboard([card("a", "review"), card("b", "blocked")]);
  assert.deepEqual(await perform(wb, config, { id: "a", action: "return", reason: 0 }), { ok: true, status: "ready", message: "Sent back: Needs changes" });
  assert.equal(wb.cards[0]!.metadata?.comments?.[0]?.body, "Sent back on the BUSY Bar: Needs changes.");
  await perform(wb, config, { id: "b", action: "return", reason: 3 });
  assert.deepEqual(wb.calls.filter((c) => c.includes(" b ")), ["comment b Sent back on the BUSY Bar: Blocked: needs me."]);
});

test("guards: unknown reason, gone card, stale version, wrong column", async () => {
  const wb = fakeWorkboard([card("a", "review"), card("r", "running")]);
  assert.equal((await perform(wb, config, { id: "a", action: "return", reason: 9 })).ok, false);
  assert.equal((await perform(wb, config, { id: "a", action: "return" })).ok, false);
  assert.deepEqual(await perform(wb, config, { id: "zz", action: "approve" }), { ok: false, error: "not_found", message: "Card is gone" });
  assert.equal((await perform(wb, config, { id: "a", action: "approve", u: 999 }) as { error: string }).error, "stale");
  assert.equal((await perform(wb, config, { id: "r", action: "approve" }) as { error: string }).error, "not_allowed");
  assert.equal((await perform(wb, config, { id: "r", action: "return", reason: 0 }) as { error: string }).error, "not_allowed");
  assert.equal((await perform(wb, config, { id: "a", action: "explode" as never }) as { error: string }).error, "bad_request");
  assert.equal(wb.cards[0]!.status, "review");
});

test("a comment since the Bar looked doesn't make a press stale; a move away and back does (#132)", async () => {
  const moved = (at: number, fromStatus: string, toStatus: string) => ({ kind: "moved", at, fromStatus, toStatus });
  const wb = fakeWorkboard([card("a", "review", { events: [moved(900, "running", "review")] } as never)]);
  await wb.comment("a", "Looks good to me");
  assert.deepEqual(await perform(wb, config, { id: "a", action: "approve", u: 900 }), { ok: true, status: "done", message: "Approved" });
  const back = fakeWorkboard([card("b", "review", { events: [moved(900, "running", "review"), moved(950, "review", "ready"), moved(990, "ready", "review")] } as never)]);
  assert.equal((await perform(back, config, { id: "b", action: "approve", u: 900 }) as { error: string }).error, "stale");
});

test("a Workboard refusal comes back as failed with a code and a fixed phrase, never the gateway's text", async () => {
  const wb = fakeWorkboard([card("a", "review")]);
  wb.move = async () => {
    throw new Error("card changed at http://10.0.0.5:18789 secret detail");
  };
  const warned: string[] = [];
  assert.deepEqual(await perform(wb, config, { id: "a", action: "approve" }, (m) => warned.push(m)), {
    ok: false,
    error: "failed",
    code: "gateway_error",
    message: "Workboard refused",
  });
  assert.match(warned[0]!, /approve a refused: card changed/);
  wb.start = async () => {
    throw "gateway timeout after 15000ms";
  };
  wb.cards[0]!.status = "ready";
  assert.deepEqual(await perform(wb, config, { id: "a", action: "run" }), { ok: false, error: "failed", code: "gateway_timeout", message: "Gateway did not answer" });
});

test("a comment that fails after a good move is logged, not reported as a failure", async () => {
  const wb = fakeWorkboard([card("a", "review")]);
  wb.comment = async () => {
    throw new Error("timeout");
  };
  const warned: string[] = [];
  assert.deepEqual(await perform(wb, config, { id: "a", action: "approve" }, (m) => warned.push(m)), { ok: true, status: "done", message: "Approved" });
  assert.match(warned[0]!, /moved a but could not comment: timeout/);
  assert.equal((await perform(wb, config, { id: "a", action: "approve" })).ok, false);
});

test("run refused because the agent is not sandboxed: needs_sandbox, with the fix in the log", async () => {
  const wb = fakeWorkboard([card("r", "ready")]);
  wb.start = async () => {
    throw new Error("target agent is not sandboxed for this restricted Workboard card.");
  };
  const warned: string[] = [];
  assert.deepEqual(await perform(wb, config, { id: "r", action: "run" }, (m) => warned.push(m)), {
    ok: false,
    error: "failed",
    code: "needs_sandbox",
    message: "Agent not sandboxed: see Reef setup",
  });
  assert.match(warned[0]!, /run r refused: target agent is not sandboxed.*fullHostWorkers/);
});
