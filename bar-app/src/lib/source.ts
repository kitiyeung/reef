// Where the board comes from: the Reef plugin's listener, or a demo board that evolves on its own.
import { COLUMNS, readBoard, zeroCounts, type Action, type Board, type Column } from "./board";

export type Failure = "unauthorized" | "offline" | "unavailable" | "bad_answer" | "bad_address" | "gateway_auth" | "gateway" | "gateway_down";
export type Loaded = { ok: true; board: Board } | { ok: false; failure: Failure; detail: string };
export type { Action };
export interface Done {
  ok: boolean;
  /** A fixed phrase, safe on a public screen. */
  message: string;
  /** The gateway's own words when it refused, for a private screen only: they may quote a card. */
  detail?: string;
  /** Workers a dispatch started. */
  started?: number;
}

/** What to show for an answer: the gateway's words only on a private screen. */
export function shown(done: Done, isPrivate: boolean): string {
  return (isPrivate && done.detail) || done.message;
}

export interface Source {
  readonly demo: boolean;
  load(): Promise<Loaded>;
  act(id: string, action: Action, u: number, reason?: number): Promise<Done>;
  dispatch(): Promise<Done>;
}

/** Answers larger than this are refused before parsing: the app heap is 128 KiB. */
const MAX_BODY_BYTES = 16 * 1024;

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** A host (name, IPv4 or bracketed IPv6), an optional port and an optional path, with or without http(s)://. */
const ADDRESS = /^(https?:\/\/)?([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d{1,5})?(\/(?!\/)\S*)?$/i;

/** The listener's API root for an address as typed: "http://" added when no scheme is given, as shared/device.ts does
 * for the Bar's own address. Null when it is not an address at all. */
export function listenerRoot(address: string): string | null {
  const a = address.trim();
  const m = ADDRESS.exec(a);
  if (!m) return null;
  return (m[1] ? a : `http://${a}`).replace(/\/+$/, "") + "/clawboard/v1/";
}

/** The plugin's listener. Never throws: every failure is a value the screen can show. */
export function remoteSource(address: string, token: string): Source {
  const root = listenerRoot(address);
  if (root === null) return badAddress(address);
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

  async function post(path: string, body: unknown): Promise<Record<string, unknown> | null> {
    try {
      const response = await fetch(root + path, { method: "POST", headers, body: JSON.stringify(body) });
      const raw = await response.text();
      if (raw.length > MAX_BODY_BYTES) return { ok: false, message: "Answer too large" };
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return { ok: false, message: `HTTP ${response.status}` };
      }
    } catch (err) {
      console.error(`clawboard: ${path} failed: ${reason(err)}`);
      return null;
    }
  }

  return {
    demo: false,
    async load(): Promise<Loaded> {
      let response: Response;
      try {
        response = await fetch(root + "board", { headers });
      } catch (err) {
        // On the Bar, fetch rejects with a plain string such as "Failed to connect to server".
        return { ok: false, failure: "offline", detail: reason(err) };
      }
      const status = response.status;
      // 429: the listener shuts out an address after too many wrong tokens.
      if (status === 401 || status === 403 || status === 429) {
        await response.text();
        return { ok: false, failure: "unauthorized", detail: `HTTP ${status}` };
      }
      if (status === 502 || status === 504) {
        // The plugin is up but can't use the gateway; its `error` says why (openclaw-plugin/src/workboard.ts).
        const error = errorOf(await response.text());
        const known = LOAD_FAILURE[error];
        const failure = typeof known === "string" ? known : status === 504 ? "gateway_down" : error ? "gateway" : "unavailable";
        return { ok: false, failure, detail: `HTTP ${status} ${error}` };
      }
      if (!response.ok) {
        await response.text();
        return { ok: false, failure: "offline", detail: `HTTP ${status}` };
      }
      try {
        // Always read to the end, as every call here does (issue #139); the size is checked before parsing, which is
        // where a large answer would cost the heap most.
        const raw = await response.text();
        if (raw.length > MAX_BODY_BYTES) return { ok: false, failure: "bad_answer", detail: "answer too large" };
        return { ok: true, board: readBoard(JSON.parse(raw)) };
      } catch (err) {
        return { ok: false, failure: "bad_answer", detail: reason(err) };
      }
    },
    async act(id, action, u, r) {
      const body: Record<string, unknown> = { id, action, u };
      if (r !== undefined) body.reason = r;
      const answer = await post("act", body);
      if (!answer) return { ok: false, message: "Can't reach the plugin" };
      if (answer.ok !== true) return refused(answer, "Workboard refused it");
      return { ok: true, message: typeof answer.message === "string" ? answer.message.slice(0, 40) : "Done" };
    },
    async dispatch() {
      const answer = await post("dispatch", {});
      if (!answer) return { ok: false, message: "Can't reach the plugin" };
      if (answer.ok !== true) return refused(answer, "Dispatch refused");
      const code = typeof answer.code === "string" ? answer.code : undefined;
      return dispatched(Number(answer.started) || 0, Number(answer.promoted) || 0, Number(answer.failed) || 0, code);
    },
  };
}

