// The listener client and the demo board: addresses, answers in words, what a public screen may show.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { Board } from "../src/lib/board.ts";
import { DEMO_RESTART_MS, demoSource, dispatched, listenerRoot, refused, remoteSource, shown } from "../src/lib/source.ts";

const realFetch = globalThis.fetch;
const realNow = Date.now;
afterEach(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
});

/** Answers every fetch with `status` and `body`, and records the URLs and whether each body was read. */
function serve(status: number, body: unknown) {
  const calls: { url: string; read: boolean }[] = [];
  globalThis.fetch = (async (url: string) => {
    const call = { url, read: false };
    calls.push(call);
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: new Headers({ "content-length": String(text.length) }),
      text: async () => {
        call.read = true;
        return text;
      },
    } as unknown as Response;
  }) as typeof fetch;
  return calls;
}

test("listenerRoot adds http:// when no scheme is given (issue #137)", () => {
  assert.equal(listenerRoot("192.168.1.20:18791"), "http://192.168.1.20:18791/clawboard/v1/");
  assert.equal(listenerRoot(" http://gw.local:18791/ "), "http://gw.local:18791/clawboard/v1/");
  assert.equal(listenerRoot("HTTPS://gw.example"), "HTTPS://gw.example/clawboard/v1/");
  assert.equal(listenerRoot("[fd00::1]:18791"), "http://[fd00::1]:18791/clawboard/v1/");
});

test("listenerRoot refuses what is not an address", () => {
  for (const bad of ["http://", "gw local:18791", "ftp://gw:21", "gw:port", "http//gw:18791"]) assert.equal(listenerRoot(bad), null, bad);
});

test("a malformed address fails as bad_address without a request", async () => {
  const calls = serve(200, {});
  const source = remoteSource("gw local:18791", "t");
  const loaded = await source.load();
  assert.equal(loaded.ok, false);
  assert.equal(!loaded.ok && loaded.failure, "bad_address");
  assert.equal((await source.dispatch()).message, "Check the listener address");
  assert.equal(calls.length, 0);
});

test("an address without a scheme reaches the listener", async () => {
  const calls = serve(200, { v: 1, cards: [] });
  const loaded = await remoteSource("10.0.0.5:18791", "t").load();
  assert.equal(loaded.ok, true);
  assert.equal(calls[0]!.url, "http://10.0.0.5:18791/clawboard/v1/board");
});

test("a board answer that is too large is refused, and its body is still read (issue #139)", async () => {
  const calls = serve(200, "x".repeat(17 * 1024));
  const loaded = await remoteSource("http://gw:1", "t").load();
  assert.equal(!loaded.ok && loaded.failure, "bad_answer");
  assert.equal(calls[0]!.read, true);
});

test("dispatch says when workers could not start (issue #131)", async () => {
  serve(200, { ok: true, started: 0, promoted: 0, failed: 2 });
  const done = await remoteSource("http://gw:1", "t").dispatch();
  assert.deepEqual(done, { ok: false, started: 0, message: "2 could not start" });
  assert.deepEqual(dispatched(1, 0, 2), { ok: true, started: 1, message: "1 started, 2 could not start" });
  assert.equal(dispatched(2, 0, 0).message, "Dispatched: 2 started");
  assert.equal(dispatched(0, 1, 0).message, "1 promoted, none started");
  assert.equal(dispatched(0, 0, 0).message, "Nothing to start");
  assert.deepEqual(dispatched(0, 0, 2, "needs_sandbox"), { ok: false, started: 0, message: "Agent not sandboxed" });
  assert.equal(dispatched(1, 0, 1, "needs_sandbox").message, "1 started, 1 not sandboxed");
  assert.equal(refused({ ok: false, error: "failed", code: "needs_sandbox", message: "Agent not sandboxed: see Reef setup" }, "x").message, "Agent not sandboxed");
});

test("the gateway's words show only on a private screen (issue #138)", async () => {
  serve(502, { ok: false, error: "failed", message: "card 'Pay Sam's invoice' is locked" });
  const refused = await remoteSource("http://gw:1", "t").act("a", "approve", 1);
  assert.equal(refused.ok, false);
  assert.equal(shown(refused, false), "Workboard refused it");
  assert.equal(shown(refused, true), "card 'Pay Sam's invoice' is locked");

  // A known code shows in the app's own words, whatever the message says.
  serve(502, { error: "workboard_unavailable", message: "gateway closed (1006): ECONNREFUSED" });
  assert.equal(shown(await remoteSource("http://gw:1", "t").act("a", "approve", 1), false), "Workboard is off");

  // The plugin's own refusals are fixed phrases: shown on any screen.
  serve(409, { ok: false, error: "stale", message: "Card changed. Look again." });
  assert.equal(shown(await remoteSource("http://gw:1", "t").act("a", "approve", 1), false), "Card changed. Look again.");
});

