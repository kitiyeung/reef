# Reef

**Your OpenClaw Workboard on the BUSY Bar.** The front screen is a little workshop that shows the room how your agents
are doing, and the back screen is the board itself. The buttons make the two calls that need you: approve a card in
review with **Start**, send it back with a reason by **holding OK**, and start work by **holding Start**.

| Front (public) | Back (private) |
|---|---|
| ![Bolt with its arms up, 1 card in review](screenshots/1-review-front@8x.png) | ![The board, attention first](screenshots/1-board-back@4x.png) |
| ![Bolt at work, 1 blocked and 2 working](screenshots/3-working-front@8x.png) | ![An open card](screenshots/2-card-back@4x.png) |
| ![Approved](screenshots/2-approved-front@8x.png) | ![Send back with a reason](screenshots/3-send-back-back@4x.png) |

**Try it without a gateway:** install Reef and open it. With no listener address set it runs a demo board that moves by
itself (workers finish into review, new cards arrive, and the story starts again once the board is quiet). Every
button works, and the app makes no network requests.

What is in this folder:

- [`bar-app/`](bar-app/): the BUSY Bar JS app (`io.github.kitiyeung.reef`).
- [`openclaw-plugin/`](openclaw-plugin/): the OpenClaw plugin (`clawboard`) that reads Workboard and serves the Bar.
- [`tools/mock-clawboard.mjs`](tools/mock-clawboard.mjs): the plugin's routes with a board that keeps moving, for
  trying the Bar app without OpenClaw.
- [`docs/how-it-works.md`](docs/how-it-works.md): design, the Workboard calls, the Bar contract and what was tested.
- [`PRIVACY.md`](PRIVACY.md): what leaves the Bar and the gateway, and what never does.

## Why

Workboard is OpenClaw's bundled Kanban for agent work: cards move through triage, ready, running, review, blocked and
done, and a dispatch pass starts workers on ready cards. It has no physical surface, so you open the Control UI to find
out that a card has been waiting in review for an hour.

Reef puts the two things that need a human on the desk: **cards waiting for you** (review and blocked) and **starting
work** (run now and dispatch). It also makes the board ambient: you can see from across the room that three agents are
working and one card is waiting, without anyone reading a title.

Focus comes first: when BUSY starts, the firmware stops the app, so Reef never competes with a focus block.

## How it uses the Bar

| Part | What it does |
|---|---|
| Front, 72x16 colour (public) | Bolt the robot runs the workshop: it hammers while agents work, raises its arms with amber eyes when a card waits in review or is blocked, dozes when the board is quiet, and sleeps when the plugin can't be reached. Beside it, the one count that matters most in bold (`1 review` in amber, `1 blocked` in red, `2 working` in green, `3 ready`, or `All clear`) and the other counts in gray. A word for a moment after a press: `Approved`, `Go!`. Never a title. |
| Back, 160x80 grayscale (private by default) | A caption with the selected card's column and place ("In review 1 of 2") and its position on the board. The list walks the whole board in attention order: review, blocked, working, ready, inbox, done, with a mark for each card's column, the title and its age, and a scrollbar. Under it: who, how long, the last heartbeat for working cards, and the latest summary, comment or block reason, scrolling. The hint row names each key in white and what it does in gray. |
| Wheel | Move through the cards (or the send-back reasons). |
| OK | Open the card: full title, status and the summary over three lines. OK again closes it. |
| Start | The obvious next step for the card's column: **approve** (review to done), **retry** (blocked to ready), **queue it** (inbox to ready), **run now** (ready: press twice, since it spends model time). |
| Hold OK | **Send back** a card in review or blocked, with a reason: Needs changes, Try another way (back to ready, so the next worker reads why), Not now (backlog), Blocked: needs me. The reason is written on the card as a comment. Reasons are configurable. |
| Hold Start | **Dispatch pass**, with a confirmation screen that says how many workers it can start. |
| Back | Close a view or cancel; on the list, jump to the top, then quit. Hold Back: quit. |
| Speaker | The app's own short sounds: a chime when a card arrives in review, and answers to your presses (approved, sent back, workers starting). Settings: also when agents finish, review and presses (default), off. |

### Screen roles

Setting "Who can see the screens": front public and back private
(default), or both public ("no titles or notes"), in which case the back shows "Card
for main" instead of titles, hides summaries and shows errors only in the app's own
words. Agent names, ages and send-back reason labels still show. The
front never shows text from a card.

## Set it up

You need an OpenClaw gateway (2026.11.4 or later, which runs on **Node 24.22.1 or later**) with Workboard turned on,
and a Bar that can reach the machine the gateway runs on. Where they run is up to you: the same network, a VPN or a
relay. Nothing here assumes a host or a network.

1. Turn on Workboard: `openclaw plugins enable workboard`.
2. Install the plugin from ClawHub, one line:
   ```sh
   openclaw plugins install clawhub:@kitiyeung/openclaw-reef
   ```
   Or from the packed file
   (`openclaw plugins install ./kitiyeung-openclaw-reef-0.1.0.tgz --accept-capabilities --force`), or from a clone of
   this repository:
   ```sh
   cd openclaw-plugin && npm ci --ignore-scripts && npm run build
   openclaw plugins install --link --accept-capabilities .
   ```
