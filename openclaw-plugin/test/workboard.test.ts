// The Gateway adapter: which Workboard methods it calls with which params, and how it reads the answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyFailure, FAILURE_TEXT, gatewayWorkboard, sdkRpc, type Rpc } from "../src/workboard.js";

function recorder(answers: Record<string, Record<string, unknown>>, fullHost?: boolean) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const admin: string[] = [];
  const rpc: Rpc = async (method, params, opts) => {
    calls.push([method, params]);
    if (opts?.admin) admin.push(method);
    return answers[method] ?? {};
  };
  return { calls, admin, wb: gatewayWorkboard(rpc, fullHost === undefined ? undefined : { fullHost }) };
}

test("list passes the board and revision, and reads unchanged answers", async () => {
  const { calls, wb } = recorder({ "workboard.cards.list": { cards: [{ id: "a" }], revision: { r: 1 } } });
  const first = await wb.list("default");
  assert.equal(first.cards.length, 1);
  assert.deepEqual(first.revision, { r: 1 });
  await wb.list("default", { r: 1 });
  assert.deepEqual(calls, [["workboard.cards.list", { boardId: "default" }], ["workboard.cards.list", { boardId: "default", sinceRevision: { r: 1 } }]]);

  const same = recorder({ "workboard.cards.list": { unchanged: true, revision: { r: 1 } } });
  assert.deepEqual(await same.wb.list("b", { r: 1 }), { cards: [], revision: { r: 1 }, unchanged: true });
  const odd = recorder({ "workboard.cards.list": { cards: "nope" } });
  assert.deepEqual((await odd.wb.list("b")).cards, []);
});

test("move, comment, start and dispatch map to the Workboard RPC methods", async () => {
  const { calls, wb } = recorder({
    "workboard.cards.move": { card: { id: "a", status: "done" } },
    "workboard.cards.dispatchWithOptions": { started: [{}, {}], promoted: [{}], startFailures: [] },
  });
  assert.equal((await wb.move("a", "done", 7)).status, "done");
  await wb.move("a", "ready");
  await wb.comment("a", "hi");
  await wb.start("a");
  assert.deepEqual(await wb.dispatch("default", 3), { started: 2, promoted: 1, failed: 0 });
  assert.deepEqual(calls, [
    ["workboard.cards.move", { id: "a", status: "done", expectedUpdatedAt: 7 }],
    ["workboard.cards.move", { id: "a", status: "ready" }],
    ["workboard.cards.comment", { id: "a", body: "hi" }],
    ["workboard.cards.start", { id: "a" }],
    ["workboard.cards.dispatchWithOptions", { boardId: "default", maxStarts: 3 }],
  ]);
});

test("the SDK rpc reports an unreachable gateway as an error the plugin classifies as such", async () => {
  const rpc = sdkRpc("ws://127.0.0.1:1", "nope", 1500);
  const caught = await rpc("workboard.cards.list", {}).then(
    () => assert.fail("resolved"),
    (err: unknown) => err,
  );
  assert.ok(["gateway_unreachable", "gateway_timeout"].includes(classifyFailure(caught)), String(caught));
});

test("gateway failures map to stable codes", () => {
  const named = (name: string, fields: Record<string, unknown>, message = "x") => Object.assign(Object.assign(new Error(message), { name }), fields);
  const cases: Array<[unknown, string]> = [
    [new Error("unknown method: workboard.cards.list"), "workboard_unavailable"],
    [named("GatewayClientRequestError", { gatewayCode: "UNAVAILABLE" }), "workboard_unavailable"],
    [new Error("gateway closed (1008): unauthorized: gateway token mismatch"), "gateway_unauthorized"],
    [named("GatewayClientRequestError", { gatewayCode: "FORBIDDEN" }), "gateway_unauthorized"],
    [new Error("missing scope: operator.write"), "gateway_unauthorized"],
    [named("GatewayTransportError", { kind: "timeout" }), "gateway_timeout"],
    ["gateway timeout after 15000ms", "gateway_timeout"],
    [named("GatewayTransportError", { kind: "closed" }), "gateway_unreachable"],
    [new Error("connect ECONNREFUSED 127.0.0.1:18789"), "gateway_unreachable"],
    [new Error("target agent is not sandboxed for this restricted Workboard card."), "needs_sandbox"],
    [new Error("target agent workspace is unavailable for restricted dispatch"), "needs_sandbox"],
    [new Error("target agent does not have writable workspace-only access."), "needs_sandbox"],
    [new Error("workspace is outside roots. Rerun with --admin to request operator.admin for full-host workspace access."), "needs_sandbox"],
    [new Error("card changed"), "gateway_error"],
    [42, "gateway_error"],
  ];
  for (const [err, code] of cases) assert.equal(classifyFailure(err), code, String(err));
  for (const phrase of Object.values(FAILURE_TEXT)) assert.ok(phrase.length <= 40, phrase);
});

test("worker starts ask for operator.admin only with fullHost; nothing else ever does", async () => {
  for (const fullHost of [undefined, false, true]) {
    const { admin, wb } = recorder({ "workboard.cards.list": { cards: [] } }, fullHost);
    await wb.list("default");
    await wb.move("a", "done");
    await wb.comment("a", "hi");
    await wb.start("a");
    await wb.dispatch("default", 1);
    assert.deepEqual(admin, fullHost ? ["workboard.cards.start", "workboard.cards.dispatchWithOptions"] : []);
  }
});

test("a dispatch refused for an unsandboxed agent says so; other failures are only counted", async () => {
  const refusal = { cardId: "a", error: "target agent is not sandboxed for this restricted Workboard card." };
  const { wb } = recorder({ "workboard.cards.dispatchWithOptions": { started: [], promoted: [], startFailures: [refusal, { cardId: "b", error: "boom" }] } });
  assert.deepEqual(await wb.dispatch("default", 3), { started: 0, promoted: 0, failed: 2, code: "needs_sandbox", message: FAILURE_TEXT.needs_sandbox });
  const other = recorder({ "workboard.cards.dispatchWithOptions": { startFailures: [{ error: "boom" }, null, "x"] } });
  assert.deepEqual(await other.wb.dispatch("default", 3), { started: 0, promoted: 0, failed: 3 });
});
