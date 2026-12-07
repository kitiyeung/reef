# Reef privacy

- **Demo mode** (no listener address): the app makes no network requests.
- **Connected**, the Bar app talks only to the listener address you set: the Reef
  plugin on your own OpenClaw gateway. It reads card titles, agents, ages and the latest
  note, and sends your approvals, send-back reasons and dispatch requests. Nothing goes
  to anyone else, and nothing is stored on the Bar beyond the app's settings.
- That traffic is **plain HTTP**: the listener token, card titles and notes cross your
  network unencrypted. Use it on a network you trust (your LAN or a VPN), and set the
  plugin's `listen.host` to that network's address so it is not open on others.
- The plugin reads and changes cards only in your gateway's Workboard, through the
  gateway's own API. It keeps one file: its listener token, in its state folder (mode
  0600). The `clawboard_status` tool tells only the owner where that file is; it does
  not put the token into the chat. Errors sent to the Bar are fixed phrases, never the
  gateway's own error text.
- The front screen, which faces the room, never shows text from a card: only counts
  and a short word after a press.
- The back screen is private by default. Set "Who can see the screens" to "Both public:
  no titles or notes" and the back hides card titles and notes, and shows an error in
  the app's own words only. It still shows columns, counts, agent names, ages and your
  own send-back reason labels.