3. Ask any agent for **clawboard_status**. It lists the addresses of this machine the Bar can use and the file that
   holds the listener token (`listener-token`). Print the token from that file; it is never put into the chat.
4. On the Bar's web page, open Apps, Reef, paste the address and the token, and restart the app.
5. Recommended: set `listen.host` to the address you pasted (see [Network and token](#network-and-token)).
6. For Run now and dispatch from the Bar, read [Run now and dispatch](#run-now-and-dispatch).

### Plugin settings

All optional (`plugins.entries.clawboard.config`):

| Key | Default | What |
|---|---|---|
| `board` | `default` | Which Workboard Cards board the Bar shows. |
| `gateway.url`, `gateway.token` | empty | Empty: the gateway the plugin runs in, found the way the `openclaw` CLI finds it. Set them to point at another gateway. |
| `listen.host`, `listen.port`, `listen.token` | `0.0.0.0`, `18791`, generated | The plugin's own listener for the Bar, so the gateway can stay on loopback. `0.0.0.0` is every interface; set the LAN address instead (an IPv6 address works too). The token is generated once and kept in the plugin's state folder; a configured one must be at least 16 characters, or the listener does not start. |
| `maxStarts` | 3 | Most workers one dispatch from the Bar may start. |
| `fullHostWorkers` | `false` | Let Run now and dispatch start agents that are not sandboxed. See [Run now and dispatch](#run-now-and-dispatch). |
| `pollSeconds` | 10 | How often the Bar reads the board. |
| `doneHours` | 24 | How long done cards stay on the Bar. |
| `reasons` | the four above | Send-back choices: `[{ "label": "...", "to": "ready" \| "todo" \| "backlog" \| "blocked" }]`, up to six. Labels are flattened to ASCII for the Bar's fonts. |

### Run now and dispatch

Workboard starts a worker for a gateway client without `operator.admin` only when the agent
runs in a writable Docker sandbox. Most gateways don't sandbox their agents, so out of the
box Run now and dispatch from the Bar are refused, and the Bar says **Agent not sandboxed:
see Reef setup**. You can fix this in one of two ways:

- **Sandbox the agent** that works the cards (OpenClaw's sandbox docs). Nothing changes in Reef.
- **Set `fullHostWorkers: true`**:
  `openclaw config set plugins.entries.clawboard.config.fullHostWorkers true`. The plugin
  then asks for `operator.admin` on worker starts only, as `openclaw workboard dispatch
  --admin` does, and workers get full-host workspace access, like a Start in the Control
  UI. Anyone holding the listener token can then start such workers, so keep the listener
  on a network you trust.

With either fix, a worker shows on the Bar as running with its heartbeat age (`hb`) and its
latest progress note. When it calls `workboard_complete`, Workboard moves the card straight
to **done** with the summary as its note. A run that ends without calling it goes to
**review** at the next lifecycle sweep (about a minute), where Start approves it.

### Network and token

The listener's token can approve cards and start workers that spend model time, so
treat it like a password.

- **Plain HTTP.** The Bar has no TLS client for this, so the token, card titles and
  notes cross the network in clear. Use it on a network you trust (your LAN or a VPN),
  never across the internet.
- **Every interface by default.** `listen.host` defaults to `0.0.0.0` so the Bar finds
  the listener without setup. On a machine with a public interface (a VPS, say) that
  opens it to the internet too: set `listen.host` to the LAN or VPN address the Bar
  uses (`clawboard_status` lists this machine's addresses).
- **The token** is 24 random characters, written once to `listener-token` in the
  plugin's state folder with mode 0600. `clawboard_status` names that file and the
  token's first four characters; it does not print the token, so it stays out of chat
  transcripts and messaging channels. A configured `listen.token` shorter than 16
  characters is refused.
- **Limits.** Ten wrong tokens in a minute from one address, and that address gets 429
  for the rest of the minute. One dispatch pass every 5 seconds. Bodies over 1 KiB are
  refused, and are read only after the token check.

## Develop

Node 24.22.1 or later: the OpenClaw SDK the plugin tests load does not parse on Node 22.

```sh
# Plugin: typecheck and unit tests with coverage
cd openclaw-plugin && npm ci --ignore-scripts && npm run test:coverage

# Bar app: logic tests, typecheck and build
cd bar-app && npm ci && npm test && npx tsc && npx busy-cli build

# Install on a Bar or an emulator, at its address
npx busy-cli app install --addr <bar-address> && npx busy-cli app run --addr <bar-address>

# A mock listener with a board that keeps moving (port, token)
node tools/mock-clawboard.mjs 18802 mock-token-0123456789
```

## Known limits

- One board per plugin (`board`); picking a board on the Bar is not there yet.
- Send back uses preset reasons only; there is no free text from the Bar, by design.
- The plugin reads Workboard when the Bar asks (cached 2 s), so a change shows within one poll (`pollSeconds`).
- On OpenClaw 2026.11.4 a worker that calls `workboard_complete` moves its card straight to done, so review only sees
  runs that end without completing.
- Tested on the BUSY emulator (firmware 1.5.1 and 1.3.1); not yet on a physical Bar.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE). Not affiliated with OpenClaw.
