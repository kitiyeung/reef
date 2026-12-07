// The plugin as a whole through a fake OpenClaw API and an in-memory Workboard: the Bar's whole loop over HTTP.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import entry, { barSettings, boardReader, loadToken, registerClawboard } from "../src/index.js";
import type { Workboard } from "../src/workboard.js";
import { card, fakeWorkboard } from "./fake.js";

function fakeApi(pluginConfig: Record<string, unknown>) {
  const tools: any[] = [];
  const services: any[] = [];
  const logs: string[] = [];
  const api: any = {
    pluginConfig,
    logger: { info: (m: string) => logs.push(m), warn: (m: string) => logs.push(`WARN ${m}`) },
    registerTool: (factory: any) => tools.push(factory),
    registerService: (s: any) => services.push(s),
  };
  return { api, tools, services, logs };
}

async function boot(wb: Workboard, config: Record<string, unknown> = {}) {
  const f = fakeApi({ listen: { host: "127.0.0.1", port: 0, token: "plugin-test-token-0123456789" }, ...config });
  registerClawboard(f.api, wb);
  const stateDir = await mkdtemp(join(tmpdir(), "clawboard-"));
  await f.services[0].start({ stateDir });
  const url = f.logs.find((l) => l.includes("listener"))!.match(/http:\/\/[^ ]+/)![0];
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${url}/clawboard/v1/${path}`, {
      method,
      headers: { authorization: "Bearer plugin-test-token-0123456789" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  const tool = async (ctx: Record<string, unknown> = {}) => (await f.tools[0](ctx)[0].execute("1", {})).content[0].text as string;
  return { ...f, call, tool, stop: () => f.services[0].stop() };
}

test("the Bar reads the board, approves, sends back and dispatches", async () => {
  const wb = fakeWorkboard([card("rev", "review", { title: "Fix login" }), card("blk", "blocked"), card("rdy", "ready"), card("rdy2", "ready")]);
  const p = await boot(wb, { maxStarts: 1 });
  try {
    const board = (await p.call("GET", "board")).json;
    assert.deepEqual(board.counts, { review: 1, blocked: 1, running: 0, ready: 2, inbox: 0, done: 0 });
    assert.equal(board.cards[0].t, "Fix login");

    const rev = board.cards[0];
    assert.equal((await p.call("POST", "act", { id: rev.id, action: "approve", u: rev.u })).status, 200);
    assert.equal((await p.call("POST", "act", { id: rev.id, action: "approve", u: rev.u })).status, 409);
    assert.equal((await p.call("POST", "act", { id: "blk", action: "return", reason: 0 })).json.status, "ready");
    assert.deepEqual((await p.call("POST", "dispatch", {})).json, { ok: true, started: 1, promoted: 0, failed: 0 });

    const after = (await p.call("GET", "board")).json;
    assert.deepEqual(after.counts, { review: 0, blocked: 0, running: 1, ready: 2, inbox: 0, done: 1 });
    assert.ok(p.logs.some((l) => l.includes("dispatch from the Bar: 1 started")));
  } finally {
    await p.stop();
  }
});

test("clawboard_status: counts for anyone, the Bar settings only for the owner, never the whole token", async () => {
  const p = await boot(fakeWorkboard([card("a", "review")]));
  try {
    const owner = await p.tool({ senderIsOwner: true });
    assert.match(owner, /1 in review/);
    assert.match(owner, /Address: http:\/\/127\.0\.0\.1:\d+ /);
    assert.match(owner, /listen\.token in clawboard's config \(starts with plug\)/);
    assert.match(owner, /loopback address/);
    assert.match(owner, /Plain HTTP/);
    assert.doesNotMatch(owner, /plugin-test-token-0123456789/);
    assert.doesNotMatch(await p.tool({ senderIsOwner: false }), /[Tt]oken/);
    assert.doesNotMatch(await p.tool({}), /[Tt]oken/);
  } finally {
    await p.stop();
  }
});

test("clawboard_status with a generated token: where the file is, not what is in it", async () => {
  const p = await boot(fakeWorkboard([]), { listen: { host: "127.0.0.1", port: 0 } });
  try {
    const owner = await p.tool({ senderIsOwner: true });
    const file = owner.match(/cat "([^"]+)"/)![1]!;
    const token = (await readFile(file, "utf8")).trim();
    assert.ok(file.endsWith(join("clawboard", "listener-token")));
    assert.doesNotMatch(owner, new RegExp(token));
  } finally {
    await p.stop();
  }
});

test("a configured listener token shorter than 16 characters is refused, and the owner is told why", async () => {
  const f = fakeApi({ listen: { host: "127.0.0.1", port: 0, token: "short" } });
  registerClawboard(f.api, fakeWorkboard([]));
  const stateDir = await mkdtemp(join(tmpdir(), "clawboard-"));
  await assert.rejects(f.services[0].start({ stateDir }), /shorter than 16/);
  const owner = (await f.tools[0]({ senderIsOwner: true })[0].execute("1", {})).content[0].text as string;
  assert.match(owner, /listener for the Bar is not running: listen\.token is shorter than 16/);
  await f.services[0].stop();
});

test("barSettings: every interface lists this machine's addresses and recommends listen.host", () => {
  const lines = barSettings("0.0.0.0", 18791, { token: "abcdefghijklmnopqrst", file: "/state/clawboard/listener-token" }, {
    lo: [{ address: "127.0.0.1", family: "IPv4", internal: true } as any],
    eth0: [{ address: "192.0.2.7", family: "IPv4", internal: false } as any],
  }).join("\n");
  assert.match(lines, /Address: http:\/\/192\.0\.2\.7:18791 /);
  assert.match(lines, /open on every interface/);
  assert.match(lines, /starts with abcd/);
  assert.doesNotMatch(lines, /abcdefghijklmnopqrst/);
  assert.match(barSettings("0.0.0.0", 1, { token: "x".repeat(20) }, {}).join("\n"), /no network address/);
  assert.doesNotMatch(barSettings("192.0.2.7", 1, { token: "x".repeat(20) }, {}).join("\n"), /every interface|loopback/);
});

test("an unreachable Workboard: 502 for the Bar, a hint in the tool, one warning", async () => {
  const wb = fakeWorkboard([]);
  wb.fail = "unknown method: workboard.cards.list";
  const p = await boot(wb);
  try {
    assert.equal((await p.call("GET", "board")).status, 502);
    await new Promise((r) => setTimeout(r, 2100));
    assert.match(await p.tool(), /plugins enable workboard/);
    assert.equal(p.logs.filter((l) => l.startsWith("WARN clawboard: can't read Workboard")).length, 1);
    wb.fail = undefined;
    await new Promise((r) => setTimeout(r, 2100));
    assert.equal((await p.call("GET", "board")).status, 200);
    assert.ok(p.logs.some((l) => l.includes("reachable again")));
  } finally {
    await p.stop();
  }
});

test("the reader caches for two seconds and uses Workboard's revision", async () => {
  let t = 0;
  const wb = fakeWorkboard([card("a", "ready")]);
  const r = boardReader(wb, "default", () => t);
  await r.cards();
  t = 1000;
  await r.cards();
  t = 3000;
  await r.cards();
  wb.list = async () => ({ cards: [], unchanged: true, revision: 2 });
  t = 6000;
  assert.equal((await r.cards()).length, 1);
  r.invalidate();
  assert.deepEqual(wb.calls, ["list default", "list default since"]);
});

test("the listener token is generated once and kept", async () => {
  const dir = await mkdtemp(join(tmpdir(), "clawboard-token-"));
  const a = await loadToken(dir, "");
  assert.ok(a.token.length >= 20);
  assert.equal(a.file, join(dir, "listener-token"));
  assert.deepEqual(await loadToken(dir, ""), a);
  assert.equal((await readFile(join(dir, "listener-token"), "utf8")).trim(), a.token);
  assert.deepEqual(await loadToken(dir, "given-token-0123456789"), { token: "given-token-0123456789" });
  await assert.rejects(loadToken(dir, "x".repeat(15)), /shorter than 16/);
});

test("the default entry registers through the SDK", () => {
  const f = fakeApi({});
  (entry as any).register(f.api);
  assert.equal(f.services.length, 1);
  assert.equal(f.tools.length, 1);
});
