// The plugin's own small HTTP listener for the Bar app, so the gateway itself can stay on loopback.
// Routes (all JSON, Bearer token except health): GET /clawboard/v1/health, GET /clawboard/v1/board,
// POST /clawboard/v1/act {id, action, u?, reason?}, POST /clawboard/v1/dispatch {}.
// Plain HTTP: the token and the board cross the network in clear, so keep it on a network you trust (README).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { ACTIONS, type Action, type ActionRequest, type Outcome } from "./actions.js";
import { classifyFailure, FAILURE_TEXT } from "./workboard.js";

export interface ListenerHandlers {
  board(): Promise<unknown>;
  act(req: ActionRequest): Promise<Outcome>;
  dispatch(): Promise<{ started: number; promoted: number; failed: number; code?: string; message?: string }>;
}

const MAX_BODY = 1024;
const PREFIX = "/clawboard/v1/";

const STATUS: Record<string, number> = { not_found: 404, stale: 409, not_allowed: 409, bad_request: 400, failed: 502 };

/** Wrong tokens one address may send per minute; past that it gets 429 until the minute is over. */
export const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 60_000;
/** Addresses tracked at once; past this the table starts over rather than grow. */
const MAX_TRACKED = 1000;
/** A dispatch pass starts workers that spend model time: one every few seconds at most. */
export const DISPATCH_GAP_MS = 5_000;

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
    // The Bar reads to the end of the body; no keep-alive.
    connection: "close",
  });
  res.end(text);
}

function authorized(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization ?? "";
  const given = Buffer.from(header.startsWith("Bearer ") ? header.slice(7).trim() : "");
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    // Past the limit the rest is drained and dropped (not kept), so the answer is a clean 400, not a reset.
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > MAX_BODY) return resolve(null);
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as unknown;
        resolve(parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null);
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}

/** Validates an action body; null when it is malformed. */
export function readAction(body: Record<string, unknown> | null): ActionRequest | null {
  if (!body) return null;
  const id = typeof body.id === "string" ? body.id.trim() : "";
  const action = body.action as Action;
  if (!id || id.length > 128 || !ACTIONS.includes(action)) return null;
  const req: ActionRequest = { id, action };
  if (body.u !== undefined) {
    if (typeof body.u !== "number" || !Number.isFinite(body.u)) return null;
    req.u = body.u;
  }
  if (body.reason !== undefined) {
    if (typeof body.reason !== "number" || !Number.isInteger(body.reason)) return null;
    req.reason = body.reason;
  }
  return req;
}

export function createListener(token: string, handlers: ListenerHandlers, log: (msg: string) => void, now: () => number = Date.now): Server {
  const failures = new Map<string, { count: number; until: number }>();
  let lastDispatch = -Infinity;

  function failuresFrom(ip: string) {
    const entry = failures.get(ip);
    if (entry && now() >= entry.until) failures.delete(ip);
    return failures.get(ip);
  }

  function refuse(ip: string): void {
    const entry = failuresFrom(ip);
    if (entry) {
      if (++entry.count === MAX_FAILURES) log(`too many wrong tokens from ${ip}; refusing it for a minute`);
      return;
    }
    if (failures.size >= MAX_TRACKED) failures.clear();
    failures.set(ip, { count: 1, until: now() + FAILURE_WINDOW_MS });
  }

  return createServer((req, res) => {
    void (async () => {
      const path = (req.url ?? "/").split("?")[0] ?? "/";
      if (req.method === "GET" && path === `${PREFIX}health`) return send(res, 200, { ok: true, app: "clawboard", v: 1 });
      if (!path.startsWith(PREFIX)) return send(res, 404, { error: "not_found" });
      const ip = req.socket.remoteAddress ?? "";
      if ((failuresFrom(ip)?.count ?? 0) >= MAX_FAILURES) return send(res, 429, { error: "rate_limited", message: "Too many wrong tokens" });
      if (!authorized(req, token)) {
        refuse(ip);
        return send(res, 401, { error: "unauthorized" });
      }

      if (req.method === "GET" && path === `${PREFIX}board`) return send(res, 200, await handlers.board());
      if (req.method !== "POST") return send(res, 404, { error: "not_found" });

      const body = await readBody(req);
      if (path === `${PREFIX}act`) {
        const action = readAction(body);
        if (!action) return send(res, 400, { error: "bad_request" });
        const outcome = await handlers.act(action);
        return outcome.ok ? send(res, 200, outcome) : send(res, STATUS[outcome.error] ?? 500, outcome);
      }
      if (path === `${PREFIX}dispatch`) {
        if (!body) return send(res, 400, { error: "bad_request" });
        if (now() - lastDispatch < DISPATCH_GAP_MS) return send(res, 429, { error: "rate_limited", message: "Wait a moment" });
        lastDispatch = now();
        return send(res, 200, { ok: true, ...(await handlers.dispatch()) });
      }
      return send(res, 404, { error: "not_found" });
    })().catch((err: unknown) => {
      log(`listener error: ${err instanceof Error ? err.message : String(err)}`);
      // A stable code and a fixed phrase for the Bar; the gateway's own text stays in this log.
      const code = classifyFailure(err);
      const status = code === "gateway_timeout" || code === "gateway_unreachable" ? 504 : 502;
      if (!res.headersSent) send(res, status, { error: code, message: FAILURE_TEXT[code] });
    });
  });
}