/** The `error` of a JSON answer, or "". */
function errorOf(raw: string): string {
  try {
    const error = (JSON.parse(raw) as Record<string, unknown>).error;
    return typeof error === "string" ? error : "";
  } catch {
    return "";
  }
}

/** The plugin's gateway failures (openclaw-plugin/src/workboard.ts) on a board read. */
const LOAD_FAILURE: Record<string, Failure | undefined> = {
  workboard_unavailable: "unavailable",
  gateway_unauthorized: "gateway_auth",
  gateway_error: "gateway",
  gateway_timeout: "gateway_down",
  gateway_unreachable: "gateway_down",
};

/** The app's own words for the plugin's stable error codes, so they show on any screen. */
const CODE_TEXT: Record<string, string | undefined> = {
  unauthorized: "Token refused",
  workboard_unavailable: "Workboard is off",
  gateway_unauthorized: "Gateway refused the plugin",
  gateway_error: "Workboard refused it",
  gateway_timeout: "Gateway did not answer",
  gateway_unreachable: "Can't reach the gateway",
  needs_sandbox: "Agent not sandboxed",
};

/** Refusals whose message the plugin builds from fixed text (openclaw-plugin/src/actions.ts, listener.ts). */
const OWN_ERRORS = ["not_found", "stale", "not_allowed", "bad_request", "rate_limited"];

/** A refused act or dispatch in words. A refused move carries its reason in `code`; a code this app doesn't know
 * (a newer plugin's) shows its message on a private screen only, and `fallback` on a public one. */
export function refused(answer: Record<string, unknown>, fallback: string): Done {
  const text = typeof answer.message === "string" ? answer.message.slice(0, 40) : "";
  const error = typeof answer.error === "string" ? answer.error : "";
  const code = error === "failed" && typeof answer.code === "string" ? answer.code : error;
  const own = CODE_TEXT[code];
  if (typeof own === "string") return { ok: false, message: own };
  if (OWN_ERRORS.indexOf(error) >= 0 && text) return { ok: false, message: text };
  return { ok: false, message: fallback, detail: text || undefined };
}

/** A listener address that is not one: every read says so, and nothing is sent. */
function badAddress(address: string): Source {
  const message = "Check the listener address";
  return {
    demo: false,
    load: async () => ({ ok: false, failure: "bad_address", detail: `not an address: ${address.slice(0, 40)}` }),
    act: async () => ({ ok: false, message }),
    dispatch: async () => ({ ok: false, message }),
  };
}

/** What a dispatch did, in words. Workers that could not start are said first: often the model is not set up, or
 * (`code` needs_sandbox) the gateway won't start a worker on the host without the plugin's fullHostWorkers opt-in. */
