# Reef Bar app

The BUSY Bar side of [Reef](../README.md): your OpenClaw Workboard on both screens.
Controls, settings, setup and the plugin contract are in the prototype's README; the
firmware rules for this code are in Clawback's [bar-app/AGENTS.md](https://github.com/kitiyeung/clawback/blob/main/bar-app/AGENTS.md).

```sh
npm ci && npm run typecheck && npm run build   # dist/io.github.kitiyeung.reef.tgz
npx busy-cli app install --addr <bar> && npx busy-cli app run --addr <bar>
```

| File | What |
|---|---|
| `src/main.ts` | State, input, polling, actions, sounds, Bolt's one-shots. |
| `src/lib/board.ts` | The board from the plugin, checked field by field. |
| `src/lib/source.ts` | The plugin's listener, and the demo board. |
| `src/lib/front.ts` | Front screen: Bolt, the key count, banners. |
| `src/lib/back.ts` | Back screen: list, card, send-back, dispatch, offline, skeleton. |
| `src/lib/text.ts` | Text measured in pixels of the small font: fit and wrap. |
| `src/lib/screen.ts` | Sends only changed elements, one request at a time. |
| `art/` | Bolt, the sounds and the icons: `python3 art/build.py` writes `src/animations`, `src/sounds` and the icons. |
