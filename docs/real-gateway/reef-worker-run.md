# Reef on a real gateway: Run now, dispatch and worker heartbeats

Closes #127. Run on 2026-12-01 (first attempt) and 2026-12-04
(this result) in a Linux container. Times are UTC.

This run reuses the setup in [Clawback's real-gateway-run.md](https://github.com/kitiyeung/clawback/blob/main/docs/real-gateway-run.md): a real OpenClaw 2026.11.4 gateway from npm
on Node 24, with Workboard enabled and the Reef plugin link-installed. The only model provider is the scripted
OpenAI-compatible server in [`tools/real-gateway/fakes.mjs`](../../tools/real-gateway/fakes.mjs), so no real keys
are needed. The Bar app ran in the headless emulator (firmware 1.5.1). The plugin under test is the one from #195.

## Result

| Flow | Result |
|---|---|
| Run now on a default gateway (agents not sandboxed) | Refused by Workboard. Since #195 the Bar says **Agent not sandboxed: see Reef setup** |
| Dispatch on a default gateway | Same refusal: `failed: 2`, plus `code: "needs_sandbox"` since #195 |
| Run now with `fullHostWorkers: true` (#195), from the listener and from the Bar | **Works.** A real worker starts, heartbeats, and finishes |
| Dispatch with `fullHostWorkers: true` | **Works:** `{started: 1}`, and that worker ran to the end |
| Heartbeat on the Bar | **Works:** `hb` resets on each `workboard_heartbeat`. The Bar shows "working 28s, beat 25s ago" |
| Worker that calls `workboard_complete` | Card goes **running → done** directly, with the summary as the note. It never reaches review |
| Worker that ends without `workboard_complete` | Card goes **running → review** at the next lifecycle sweep (within a minute), then Approve on the Bar → done |
| #132 live check: age across heartbeats, `u` stability | Age grows from `startedAt` across heartbeats; `u` stays the same through heartbeats and comments while running |
| `workboard.cards.list` returns `events` with status transitions | Yes, for example `created:ready, moved:running, …, heartbeat, heartbeat, moved:review, moved:done, comment_added` |

## Why Run now was refused, and the fix

On 2026-12-01, Run now answered `{"ok":false,"error":"failed","message":"target agent is not sandboxed for this
restricted Workboard card."}` and the card stayed ready.

Workboard decides workspace authority per Gateway client (OpenClaw 2026.11.4, `runtime-api-*.mjs`):

1. A client without `operator.admin` is restricted (`resolveGatewayWorkboardWorkspaceAccess`).
2. For a restricted client, Workboard starts a worker only for an agent in a writable Docker sandbox
   (`assertRestrictedWorkboardTarget`).
3. The plugin called the gateway with the default write and read scopes, so on a gateway whose agents aren't
   sandboxed, nothing could start.

OpenClaw's own remedy is an explicit opt-in. `openclaw workboard dispatch --admin` passes
`scopes: ["operator.admin", "operator.write", "operator.read"]` to the same SDK call the plugin uses,
`callGatewayFromCli`. #195 adds this as the `fullHostWorkers` setting, off by default and used for worker starts
only. It also maps the refusal to the stable code `needs_sandbox`.

## What was real and what was faked

| Part | In this run |
|---|---|
| OpenClaw gateway, Workboard plugin, subagent runtime, lifecycle sweep | Real (`openclaw@2026.11.4`) |
| Reef plugin and listener | Real, built from the #195 branch and link-installed |
| Bar app | Real, built from `main`, in the headless emulator, talking to the listener over the container's IP |
| Model | Scripted (`fakes.mjs`). It reads the worker prompt (`Card id:`, `Claim token:`), calls `workboard_heartbeat` twice 20 s apart, then calls `workboard_complete` with a summary and passed proof. A card whose notes say `finish: reply` ends with a plain answer instead. The worker tools came through `tool_search` and `dispatch_action`, as for any plugin tool |

## The listener run

[`tools/real-gateway/reef-scenario.sh`](../../tools/real-gateway/reef-scenario.sh) drives everything through the
listener as the Bar would. Each line shows the card as `GET /clawboard/v1/board` reported it. Abridged:

```text
== 04:22:29 1. Default gateway (agents not sandboxed), fullHostWorkers off
== 04:22:29 run fd63924c
{"ok":false,"error":"failed","code":"needs_sandbox","message":"Agent not sandboxed: see Reef setup"} HTTP 502
== 04:22:29 dispatch
{"ok":true,"started":0,"promoted":0,"failed":2,"code":"needs_sandbox","message":"Agent not sandboxed: see Reef setup"} HTTP 200
== 04:22:33 fullHostWorkers=true
== 04:22:33 run fd63924c
{"ok":true,"status":"running","message":"Worker starting"} HTTP 200
   04:22:39 {"c":"running","age":6,"hb":2,"u":1796358153571,"n":"Started: reading the card"}
   04:22:54 {"c":"running","age":21,"hb":17,"u":1796358153571,"n":"Started: reading the card"}
   04:22:59 {"c":"running","age":26,"hb":2,"u":1796358153571,"n":"Halfway: checks running"}
   04:23:14 {"c":"running","age":41,"hb":17,"u":1796358153571,"n":"Halfway: checks running"}
   04:23:19 {"c":"done","age":2,"hb":-1,"u":1796358197300,"n":"Done by the scripted worker: 3 checks passed, nothing left to do."}
== 04:23:19 dispatch
{"ok":true,"started":1,"promoted":0,"failed":0} HTTP 200
   04:23:44 {"c":"running","age":25,"hb":4,"u":1796358199501,"n":"Halfway: checks running"}
   04:24:04 {"c":"done","age":4,"hb":-1,"u":1796358240442,"n":"Done by the scripted worker: 3 checks passed, nothing left to do."}
== 04:24:04 4. A worker that ends without workboard_complete goes to review; approve it
{"ok":true,"status":"running","message":"Worker starting"} HTTP 200
   04:25:06 {"c":"running","age":55,"hb":35,"u":1796358250842,"n":"Halfway: checks running"}
   04:25:11 {"c":"review","age":3,"hb":40,"u":1796358308714,"n":"Halfway: checks running"}
== 04:25:11 approve 817b4fbd
{"ok":true,"status":"done","message":"Approved"} HTTP 200
== 04:25:11 5. What workboard.cards.list itself returns
{"id":"817b4fbd","status":"done","startedAt":1796358250842,"completedAt":1796358311328,"claim":null,"events":["created:ready","moved:running","linked","execution_updated","orchestration","heartbeat","heartbeat","moved:review","moved:done","comment_added"]}
```

The gateway log for the same run:

```text
04:22:29 clawboard: run fd63924c-… refused: target agent is not sandboxed for this restricted Workboard card. Sandbox the agent, or set fullHostWorkers (README).
04:22:29 clawboard: dispatch from the Bar: 0 started, 0 promoted, 2 failed
04:22:29 clawboard: dispatch: Agent not sandboxed: see Reef setup. Run the agent in a Docker sandbox, or set clawboard's fullHostWorkers (README, Run now and dispatch).
04:22:34 clawboard: run fd63924c-…: ok
04:23:19 clawboard: dispatch from the Bar: 1 started, 0 promoted, 0 failed
04:24:10 clawboard: run 817b4fbd-…: ok
04:25:11 clawboard: approve 817b4fbd-…: ok
```

## On the Bar (emulator)

The same flow, pressed on the Bar: Run now on a high-priority ready card (Start twice), then Approve (Start twice).
Gateway log: `04:47:29 run a47ffa23-…: ok`, `04:49:12 approve a47ffa23-…: ok`.

| | |
|---|---|
| ![Ready card, "Press Start again to run."](reef/1-run-now-confirm.png) | Run now asks for a second press, since it spends model time. |
| ![Working: "main, working 28s, beat 25s ago"](reef/2-working-back.png) ![Front: 1 working](reef/2-working-front.png) | The worker is running. The heartbeat age and the worker's latest note ("Started: reading the card") come from Workboard. |
| ![In review: "main, waiting 14s for you"](reef/3-review-back.png) ![Front: 1 review](reef/3-review-front.png) | The run ended without `workboard_complete`, so the lifecycle sweep put the card in review. |
| ![Front: Approved](reef/4-approved-front.png) | Start twice approves it, and Workboard moves the card to done. |
| ![Back: "Agent not sandboxed: see Reef setup"](reef/5-needs-sandbox-back.png) | With `fullHostWorkers` off again, Run now on the Bar shows the plugin's phrase on the private back. |

## Findings

1. **Fixed in #195: Run now and dispatch could not start a worker on a default gateway.** See above.
2. **A worker that completes skips review.** In OpenClaw 2026.11.4, `workboard_complete` (`store.complete`) moves the
   card to `done`. Only a run that ends without `workboard_complete` lands in `review`, through the lifecycle sweep.
   So with well-behaved workers, Reef's review column and Approve stay empty. Done cards still carry the worker's
   summary as their note. This is Workboard's behaviour, not a Reef bug, but the Reef README and pitch
   ("approve cards with Start") should say it. #195's README section does.
3. **`hb` is shown for a card in review** (`"c":"review","hb":40` above; `openclaw-plugin/src/snapshot.ts:169-177`). The claim and its `lastHeartbeatAt` stay
   until the card leaves review, so the age keeps counting on a card nobody works on. Suggested fix: in
   `openclaw-plugin/src/snapshot.ts`, where `hb` is computed, report `-1` unless the card's column is `running`.
   The Bar's back screen only shows "beat … ago" for working cards, so this changes nothing visible today.
4. **A review card's note is the last progress note**, for example "Halfway: checks running". The run's final answer
   ("Card complete: 3 checks passed.") is in the session transcript, not on the card.
5. **The Bar doesn't word dispatch refusals.** For a refused dispatch, `bar-app/src/lib/source.ts` (`dispatched`) shows
   "2 could not start" and ignores the plugin's `message`. For Run now it shows the message on the private screen, as
   pictured, but has no `CODE_TEXT` entry for `needs_sandbox`, so the public screen gets the generic phrase.
   Suggested fix: add `needs_sandbox: "Agent not sandboxed: see setup"` to `CODE_TEXT`, and in `dispatched` prefer
   that text when the answer's `code` is `needs_sandbox`.
6. **Act log says `failed`, not the code.** The plugin logs `run …: failed` rather than `needs_sandbox`. The line
   before it already has the raw refusal and the fix, so this is cosmetic.
7. **Ages (#132, #168) behave as intended live.** On running cards, `age` counts from `startedAt` and grows across
   heartbeats (6 → 21 → 26 → 41 s). `u` stays the same through two heartbeats and their comments. `hb` drops back
   to about 2 s after each heartbeat. `workboard.cards.list` returns `events` with `toStatus` for each move.

## Not verified

- A real Bar on a LAN (the emulator is the only device used).
- A real model behaving as a worker. The scripted worker calls exactly what the worker prompt asks for. A real
  model may phrase notes differently or forget `workboard_complete`; Workboard then sends the card to review, as
  shown.
- A sandboxed agent, the other way to make Run now work without `fullHostWorkers`. This container has no Docker.
- `workboard_block` (the blocked column from a worker).

## Run it yourself

Set up the gateway, fakes and plugin as in [Clawback's real-gateway-run.md](https://github.com/kitiyeung/clawback/blob/main/docs/real-gateway-run.md):
`openclaw plugins enable workboard`, then link-install `openclaw-plugin` with `--force`. Then:

```sh
node tools/real-gateway/fakes.mjs 8081 8082 ~/rg &      # WORKER_STEP_MS=20000 by default
openclaw gateway run > ~/rg/gateway.log 2>&1 &
GW_LOG=~/rg/gateway.log tools/real-gateway/reef-scenario.sh
```

For the Bar, run `tools/emu/emu-up.sh 7341 18791`, then build and install `bar-app`. Put the listener
address (the container IP from `hostname -I`) and the token from `<stateDir>/clawboard/listener-token` in the
settings with `PUT /api/apps/settings?app_id=io.github.kitiyeung.reef`, body
`{"version":2,"values":{"address":"http://<ip>:18791","token":"…"}}`, and run the app.
