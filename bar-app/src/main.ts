// Reef: your OpenClaw Workboard on the BUSY Bar.
//
// The front (public) is Bolt the robot running the workshop: hammering while agents work, claws up when a
// card waits for you, with the board's key count beside it. The back (private) is the board: the wheel
// walks the cards in the order that needs you first, Start does the obvious next thing (approve, retry, queue,
// run), holding OK sends a card back with a reason, and holding Start runs a dispatch pass.
// With no listener address it runs a demo board that evolves by itself.
import { device } from "@shared/device";
import { loadValues, text, flag, choice } from "@shared/settings";
import manifest from "./appmeta/manifest.json";
import { START, canSendBack, type Action, type Board, type Card, type Trouble } from "./lib/board";
import { back, type View } from "./lib/back";
import { FRONT, SHOT_MS, front, type Shot, type ShotNow } from "./lib/front";
import { createScreen } from "./lib/screen";
import { demoSource, remoteSource, shown, type Failure, type Source } from "./lib/source";

const APP = manifest.id;
const NOTE_MS = 3500;
const BANNER_S = 3;
const CONFIRM_MS = 4000;
/** Waits after failures, in seconds: 10, 20, 40, 80, then 300. */
const BACKOFF_S = [10, 20, 40, 80, 300];
/** Failed reads in a row that keep the last board on screen, marked stale, before the "can't reach" scene. */
const STALE_READS = 2;
/** Slack, in seconds, when telling a card that just arrived from one that was only scrolled off the list. */
const NEW_SLACK_S = 5;
/** The app's own sounds (art/build.py): a card waits, approved, sent back, workers starting. */
type Tune = "review" | "approve" | "back" | "go";
/** Sound setting: "all" also chimes when an agent finishes a card; "review" (default) plays the review chime and
 * the answers to your own presses; "off" is silent. */
type Sound = "all" | "review" | "off";

function report(err: unknown): void {
  console.error(`${APP}: ${err instanceof Error ? err.message : String(err)}`);
}

const TROUBLE: Record<Failure, Trouble> = { unauthorized: "token", offline: "offline", unavailable: "workboard", bad_answer: "mismatch", bad_address: "address", gateway_auth: "gateway_auth", gateway: "gateway", gateway_down: "gateway_down" };

