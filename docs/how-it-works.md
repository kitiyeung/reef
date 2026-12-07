# Reef: how it works

Notes for developers and reviewers. The [README](../README.md) is the user guide.

## Design

Reef follows Clawback's design ([docs/design/README.md](https://github.com/kitiyeung/clawback/blob/main/docs/design/README.md)) so the two apps read as
one family: glance first, calm by default, public front and private back, every press shows.

- **Bolt the robot** comes from Clawback's character set (`bar-app/art/cast.py` is a copy), so Reef has its own face,
  not Clawback's crab. One new section, `work`: a hammer raised and struck once a second with a spark. Sections: `idle`, `work`, `alert` (loops) and `snip`, `cheer` (one-shots: a
  card queued, retried or sent back; a card approved). Packaged as `.anim` files, so the firmware plays the frames.
  Each one-shot is drawn as a new element: once a one-shot has ended, firmware 1.5.1 ignores section changes on that
  element, which would leave Bolt frozen.
- **Sounds** (`.snd`, made by `art/build.py`): `review` (two soft notes up), `approve` (a bright blip),
  `back` (a soft low tick), `go` (three notes up).
- **Icons:** front 8x8 is a little board with a blue, a green and an amber card in a slate frame; back 11x11 is the
  same board in `#888888`.
- **Back:** small font only (no `tiny`), small-caps caption and hints, nothing past x 146, scrollbar at x 144-145,
  no text darker than `#666666`; a skeleton while the first read loads; Bolt at 2x on the offline, empty and
  dispatch screens.

`python3 bar-app/art/build.py` (Python 3.10+, Pillow) rebuilds the animations, sounds and icons; the outputs are
committed.

Focus is respected for free: when BUSY starts, the firmware stops the app, and
Reef has no BUSY logic of its own.


## How the plugin reaches Workboard

Workboard keeps its cards in its own SQLite store and exposes them as Gateway RPC
methods, the same ones the Control UI and `openclaw workboard dispatch` use
(`docs/plugins/workboard.md` in the OpenClaw package):

| Bar action | Gateway method (scope) |
|---|---|
| read the board | `workboard.cards.list {boardId, sinceRevision}` (operator.read); an unchanged board answers `{unchanged: true}` |
| approve, queue, retry, send back | `workboard.cards.move {id, status, expectedUpdatedAt}` then `workboard.cards.comment {id, body}` (operator.write) |
| run now | `workboard.cards.start {id}` |
| dispatch | `workboard.cards.dispatchWithOptions {boardId, maxStarts}` |

The in-process `api.runtime.gateway.request` is reserved for bundled and official
plugins (`docs/plugins/sdk-runtime/gateway-and-nodes.md`), so the plugin calls the
Gateway as a client with the SDK's `callGatewayFromCli` from
`openclaw/plugin-sdk/gateway-runtime`. It must be a static import: a dynamic `import()`
made the gateway refuse to start with "Plugin entry is outside its captured source
package". Everything goes through a small `Workboard` interface
(`src/workboard.ts`), so another transport can replace it without touching the rest.


## Bar contract

The plugin's listener, JSON, `Authorization: Bearer <token>` on everything but health.

- `GET /clawboard/v1/health` → `{ok, app: "clawboard", v: 1}`
- `GET /clawboard/v1/board` →
  `{v: 1, board, pollS, maxStarts, counts: {review, blocked, running, ready, inbox, done}, cards: [{id, c, t, a, p, age, hb, n, u}], reasons: [label]}`.
  `c` is the column (triage, backlog, todo and scheduled are "inbox"), `t` the title
  (64 chars, flattened to ASCII), `a` the agent, `p` priority 0-3, `age` seconds
  in the column (since the worker started for a running card, else since the card
  entered its status, so heartbeats and comments don't restart it), `hb` seconds since
  the last heartbeat (-1 if none), `n` the latest note (140 chars; the plugin's own
  "... on the BUSY Bar" comments are skipped), `u` the card version (when it entered
  its status, so a comment doesn't make a press stale). At most 5 cards per column and 3 done; counts are
  always the real totals. The answer never passes 6 KB (`MAX_BOARD_BYTES`), so the Bar
  app stays inside its 128 KiB heap (#126; a 6 KB board peaks at about 97 KiB). Past
  that, the cuts are shared across columns: notes below each column's first card are
  cut to 60 chars, then the longest columns lose cards down to 2, then those notes go,
  then columns go down to 1 card. Each column's first card keeps its note (#175).
- `POST /clawboard/v1/act {id, action, u?, reason?}`; action is approve, queue, retry,
  run or return. Answers `{ok, status, message}`; 409 when the card changed (`u`
  differs) or is no longer in a column the action accepts, 404 when gone, 502
  `{ok: false, error: "failed", code, message}` when Workboard refused the move (`code`
  as below, `needs_sandbox` when Run now was refused because the agent is not sandboxed,
  `gateway_error` for a plain refusal).
- `POST /clawboard/v1/dispatch {}` → `{ok, started, promoted, failed}`, plus
  `code: "needs_sandbox"` and its `message` when a start was refused for that reason.
- `message` is always a fixed phrase, never the gateway's own error text (that stays in
  the gateway log), so the Bar may show it on a public screen.
- When the plugin can't reach Workboard, the answer is `{error, message}` with one of:

  | Status | `error` | Means |
  |---|---|---|
  | 502 | `workboard_unavailable` | Workboard is off (unknown method), or the gateway says it is unavailable |
  | 502 | `gateway_unauthorized` | The gateway refused the plugin's credentials (`gateway.token`, scopes, pairing) |
  | 502 | `gateway_error` | Anything else the gateway refused |
  | 504 | `gateway_timeout` | The gateway did not answer in time |
  | 504 | `gateway_unreachable` | No connection to the gateway (`gateway.url`, not running) |

- 401 `unauthorized` for a wrong token; 429 `rate_limited` after ten wrong tokens in a
  minute from one address, or for a second dispatch within 5 seconds.


## What was checked

| Check | Result |
|---|---|
| Plugin: typecheck, 53 unit and loopback tests | Pass on Node 24 (`npm run test:coverage`, gated at 90% lines). |
| Bar app logic: 21 unit tests | Pass (`npm test` in `bar-app/`), run in CI with the typecheck and build. |
| Plugin in a real OpenClaw 2026.11.4 gateway, read, approve, stale press | Pass (2026-11-30): real cards on the Bar, Start approved a real card, a repeated press answered 409 stale. |
| Run now, dispatch, heartbeats and summaries from a real worker | Pass (2026-12-04) with `fullHostWorkers`; refused with **Agent not sandboxed** without it. Details: [reef-worker-run.md](../../../docs/real-gateway/reef-worker-run.md). |
| Bar app on firmware 1.5.1 and 1.3.1 (emulator), demo, mock and live | Pass: every action, every view, wrong token, unreachable listener. |
| Heap | A full 6 KB board peaks at about 97 KiB of the app's 128 KiB (48 cards, #185). |
| Catalog tools | `check_manifest`, `check_markdown`, `check_png`, `create_package`, `validate_main_script` and `check_package` pass. |

Not tested yet: a real Bar on a LAN (only the emulator).

On OpenClaw 2026.11.4 a worker that calls `workboard_complete` moves its card from running straight to done, so review
on the Bar only sees runs that end without completing, and cards people put in review.
