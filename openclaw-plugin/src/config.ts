// Plugin settings with their defaults. The schema the gateway validates is in openclaw.plugin.json; this file reads
// the resolved values defensively, so a missing block still gives a working plugin.
import { barText } from "./snapshot.js";

/** Shortest listener token accepted, configured or generated. */
export const MIN_TOKEN_LENGTH = 16;

/** Where a card goes when it is sent back from the Bar. */
export type ReturnTo = "ready" | "todo" | "backlog" | "blocked";

export interface Reason {
  /** Shown on the Bar's private screen, and written on the card as a comment. */
  label: string;
  to: ReturnTo;
}

export interface ClawboardConfig {
  /** The Workboard board the Bar shows. */
  board: string;
  gateway: {
    /** Gateway WebSocket URL. Empty: the gateway this plugin runs in, found the same way the openclaw CLI finds it. */
    url: string;
    /** Gateway token for that URL. Empty: the gateway's own configured auth. */
    token: string;
  };
  listen: {
    host: string;
    port: number;
    /** Empty: generated once and kept in the plugin's state folder. */
    token: string;
  };
  /** Most workers one dispatch pass from the Bar may start. */
  maxStarts: number;
  /** Ask the gateway for operator.admin on worker starts, so unsandboxed agents can run (full-host access). */
  fullHostWorkers: boolean;
  /** How often the Bar app asks for the board, in seconds. */
  pollSeconds: number;
  /** Done cards stay on the Bar for this many hours. */
  doneHours: number;
  /** The send-back choices on the Bar, in order. */
  reasons: Reason[];
}

export const DEFAULT_REASONS: Reason[] = [
  { label: "Needs changes", to: "ready" },
  { label: "Try another way", to: "ready" },
  { label: "Not now", to: "backlog" },
  { label: "Blocked: needs me", to: "blocked" },
];

export const DEFAULTS: ClawboardConfig = {
  board: "default",
  gateway: { url: "", token: "" },
  // Every interface, so the Bar finds it without setup; the README recommends the LAN address instead.
  listen: { host: "0.0.0.0", port: 18791, token: "" },
  maxStarts: 3,
  fullHostWorkers: false,
  pollSeconds: 10,
  doneHours: 24,
  reasons: DEFAULT_REASONS,
};

const RETURN_TO: readonly ReturnTo[] = ["ready", "todo", "backlog", "blocked"];

function obj(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown, fallback: string): string {
  return typeof value === "string" ? value.trim() : fallback;
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, Math.round(value))) : fallback;
}

function reasons(value: unknown): Reason[] {
  if (!Array.isArray(value)) return DEFAULT_REASONS;
  const out: Reason[] = [];
  for (const raw of value) {
    const r = obj(raw);
    // The label is drawn on the Bar, whose fonts are ASCII only.
    const label = barText(str(r.label, ""), 24);
    const to = RETURN_TO.includes(r.to as ReturnTo) ? (r.to as ReturnTo) : null;
    if (label && to) out.push({ label, to });
    if (out.length === 6) break;
  }
  return out.length > 0 ? out : DEFAULT_REASONS;
}

export function readConfig(raw: unknown): ClawboardConfig {
  const o = obj(raw);
  const gateway = obj(o.gateway);
  const listen = obj(o.listen);
  return {
    board: str(o.board, DEFAULTS.board) || DEFAULTS.board,
    gateway: { url: str(gateway.url, ""), token: str(gateway.token, "") },
    listen: {
      host: str(listen.host, DEFAULTS.listen.host) || DEFAULTS.listen.host,
      port: num(listen.port, DEFAULTS.listen.port, 0, 65535),
      token: str(listen.token, DEFAULTS.listen.token),
    },
    maxStarts: num(o.maxStarts, DEFAULTS.maxStarts, 1, 10),
    fullHostWorkers: o.fullHostWorkers === true,
    pollSeconds: num(o.pollSeconds, DEFAULTS.pollSeconds, 3, 300),
    doneHours: num(o.doneHours, DEFAULTS.doneHours, 1, 168),
    reasons: reasons(o.reasons),
  };
}
