// The HTTP layer over loopback: auth, routes, validation, and how failures reach the Bar.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { createListener, DISPATCH_GAP_MS, MAX_FAILURES, readAction } from "../src/listener.js";
import type { ActionRequest, Outcome } from "../src/actions.js";

const TOKEN = "listener-test-token-0123456789";

async function serve(overrides: Partial<Parameters<typeof createListener>[1]> = {}, now?: () => number) {
  const seen: ActionRequest[] = [];
  const logs: string[] = [];
  const server: Server = createListener(
    TOKEN,
    {
      board: async () => ({ v: 1, cards: [] }),
      act: async (req): Promise<Outcome> => {
        seen.push(req);
        return req.id === "gone" ? { ok: false, error: "not_found", message: "Card is gone" } : { ok: true, status: "done", message: "Approved" };
      },
      dispatch: async () => ({ started: 2, promoted: 0, failed: 0 }),
      ...overrides,
    },
    (m) => logs.push(m),
    now,
  );
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const a = server.address();
  const base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}/clawboard/v1/`;
  const call = async (method: string, path: string, body?: string, token = TOKEN) => {
    const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body }) });
    return { status: res.status, json: (await res.json()) as any };
  };
  return { call, seen, logs, close: () => new Promise<void>((r) => server.close(() => r())) };
}

test("health needs no token; everything else does", async () => {
  const s = await serve();
  try {
    assert.deepEqual((await s.call("GET", "health", undefined, "")).json, { ok: true, app: "clawboard", v: 1 });
    assert.equal((await s.call("GET", "board", undefined, "wrong")).status, 401);
    assert.equal((await s.call("GET", "board", undefined, TOKEN + "x")).status, 401);
    assert.deepEqual((await s.call("GET", "board")).json, { v: 1, cards: [] });
  } finally {
    await s.close();
  }
});

test("act validates, passes through, and maps errors to status codes", async () => {
  const s = await serve();
  try {
    assert.deepEqual(await s.call("POST", "act", JSON.stringify({ id: "a", action: "approve", u: 5 })), { status: 200, json: { ok: true, status: "done", message: "Approved" } });
    assert.deepEqual(s.seen, [{ id: "a", action: "approve", u: 5 }]);
    assert.equal((await s.call("POST", "act", JSON.stringify({ id: "gone", action: "approve" }))).status, 404);
    assert.equal((await s.call("POST", "act", JSON.stringify({ id: "a", action: "nuke" }))).status, 400);
    assert.equal((await s.call("POST", "act", "not json")).status, 400);
    assert.equal((await s.call("POST", "act", JSON.stringify({ id: "a", action: "approve", pad: "x".repeat(2000) }))).status, 400);
    assert.equal((await s.call("POST", "nope", "{}")).status, 404);
    assert.equal((await s.call("PUT", "act", "{}")).status, 404);
    assert.equal((await s.call("GET", "../etc")).status, 404);
  } finally {
    await s.close();
  }
});

test("dispatch answers with what started; a broken Workboard is a 502 the Bar can show", async () => {
  const s = await serve({
    board: async () => {
      throw new Error("unknown method: workboard.cards.list");
    },
  });
  try {
    assert.deepEqual((await s.call("POST", "dispatch", "{}")).json, { ok: true, started: 2, promoted: 0, failed: 0 });
    assert.equal((await s.call("POST", "dispatch", "[]")).status, 400);
    const broken = await s.call("GET", "board");
    assert.equal(broken.status, 502);
    assert.deepEqual(broken.json, { error: "workboard_unavailable", message: "Workboard is off" });
    assert.match(s.logs[0]!, /unknown method/);
  } finally {
    await s.close();
  }
});

test("listener failures say which: a refused gateway token is not 'Workboard is off', a timeout is a 504", async () => {
  let fail = "gateway closed (1008): unauthorized: gateway token mismatch (http://10.0.0.5)";
  const s = await serve({
    board: async () => {
      throw new Error(fail);
    },
  });
  try {
    assert.deepEqual(await s.call("GET", "board"), { status: 502, json: { error: "gateway_unauthorized", message: "Gateway refused the plugin's token" } });
    fail = "gateway timeout after 15000ms";
    assert.deepEqual(await s.call("GET", "board"), { status: 504, json: { error: "gateway_timeout", message: "Gateway did not answer" } });
    assert.match(s.logs[0]!, /10\.0\.0\.5/, "the raw text stays in the log");
  } finally {
    await s.close();
  }
});

test("wrong tokens: 429 after ten a minute from one address, then let in again", async () => {
  let t = 0;
  const s = await serve({}, () => t);
  try {
    for (let i = 0; i < MAX_FAILURES; i++) assert.equal((await s.call("GET", "board", undefined, `wrong-${i}`)).status, 401);
    assert.deepEqual(await s.call("GET", "board"), { status: 429, json: { error: "rate_limited", message: "Too many wrong tokens" } });
    assert.match(s.logs.join("\n"), /too many wrong tokens from/);
    t = 60_000;
    assert.equal((await s.call("GET", "board")).status, 200);
    assert.equal((await s.call("GET", "board", undefined, "wrong")).status, 401);
  } finally {
    await s.close();
  }
});

test("dispatch: one pass every few seconds", async () => {
  let t = 0;
  const s = await serve({}, () => t);
  try {
    assert.equal((await s.call("POST", "dispatch", "{}")).status, 200);
    assert.deepEqual(await s.call("POST", "dispatch", "{}"), { status: 429, json: { error: "rate_limited", message: "Wait a moment" } });
    t = DISPATCH_GAP_MS;
    assert.equal((await s.call("POST", "dispatch", "{}")).status, 200);
  } finally {
    await s.close();
  }
});

test("readAction rejects malformed bodies", () => {
  assert.equal(readAction(null), null);
  assert.equal(readAction({ id: "", action: "approve" }), null);
  assert.equal(readAction({ id: "x".repeat(200), action: "approve" }), null);
  assert.equal(readAction({ id: "a", action: "approve", u: "5" }), null);
  assert.equal(readAction({ id: "a", action: "return", reason: 1.5 }), null);
  assert.deepEqual(readAction({ id: " a ", action: "return", reason: 1 }), { id: "a", action: "return", reason: 1 });
});