export function dispatched(started: number, promoted: number, failed: number, code?: string): Done {
  if (failed > 0) {
    const why = code === "needs_sandbox" ? "not sandboxed" : "could not start";
    const message = started > 0 ? `${started} started, ${failed} ${why}` : code === "needs_sandbox" ? "Agent not sandboxed" : `${failed} ${why}`;
    return { ok: started > 0, started, message };
  }
  if (started > 0) return { ok: true, started, message: `Dispatched: ${started} started` };
  return { ok: true, started, message: promoted > 0 ? `${promoted} promoted, none started` : "Nothing to start" };
}

// ---------------------------------------------------------------------------------------------------------------
// Demo: a small team of agents working through a board. Runs with no plugin, so the catalog's reviewers and the
// judges can try every screen and every action. Time moves on each load (every few seconds).

interface DemoCard {
  id: string;
  c: Column;
  t: string;
  a: string;
  p: number;
  n: string;
  /** When the card last changed (ms). */
  at: number;
  /** Running cards: when the worker finishes (ms). */
  finishAt?: number;
  u: number;
}

const SUMMARIES: Record<string, string> = {
  d_notes: "Draft ready: 6 sections, 480 words, links checked.",
  d_vec: "Picked pgvector: simplest, fast enough at our size.",
  d_deps: "Bumped 14 packages; tests pass; one major left for you.",
  d_fb: "Top 3 asks: dark mode, CSV export, faster search.",
  d_dash: "The dashboard query missed an index; added it, 40x faster.",
  d_branch: "Deleted 23 merged branches; kept 4 with open PRs.",
  d_road: "Draft roadmap: 3 themes, 9 items, needs your ranking.",
};

/** The plugin's default send-back reasons, and where each sends the card. */
const DEMO_REASONS: [string, Column][] = [["Needs changes", "ready"], ["Try another way", "ready"], ["Not now", "inbox"], ["Blocked: needs me", "blocked"]];

/** Once nothing waits and nothing runs for this long, the demo starts its story again. */
export const DEMO_RESTART_MS = 20_000;

