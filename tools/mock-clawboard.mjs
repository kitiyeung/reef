#!/usr/bin/env node
// A stand-in for the Reef plugin's listener, for trying the Bar app without OpenClaw (dev tool, not shipped).
// It speaks the same contract as openclaw-plugin/src/listener.ts over a small in-memory board that keeps moving:
// running cards finish into review every ~20 s and a dispatch starts ready cards.
//
//   node tools/mock-clawboard.mjs [port] [token]       defaults: 18802, mock-token-0123456789
//
// Then set the Bar app's listener address to http://<this machine>:<port> and its token. "fail" as the token makes
// every board read answer 502, to see the "can't reach Workboard" screen.
import { createServer } from "node:http";

const PORT = Number(process.argv[2] ?? 18802);
const TOKEN = process.argv[3] ?? "mock-token-0123456789";
const REASONS = [["Needs changes", "ready"], ["Try another way", "ready"], ["Not now", "inbox"], ["Blocked: needs me", "blocked"]];
const ORDER = ["review", "blocked", "running", "ready", "inbox", "done"];

let version = 1;
const now = () => Date.now();
const card = (id, c, t, a, p, n, minutesAgo) => ({ id, c, t, a, p, n, at: now() - minutesAgo * 60_000, u: version++ });
const cards = [
  card("m1", "review", "Migrate the cron jobs to Workboard", "ops", 1, "Moved 6 jobs; old crontab is commented out.", 3),
  card("m2", "running", "Write tests for the billing module", "main", 2, "Working on it", 2),
  card("m3", "running", "Research Bluetooth LE on the Bar", "research", 1, "Working on it", 7),
  card("m4", "ready", "Refactor the settings page", "main", 1, "", 40),
  card("m5", "inbox", "Plan the team offsite", "", 0, "Dates and a venue shortlist", 600),
  card("m6", "done", "Fix the broken RSS feed", "writer", 1, "Escaped the ampersands; validator passes.", 30),
];

function move(c, to, note) {
  c.c = to;
  c.at = now();
  c.u = version++;
  if (note !== undefined) c.n = note;
  if (to === "running") c.n = "Working on it";
}

// The story: the oldest running card finishes into review every 20 seconds.
setInterval(() => {
  const running = cards.filter((c) => c.c === "running").sort((a, b) => a.at - b.at);
  if (running[0] && now() - running[0].at > 20_000) move(running[0], "review", "Finished; see the session for the diff.");
}, 5_000).unref();

function board() {
  const counts = Object.fromEntries(ORDER.map((c) => [c, 0]));
  const out = [];
  for (const col of ORDER) {
    const list = cards.filter((c) => c.c === col).sort((a, b) => (col === "done" || col === "running" ? b.at - a.at : b.p - a.p || a.at - b.at));
    counts[col] = list.length;
    for (const c of list) {
      out.push({ id: c.id, c: c.c, t: c.t, a: c.a, p: c.p, age: Math.round((now() - c.at) / 1000), hb: c.c === "running" ? Math.round(((now() - c.at) / 1000) % 15) : -1, n: c.n, u: c.u });
    }
  }
  return { v: 1, board: "default", pollS: 5, maxStarts: 3, counts, cards: out, reasons: REASONS.map((r) => r[0]) };
}

function act({ id, action, u, reason }) {
  const c = cards.find((x) => x.id === id);
  if (!c) return [404, { ok: false, error: "not_found", message: "Card is gone" }];
  if (u !== undefined && u !== c.u) return [409, { ok: false, error: "stale", message: "Card changed. Look again." }];
  const allowed = { approve: ["review"], queue: ["inbox"], retry: ["blocked"], run: ["ready"], return: ["review", "blocked"] }[action];
  if (!allowed) return [400, { ok: false, error: "bad_request", message: "Unknown action" }];
  if (!allowed.includes(c.c)) return [409, { ok: false, error: "not_allowed", message: `Card is ${c.c} now` }];
  if (action === "approve") move(c, "done", "Approved on the BUSY Bar.");
  if (action === "queue" || action === "retry") move(c, "ready");
  if (action === "run") move(c, "running");
  if (action === "return") {
    const r = REASONS[reason];
    if (!r) return [400, { ok: false, error: "bad_request", message: "Unknown reason" }];
    move(c, r[1], `Sent back on the BUSY Bar: ${r[0]}.`);
  }
  return [200, { ok: true, status: c.c, message: action === "approve" ? "Approved" : "Done" }];
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text), connection: "close" });
  res.end(text);
}

createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  console.log(new Date().toISOString().slice(11, 19), req.method, path);
  if (path === "/clawboard/v1/health") return send(res, 200, { ok: true, app: "clawboard", v: 1 });
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(res, 401, { error: "unauthorized" });
  if (TOKEN === "fail") return send(res, 502, { error: "workboard_unavailable" });
  if (req.method === "GET" && path === "/clawboard/v1/board") return send(res, 200, board());
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    let body = {};
    try {
      body = JSON.parse(raw || "{}");
    } catch {
      return send(res, 400, { error: "bad_request" });
    }
    if (path === "/clawboard/v1/act") return send(res, ...act(body));
    if (path === "/clawboard/v1/dispatch") {
      let started = 0;
      const busy = new Set(cards.filter((c) => c.c === "running").map((c) => c.a));
      for (const c of cards.filter((x) => x.c === "ready")) {
        if (started >= 3 || busy.has(c.a)) continue;
        busy.add(c.a);
        move(c, "running");
        started++;
      }
      return send(res, 200, { ok: true, started, promoted: 0, failed: 0 });
    }
    send(res, 404, { error: "not_found" });
  });
}).listen(PORT, "0.0.0.0", () => console.log(`Reef mock on :${PORT}, token ${TOKEN}`));