function main(): void {
  const screen = createScreen(APP, report);
  let board: Board | null = null;
  let failure: Failure | null = null;
  let loading = true;
  let demo = true;
  let isPrivate = true;
  let sound: Sound = "review";
  let view: View = "list";
  let selected = 0;
  let reason = 0;
  let note: string | null = null;
  let confirm: string | null = null;
  let tick = 0;
  let banner: { text: string; color: string; until: number } | null = null;
  let shot: ShotNow | null = null;
  let shots = 0;
  let shotTimer: ReturnType<typeof setTimeout> | null = null;

  let source: Source | null = null;
  let stopped = false;
  let inFlight = false;
  /** A read was asked for while one was running (after an action): read again when it ends. */
  let again = false;
  let busy = false;
  let failures = 0;
  let stale = false;
  /** Ids to select on the next read, best first: the card on screen, or after an action the cards around it. */
  let keep: string[] = [];
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let noteTimer: ReturnType<typeof setTimeout> | null = null;
  let confirmTimer: ReturnType<typeof setTimeout> | null = null;
  let animTimer: ReturnType<typeof setInterval> | null = null;
  /** Cards seen in review and done on the last read, to notice what's new. */
  let seenReview: string[] | null = null;
  let seenDone: string[] = [];
  let seenAt = 0;

  const render = () => {
    if (stopped) return;
    const trouble = failure ? TROUBLE[failure] : null;
    void screen.draw(
      front({ board, trouble, loading, shot, banner: banner && banner.until > tick ? banner : null }).concat(
        back({ board, trouble, loading, demo, stale, private: isPrivate, view, selected, reason, note, confirm, shot, now: Date.now() }),
      ),
    );
  };

  const play = (tune: Tune) => {
    if (sound === "off" || stopped) return;
    void device.AudioPlay({ application_name: APP, path: `sounds/${tune}.snd` }).catch(report);
  };

  /** Plays one of Bolt's one-shots on both screens, then gives it back its mood's loop. */
  const shoot = (s: Shot) => {
    shot = { kind: s, n: ++shots };
    if (shotTimer !== null) clearTimeout(shotTimer);
    shotTimer = setTimeout(() => {
      shotTimer = null;
      shot = null;
      render();
    }, SHOT_MS[s]);
  };

  const show = (textValue: string, color: string) => {
    banner = { text: textValue, color, until: tick + BANNER_S };
  };

  const say = (value: string) => {
    note = value;
    if (noteTimer !== null) clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {
      noteTimer = null;
      note = null;
      render();
    }, NOTE_MS);
    render();
  };

  const current = (): Card | undefined => (board ? board.cards[selected] : undefined);
  /** The person chose the selected card: keep it across reads, failed ones included. */
  const hold = () => {
    const card = current();
    keep = card ? [card.id] : [];
  };

  /** Selects the first of `keep` still on the board. A card view whose card is gone, or can no longer be sent back,
   * closes rather than move on to whichever card took its place. */
  const reselect = () => {
    if (!board) return;
    let at = -1;
    for (const id of keep) if (at < 0) at = board.cards.findIndex((c) => c.id === id);
    selected = at >= 0 ? at : Math.max(0, Math.min(selected, board.cards.length - 1));
    hold();
    const card = current();
    if (view === "detail" || view === "reasons") {
      if (at < 0) say("Card is gone.");
      else if (view === "reasons" && card && !canSendBack(card.c)) say(`Card is ${card.c} now.`);
      else return;
      view = "list";
    }
  };

  /** Chimes and a front banner for what arrived since the last read; quiet on the first read. A card counts as
   * arrived when it is new to the list and changed since that read: one that only scrolled into the list (a column
   * past the plugin's cap, the top done cards) has waited longer. */
  const notice = (next: Board) => {
    const review: string[] = [];
    const done: string[] = [];
    const fresh = (c: Card) => c.age <= (next.readAt - seenAt) / 1000 + NEW_SLACK_S;
    let newReview = false;
    let newDone = false;
    for (const c of next.cards) {
      if (c.c === "review") review.push(c.id);
      if (c.c === "done") done.push(c.id);
      if (seenReview && fresh(c)) {
        if (c.c === "review" && seenReview.indexOf(c.id) < 0) newReview = true;
        if (c.c === "done" && seenDone.indexOf(c.id) < 0) newDone = true;
      }
    }
    if (seenReview) {
      // A new card in review shows on the front by itself (Bolt raises its arms, the count turns amber).
      if (newReview) play("review");
      else if (newDone) {
        show("Done", FRONT.running);
        if (sound === "all") play("approve");
      }
    }
    seenReview = review;
    seenDone = done;
    seenAt = next.readAt;
  };

  const animate = () => {
    if (animTimer !== null || stopped) return;
    // Once a second while the app is open, so ages count and banners end. Bolt's frames are the firmware's job.
    animTimer = setInterval(() => {
      tick++;
      if (banner && banner.until <= tick) banner = null;
      render();
    }, 1000);
  };

  const schedule = (seconds: number) => {
    if (stopped) return;
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void refresh().catch(report);
    }, seconds * 1000);
  };

  async function refresh(): Promise<void> {
    if (!source || stopped) return;
    if (inFlight) {
      again = true;
      return;
    }
    inFlight = true;
    try {
      const loaded = await source.load();
      if (stopped) return;
      loading = false;
      if (loaded.ok) {
        failures = 0;
        failure = null;
        stale = false;
        notice(loaded.board);
        board = loaded.board;
        reselect();
        animate();
        schedule(board.pollS);
      } else {
        console.error(`${APP}: ${loaded.failure}: ${loaded.detail}`);
        schedule(BACKOFF_S[Math.min(failures, BACKOFF_S.length - 1)]!);
        failures++;
        // A dropped request or two keeps the last board up; other failures need the person, so they show at once.
        stale = board !== null && loaded.failure === "offline" && failures <= STALE_READS;
        if (!stale) {
          failure = loaded.failure;
          board = null;
        }
      }
      render();
    } finally {
      inFlight = false;
    }
    if (again && !stopped) {
      again = false;
      await refresh();
    }
  }

  const clearConfirm = () => {
    confirm = null;
    if (confirmTimer !== null) clearTimeout(confirmTimer);
    confirmTimer = null;
  };

  /** Runs one action on the selected card, then reads the board again. One at a time. */
  async function act(action: Action, reasonIndex?: number): Promise<void> {
    const card = current();
    if (!source || !card || busy) return;
    busy = true;
    say("Working...");
    // After it, stay at this place in the attention order: on the card after this one, or else the one before.
    const ids = board!.cards.map((c) => c.id);
    const around = ids.slice(selected + 1).concat(ids.slice(0, selected).reverse());
    try {
      const done = await source.act(card.id, action, card.u, reasonIndex);
      if (done.ok) {
        keep = around;
        if (action === "approve") {
          show("Approved", FRONT.running);
          shoot("cheer");
          play("approve");
          seenDone.push(card.id);
        } else if (action === "run") {
          show("Go!", FRONT.running);
          shoot("snip");
          play("go");
        } else {
          shoot("snip");
          play("back");
        }
      }
      view = "list";
      say(shown(done, isPrivate));
    } finally {
      busy = false;
    }
    await refresh();
  }

  async function dispatch(): Promise<void> {
    if (!source || busy) return;
    busy = true;
    say("Dispatching...");
    try {
      const done = await source.dispatch();
      if (done.ok && (done.started ?? 0) > 0) {
        show(`Go: ${done.started}`, FRONT.running);
        shoot("snip");
        play("go");
      }
      view = "list";
      say(shown(done, isPrivate));
    } finally {
      busy = false;
    }
    await refresh();
  }

  /** Start on a card: the obvious next step for its column. */
  const primary = () => {
    const card = current();
    if (!card) return;
    const step = START[card.c];
    if (!step) return say(card.c === "running" ? "Working on it. OK: open" : "Already done.");
    // Starting a worker spends model time, and an approval can't be undone from the Bar: both take a second press.
    if ((step.action === "run" || step.action === "approve") && confirm !== card.id) {
      clearConfirm();
      confirm = card.id;
      confirmTimer = setTimeout(() => {
        confirmTimer = null;
        confirm = null;
        render();
      }, CONFIRM_MS);
      return render();
    }
    clearConfirm();
    return void act(step.action).catch(report);
  };

  const quit = () => {
    if (stopped) return;
    stopped = true;
    for (const t of [pollTimer, noteTimer, confirmTimer, shotTimer]) if (t !== null) clearTimeout(t);
    if (animTimer !== null) clearInterval(animTimer);
    pollTimer = noteTimer = confirmTimer = shotTimer = null;
    animTimer = null;
    // Not detached from inside the handler: with nothing else left, the unbind stops the app on the spot.
    setTimeout(unbind, 0);
  };

  const unbind = listen("input", (event) => {
    if (stopped) return;
    if (event.key === "encoder") {
      if (view === "reasons" && board) {
        reason = Math.min(board.reasons.length - 1, Math.max(0, reason - event.delta));
      } else if (view !== "dispatch" && board) {
        // Clockwise (delta 1) is "up" on the Bar; turning down walks down the board.
        selected = Math.max(0, Math.min(board.cards.length - 1, selected - event.delta));
        hold();
        clearConfirm();
      }
      render();
      return;
    }
    if (event.key === "back" && event.action === "long") return quit();

    if (event.action === "long") {
      if (!board) return;
      note = null;
      const card = current();
      if (event.key === "start" && (view === "list" || view === "detail")) {
        clearConfirm();
        view = "dispatch";
      } else if (event.key === "ok" && card && canSendBack(card.c) && view !== "dispatch") {
        view = "reasons";
        reason = 0;
      }
      return render();
    }
    if (event.action !== "short") return;

    if (event.key === "back") {
      // Firmware 1.3.1 clears the app's screen on a short Back, so the next frame is sent in full.
      screen.forget();
      if (confirm) clearConfirm();
      else if (view !== "list") view = "list";
      else if (board && selected > 0) {
        selected = 0;
        hold();
      }
      else return quit();
      return render();
    }
    if (!board) {
      if (event.key === "start") void refresh().catch(report);
      return;
    }
    if (event.key === "ok") {
      if (view === "list" && current()) view = "detail";
      else if (view === "detail") view = "list";
      return render();
    }
    if (event.key === "start") {
      if (view === "dispatch") return void dispatch().catch(report);
      if (view === "reasons") return void act("return", reason).catch(report);
      return primary();
    }
  });

  render();
  void (async () => {
    const values = await loadValues();
    const address = text(values, "address", "");
    const token = text(values, "token", "");
    isPrivate = choice(values, "screens", ["back_private", "both_public"] as const, "back_private") === "back_private";
    sound = choice(values, "sound", ["all", "review", "off"] as const, "review");
    demo = flag(values, "demo", false) || address === "";
    source = demo ? demoSource() : remoteSource(address, token);
    await refresh();
  })().catch(report);
}

main();
