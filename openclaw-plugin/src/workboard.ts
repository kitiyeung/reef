// How Reef reaches OpenClaw's Workboard.
//
// Workboard is a bundled OpenClaw plugin. Its cards live in its own SQLite store and it exposes them as Gateway RPC
// methods (`workboard.cards.list`, `.move`, `.comment`, `.start`, `.dispatch`; operator.read / operator.write scope),
// the same methods the Control UI and `openclaw workboard dispatch` use. A user-installed plugin can't use the
// in-process `api.runtime.gateway.request` (bundled/official plugins only), so this adapter calls the Gateway as a
// client through the SDK's `callGatewayFromCli` (openclaw/plugin-sdk/gateway-runtime), which resolves the gateway and
// its auth exactly like the openclaw CLI does. Verified against OpenClaw 2026.11.4; see the README.
//
import { callGatewayFromCli } from "openclaw/plugin-sdk/gateway-runtime";

// Everything else in the plugin talks to the `Workboard` interface below, so another implementation (a test double,
// or a future in-process API) slots in without touching the rest.

/** The Workboard statuses (docs/plugins/workboard.md, "Card fields"). */
export type Status = "triage" | "backlog" | "todo" | "scheduled" | "ready" | "running" | "review" | "blocked" | "done";

/** The parts of a Workboard card that Reef reads. Unknown fields are ignored. */
export interface Card {
  id: string;
  title: string;
  notes?: string;
  status: Status;
  priority?: "low" | "normal" | "high" | "urgent";
  agentId?: string;
  createdAt?: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
  metadata?: {
    archivedAt?: number;
    claim?: { lastHeartbeatAt?: number };
    comments?: Array<{ body: string; createdAt: number }>;
    notifications?: Array<{ message: string; createdAt: number }>;
    diagnostics?: Array<{ title: string; detail?: string; lastSeenAt?: number }>;
    stale?: { reason: string };
  };
}

export interface ListResult {
  cards: Card[];
  /** Opaque store revision; pass it back to skip unchanged reads. */
  revision?: unknown;
  unchanged?: boolean;
}

export interface DispatchResult {
  started: number;
  promoted: number;
  failed: number;
  /** Set when a start was refused for a reason the Bar can explain (today: the agent is not sandboxed). */
  code?: GatewayFailure;
  message?: string;
}

export interface Workboard {
  list(boardId: string, sinceRevision?: unknown): Promise<ListResult>;
  move(id: string, status: Status, expectedUpdatedAt?: number): Promise<Card>;
  comment(id: string, body: string): Promise<void>;
  /** Starts a worker for one ready card now (the Control UI's Start). */
  start(id: string): Promise<void>;
  /** One dispatch pass: promote, clean up, then start up to `maxStarts` ready cards. */
  dispatch(boardId: string, maxStarts: number): Promise<DispatchResult>;
}

/** Calls one Gateway method and resolves to its payload. `admin` also asks for operator.admin (worker starts only). */
export type Rpc = (method: string, params: Record<string, unknown>, opts?: { admin?: boolean }) => Promise<Record<string, unknown>>;