export function demoSource(): Source {
  let start = 0;
  let version = 1;
  const card = (id: string, c: Column, t: string, a: string, p: number, n: string, minutesAgo: number, extra?: Partial<DemoCard>): DemoCard => ({
    id, c, t, a, p, n, at: start - minutesAgo * 60_000, u: version++, ...extra,
  });
  let cards: DemoCard[] = [];
  let arrived = false;
  /** When the board last went quiet (nothing in review, blocked, working or ready), or null. */
  let quietSince: number | null = null;
  /** Starts the story from the top. Versions keep counting, so an action on a card from before is refused. */
  const restart = (now: number) => {
    start = now;
    arrived = false;
    quietSince = null;
    cards = [
      card("d_login", "review", "Fix the flaky login test", "main", 2, "All 212 tests pass; reran the race 50 times, no failures.", 6),
      card("d_keys", "blocked", "Rotate the API keys", "ops", 1, "Needs your 2FA code to sign in to the provider.", 23),
      card("d_notes", "running", "Draft the release notes", "writer", 1, "Reading the merged PRs since v0.3", 4, { finishAt: start + 14_000 }),
      card("d_vec", "running", "Compare three vector databases", "research", 1, "Benchmarking pgvector", 9, { finishAt: start + 42_000 }),
      card("d_deps", "ready", "Update the dependencies", "main", 1, "", 30),
      card("d_fb", "ready", "Summarise this week's feedback", "research", 2, "", 50),
      card("d_road", "inbox", "Plan the Q1 roadmap", "", 1, "Rough idea from Monday's call", 120),
      card("d_branch", "inbox", "Clean up old branches", "ops", 0, "", 300),
      card("d_docs", "done", "Ship the docs site", "writer", 1, "Live; 41 pages, search works.", 70),
      card("d_flights", "done", "Book flights to Berlin", "ops", 1, "Booked; the PDF is in your inbox.", 180),
    ];
  };
  restart(Date.now());

  const find = (id: string) => {
    for (const c of cards) if (c.id === id) return c;
    return null;
  };
  const move = (c: DemoCard, to: Column, now: number, note?: string) => {
    c.c = to;
    c.at = now;
    c.u = version++;
    if (note !== undefined) c.n = note;
    if (to === "running") {
      c.finishAt = now + 12_000 + (c.t.length % 4) * 4_000;
      c.n = "Working on it";
    }
  };
  const runningAgents = () => {
    const busy: string[] = [];
    for (const c of cards) if (c.c === "running") busy.push(c.a);
    return busy;
  };

  /** Moves the story on to `now`; once the board has been quiet for DEMO_RESTART_MS, starts it again. */
  const advance = (now: number) => {
    const quiet = cards.every((c) => c.c === "inbox" || c.c === "done");
    if (!quiet) quietSince = null;
    else if (quietSince === null) quietSince = now;
    else if (now - quietSince >= DEMO_RESTART_MS) restart(now);
    for (const c of cards) {
      if (c.c === "running" && c.finishAt !== undefined && now >= c.finishAt) {
        c.finishAt = undefined;
        move(c, "review", now, SUMMARIES[c.id] ?? "Done; see the session for details.");
      }
    }
    if (!arrived && now - start > 50_000) {
      arrived = true;
      cards.push(card("d_dash", "inbox", "Investigate the slow dashboard", "", 3, "Reported by 3 people this morning", 0));
      cards[cards.length - 1]!.at = now;
    }
  };

  const board = (now: number): Board => {
    const counts = zeroCounts();
    const sorted: DemoCard[] = [];
    for (const col of COLUMNS) {
      const list = cards.filter((c) => c.c === col);
      list.sort((x, y) => (col === "done" || col === "running" ? y.at - x.at : y.p - x.p || x.at - y.at));
      counts[col] = list.length;
      for (const c of list) sorted.push(c);
    }
    return {
      counts,
      cards: sorted.map((c) => ({
        id: c.id, c: c.c, t: c.t, a: c.a, p: c.p, n: c.n, u: c.u,
        age: Math.round((now - c.at) / 1000),
        hb: c.c === "running" ? Math.round(((now - c.at) / 1000) % 20) : -1,
      })),
      reasons: DEMO_REASONS.map((r) => r[0]),
      maxStarts: 3,
      pollS: 4,
      readAt: now,
    };
  };

  return {
    demo: true,
    async load() {
      const now = Date.now();
      advance(now);
      return { ok: true, board: board(now) };
    },
    async act(id, action, u, r) {
      const now = Date.now();
      const c = find(id);
      if (!c) return { ok: false, message: "Card is gone" };
      if (c.u !== u) return { ok: false, message: "Card changed. Look again." };
      switch (action) {
        case "approve":
          if (c.c !== "review") break;
          move(c, "done", now, "Approved on the BUSY Bar.");
          return { ok: true, message: "Approved" };
        case "queue":
          if (c.c !== "inbox") break;
          move(c, "ready", now);
          return { ok: true, message: "Queued for the next dispatch" };
        case "retry":
          if (c.c !== "blocked") break;
          move(c, "ready", now, "Retry requested on the BUSY Bar.");
          return { ok: true, message: "Back in Ready" };
        case "run":
          if (c.c !== "ready") break;
          move(c, "running", now);
          return { ok: true, message: "Worker starting" };
        case "return": {
          if (c.c !== "review" && c.c !== "blocked") break;
          const [label, to] = DEMO_REASONS[r ?? 0] ?? DEMO_REASONS[0]!;
          move(c, to, now, `Sent back on the BUSY Bar: ${label}.`);
          return { ok: true, message: `Sent back: ${label}` };
        }
      }
      return { ok: false, message: `Card is ${c.c} now` };
    },
    async dispatch() {
      const now = Date.now();
      const busy = runningAgents();
      let started = 0;
      {
        const ready = cards.filter((c) => c.c === "ready").sort((x, y) => y.p - x.p || x.at - y.at);
        for (const c of ready) {
          // Like Workboard: at most 3 per pass, one per agent, skipping agents already busy.
          if (started >= 3 || busy.indexOf(c.a) >= 0) continue;
          busy.push(c.a);
          move(c, "running", now);
          started++;
        }
      }
      return dispatched(started, 0, 0);
    },
  };
}