test("refused moves and dispatches map the plugin's error codes", () => {
  const both = (answer: Record<string, unknown>, fallback = "Workboard refused it") => {
    const done = refused(answer, fallback);
    return [shown(done, false), shown(done, true)];
  };
  assert.deepEqual(both({ ok: false, error: "failed", code: "gateway_unauthorized", message: "Gateway refused the plugin's token" }), [
    "Gateway refused the plugin",
    "Gateway refused the plugin",
  ]);
  assert.deepEqual(both({ ok: false, error: "failed", code: "gateway_timeout", message: "x" }), ["Gateway did not answer", "Gateway did not answer"]);
  assert.deepEqual(both({ error: "gateway_unreachable", message: "x" }), ["Can't reach the gateway", "Can't reach the gateway"]);
  // A code this app does not know yet: its message on a private screen only.
  assert.deepEqual(both({ ok: false, error: "failed", code: "needs_sandbox", message: "x" }), ["Agent not sandboxed", "Agent not sandboxed"]);
  assert.deepEqual(both({ ok: false, error: "failed", code: "some_new_code", message: "Run needs a GPU" }), ["Workboard refused it", "Run needs a GPU"]);
  assert.deepEqual(both({ ok: false, error: "failed", code: "constructor", message: "m" }), ["Workboard refused it", "m"]);
  assert.deepEqual(both({ error: "rate_limited", message: "Wait a moment" }, "Dispatch refused"), ["Wait a moment", "Wait a moment"]);
  assert.deepEqual(both({ error: "unauthorized" }, "Dispatch refused"), ["Token refused", "Token refused"]);
  assert.deepEqual(both({ ok: false, message: "HTTP 500" }, "Dispatch refused"), ["Dispatch refused", "HTTP 500"]);
});

test("a board read names what the plugin can't reach", async () => {
  const failure = async (status: number, body: unknown) => {
    serve(status, body);
    const loaded = await remoteSource("http://gw:1", "t").load();
    return !loaded.ok && loaded.failure;
  };
  assert.equal(await failure(502, { error: "workboard_unavailable" }), "unavailable");
  assert.equal(await failure(502, { error: "gateway_unauthorized" }), "gateway_auth");
  assert.equal(await failure(502, { error: "gateway_error" }), "gateway");
  assert.equal(await failure(504, { error: "gateway_timeout" }), "gateway_down");
  assert.equal(await failure(504, { error: "gateway_unreachable" }), "gateway_down");
  assert.equal(await failure(504, "<html>proxy</html>"), "gateway_down");
  assert.equal(await failure(502, "<html>proxy</html>"), "unavailable");
  assert.equal(await failure(502, { error: "constructor" }), "gateway");
  assert.equal(await failure(429, { error: "rate_limited", message: "Too many wrong tokens" }), "unauthorized");
});

test("the demo starts its story again once the board has been quiet", async () => {
  let now = 1_000_000;
  Date.now = () => now;
  const demo = demoSource();
  const read = async () => ((await demo.load()) as { ok: true; board: Board }).board;
  const open = (b: Board) => b.counts.review + b.counts.blocked + b.counts.running + b.counts.ready;
  // Approve, send back to the inbox or run everything that waits, letting the workers finish, until nothing is open.
  let board = await read();
  for (let round = 0; open(board) > 0 && round < 10; round++) {
    for (const c of board.cards) {
      if (c.c === "review") await demo.act(c.id, "approve", c.u);
      if (c.c === "blocked") await demo.act(c.id, "return", c.u, 2);
      if (c.c === "ready") await demo.act(c.id, "run", c.u);
    }
    board = await read();
    if (open(board) > 0) {
      now += 30_000;
      board = await read();
    }
  }
  assert.equal(open(board), 0);
  now += DEMO_RESTART_MS - 1;
  assert.equal(open(await read()), 0, "still quiet just before the restart");
  now += 1;
  board = await read();
  assert.ok(board.counts.review > 0 && board.counts.running > 0, "the story starts again");
});