function count(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

/**
 * `fullHost` asks for operator.admin on worker starts (Run now, dispatch), exactly as `openclaw workboard dispatch
 * --admin` does. Without it Workboard gives this client restricted workspace authority and starts workers only for
 * agents in a Docker sandbox. Off by default: the owner opts in (README, "Run now and dispatch").
 */
export function gatewayWorkboard(rpc: Rpc, opts: { fullHost?: boolean } = {}): Workboard {
  const startOpts = opts.fullHost ? { admin: true } : undefined;
  return {
    async list(boardId, sinceRevision) {
      const params: Record<string, unknown> = { boardId };
      if (sinceRevision !== undefined) params.sinceRevision = sinceRevision;
      const result = await rpc("workboard.cards.list", params);
      if (result.unchanged === true) return { cards: [], revision: result.revision, unchanged: true };
      return { cards: Array.isArray(result.cards) ? (result.cards as Card[]) : [], revision: result.revision };
    },
    async move(id, status, expectedUpdatedAt) {
      const params: Record<string, unknown> = { id, status };
      if (expectedUpdatedAt !== undefined) params.expectedUpdatedAt = expectedUpdatedAt;
      const result = await rpc("workboard.cards.move", params);
      return (result.card ?? result) as Card;
    },
    async comment(id, body) {
      await rpc("workboard.cards.comment", { id, body });
    },
    async start(id) {
      await rpc("workboard.cards.start", { id }, startOpts);
    },
    async dispatch(boardId, maxStarts) {
      const result = await rpc("workboard.cards.dispatchWithOptions", { boardId, maxStarts }, startOpts);
      const failures: unknown[] = Array.isArray(result.startFailures) ? result.startFailures : [];
      const out: DispatchResult = { started: count(result.started), promoted: count(result.promoted), failed: failures.length };
      // A pass that failed is a list of {cardId, error}, not a throw; explain the one refusal the owner can fix.
      if (failures.some((f) => classifyFailure((f as { error?: unknown } | null)?.error ?? "") === "needs_sandbox")) {
        out.code = "needs_sandbox";
        out.message = FAILURE_TEXT.needs_sandbox;
      }
      return out;
    },
  };
}

/** The scopes `openclaw workboard dispatch --admin` asks for. */
const ADMIN_SCOPES: NonNullable<Parameters<typeof callGatewayFromCli>[3]>["scopes"] = ["operator.admin", "operator.write", "operator.read"];

/** The real RPC: the SDK's one-shot Gateway call. */
export function sdkRpc(url: string, token: string, timeoutMs = 15_000): Rpc {
  return async (method, params, extra) => {
    const opts: { url?: string; token?: string; timeout: string; json: boolean } = { timeout: String(timeoutMs), json: true };
    if (url) opts.url = url;
    if (token) opts.token = token;
    return callGatewayFromCli(method, opts, params, extra?.admin ? { scopes: ADMIN_SCOPES } : undefined);
  };
}

/**
 * Why a Gateway call failed, as a stable code the Bar app can map to its own words. The raw error text stays in the
 * gateway log: it can hold URLs and hints that don't belong on a screen the room can see.
 */
export type GatewayFailure = "workboard_unavailable" | "gateway_unauthorized" | "gateway_timeout" | "gateway_unreachable" | "needs_sandbox" | "gateway_error";

/** A short fixed phrase for each failure, safe for any screen (40 characters at most). */
export const FAILURE_TEXT: Record<GatewayFailure, string> = {
  workboard_unavailable: "Workboard is off",
  gateway_unauthorized: "Gateway refused the plugin's token",
  gateway_timeout: "Gateway did not answer",
  gateway_unreachable: "Can't reach the gateway",
  needs_sandbox: "Agent not sandboxed: see Reef setup",
  gateway_error: "Workboard refused",
};

export function classifyFailure(err: unknown): GatewayFailure {
  const e = err instanceof Error ? (err as Error & { gatewayCode?: unknown; kind?: unknown }) : undefined;
  const message = (e ? e.message : String(err)).toLowerCase();
  // Auth first: a refused token arrives as "gateway closed (1008): unauthorized: ...".
  if (e?.gatewayCode === "FORBIDDEN" || /unauthorized|forbidden|missing scope|credentials required|not paired|pairing required/.test(message)) {
    return "gateway_unauthorized";
  }
  if (e?.gatewayCode === "UNAVAILABLE" || /unknown method|method not found|does not support required method/.test(message)) return "workboard_unavailable";
  if (e?.kind === "timeout" || /timeout|timed out/.test(message)) return "gateway_timeout";
  if (e?.kind === "closed" || /gateway closed|econnrefused|enotfound|ehostunreach|econnreset|socket hang up/.test(message)) return "gateway_unreachable";
  // Workboard refuses to start an unsandboxed worker for a caller without operator.admin (OpenClaw 2026.11.4:
  // assertRestrictedWorkboardTarget, dispatchAndStartWorkboardCards).
  if (/not sandboxed|restricted (workboard card|dispatch)|writable workspace-only access|rerun with --admin/.test(message)) return "needs_sandbox";
  return "gateway_error";
}
