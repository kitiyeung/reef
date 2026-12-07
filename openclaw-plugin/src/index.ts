// Reef for OpenClaw: your Workboard on the BUSY Bar. The Bar app polls this plugin's listener for a compact
// board and sends back approvals, send-backs and dispatch passes; the plugin turns them into Workboard Gateway calls.
// See ../README.md.
import { Type } from "typebox";
import { join } from "node:path";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { perform } from "./actions.js";
import { barAddresses, isLoopback, listensEverywhere, urlFor } from "./address.js";
import { MIN_TOKEN_LENGTH, readConfig } from "./config.js";
import { createListener } from "./listener.js";
import { snapshot, type BarBoard } from "./snapshot.js";
import { classifyFailure, FAILURE_TEXT, gatewayWorkboard, sdkRpc, type Card, type GatewayFailure, type Workboard } from "./workboard.js";

/** A board read this recent is served again instead of asking the gateway. */
const CACHE_MS = 2000;

/** What the owner can do about each Workboard failure. */
const FAILURE_HINT: Record<GatewayFailure, string> = {
  workboard_unavailable: "Enable it with `openclaw plugins enable workboard`.",
  gateway_unauthorized: "Check clawboard's gateway.token (empty: the gateway's own auth).",
  gateway_timeout: "Is the gateway running and not overloaded? Check clawboard's gateway.url.",
  gateway_unreachable: "Is the gateway running? Check clawboard's gateway.url.",
  needs_sandbox: "Run the agent in a Docker sandbox, or set clawboard's fullHostWorkers (README, Run now and dispatch).",
  gateway_error: "The gateway log has the details.",
};

export interface ListenerToken {
  token: string;
  /** The file it is kept in; absent for a token set in the plugin config. */
  file?: string;
}

/** The configured token (refused when short), else the one kept in `dir`, made on first start. */
export async function loadToken(dir: string, configured: string): Promise<ListenerToken> {
  if (configured) {
    if (configured.length < MIN_TOKEN_LENGTH) {
      throw new Error(`listen.token is shorter than ${MIN_TOKEN_LENGTH} characters; set a longer one, or leave it empty to have one made`);
    }
    return { token: configured };
  }
  const file = join(dir, "listener-token");
  try {
    const saved = (await readFile(file, "utf8")).trim();
    if (saved.length >= MIN_TOKEN_LENGTH) return { token: saved, file };
  } catch {
    // first start
  }
  const token = randomBytes(18).toString("base64url");
  await mkdir(dir, { recursive: true });
  await writeFile(file, `${token}\n`, { encoding: "utf8", mode: 0o600 });
  return { token, file };
}

function text(content: string) {
  return { content: [{ type: "text" as const, text: content }], details: {} };
}

/** Reads the board through a small cache that also uses Workboard's own "unchanged since" revision. */
export function boardReader(workboard: Workboard, boardId: string, now: () => number = Date.now) {
  let cards: Card[] = [];
  let revision: unknown;
  let readAt = -Infinity;
  return {
    async cards(): Promise<Card[]> {
      if (now() - readAt < CACHE_MS) return cards;
      const result = await workboard.list(boardId, revision);
      if (!result.unchanged) cards = result.cards;
      revision = result.revision;
      readAt = now();
      return cards;
    },
    invalidate(): void {
      readAt = -Infinity;
      revision = undefined;
    },
  };
}

/**
 * What the owner pastes into the Bar app. The token itself stays out of the chat (it would sit in the transcript and
 * in whatever channel the agent answers on): only where to find it, and its first characters to check a paste.
 */
export function barSettings(host: string, port: number, listener: ListenerToken, interfaces?: Parameters<typeof barAddresses>[2]): string[] {
  const urls = barAddresses(host, port, interfaces);
  const hint = `starts with ${listener.token.slice(0, 4)}`;
  const lines = [
    "Reef Bar app settings (the Bar's web page, Apps, Reef):",
    urls.length > 0 ? `- Address: ${urls.join(" or ")} (one the Bar can reach)` : "- Address: this machine has no network address; set clawboard's listen.host.",
    listener.file ? `- Token: in ${listener.file} (${hint}); print it with: cat "${listener.file}"` : `- Token: the listen.token in clawboard's config (${hint}).`,
  ];
  if (listensEverywhere(host)) {
    lines.push("The listener is open on every interface of this machine. Set clawboard's listen.host to the address the Bar uses, so other networks can't reach it.");
  } else if (isLoopback(host)) {
    lines.push("listen.host is a loopback address, which the Bar can't reach: set it to this machine's LAN address.");
  }
  lines.push("Plain HTTP: the token and card titles cross the network in clear, so keep the Bar and this machine on a network you trust.");
  return lines;
}

type Api = Parameters<Parameters<typeof definePluginEntry>[0]["register"]>[0];

/** Registers the tool and the listener service; `workboard` defaults to the Gateway adapter (tests pass a fake). */
export function registerClawboard(api: Api, workboard?: Workboard): void {
  const config = readConfig(api.pluginConfig);
  const log = (msg: string) => api.logger.info?.(`clawboard: ${msg}`);
  const warn = (msg: string) => api.logger.warn?.(`clawboard: ${msg}`);
  const wb = workboard ?? gatewayWorkboard(sdkRpc(config.gateway.url, config.gateway.token), { fullHost: config.fullHostWorkers });
  const reader = boardReader(wb, config.board);

  let listener: ListenerToken | null = null;
  let listenerPort = 0;
  let listenerProblem = "";
  let lastError = "";

  async function board(): Promise<BarBoard> {
    try {
      const cards = await reader.cards();
      if (lastError) log("Workboard reachable again");
      lastError = "";
      return snapshot(cards, { board: config.board, pollS: config.pollSeconds, maxStarts: config.maxStarts, doneHours: config.doneHours, reasons: config.reasons });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message !== lastError) warn(`can't read Workboard (${classifyFailure(err)}): ${message}`);
      lastError = message;
      throw err;
    }
  }

  api.registerTool(
    (ctx) => [
      {
        name: "clawboard_status",
        label: "Reef status",
        description:
          "The Workboard as the BUSY Bar shows it (counts per column), and for the owner the listener address to paste into the Reef Bar app's settings and where its token is kept.",
        parameters: Type.Object({}),
        async execute() {
          const lines: string[] = [];
          try {
            const b = await board();
            const c = b.counts;
            lines.push(
              `Board "${b.board}": ${c.review} in review, ${c.blocked} blocked, ${c.running} running, ${c.ready} ready, ${c.inbox} in the inbox, ${c.done} done in the last ${config.doneHours} h.`,
            );
          } catch (err) {
            const code = classifyFailure(err);
            lines.push(`Workboard is not reachable (${code}): ${FAILURE_TEXT[code]}. ${FAILURE_HINT[code]}`);
          }
          if (ctx.senderIsOwner === true) {
            if (listenerProblem) lines.push(`The listener for the Bar is not running: ${listenerProblem}`);
            else if (listener) lines.push(...barSettings(config.listen.host, listenerPort, listener));
          }
          return text(lines.join("\n"));
        },
      },
    ],
    { names: ["clawboard_status"] },
  );

  let server: Server | null = null;
  api.registerService({
    id: "clawboard",
    async start(ctx) {
      try {
        listener = await loadToken(join(ctx.stateDir, "clawboard"), config.listen.token);
      } catch (err) {
        listenerProblem = err instanceof Error ? err.message : String(err);
        warn(`listener not started: ${listenerProblem}`);
        throw err;
      }
      const s = createListener(
        listener.token,
        {
          board,
          async act(req) {
            const outcome = await perform(wb, config, req, warn);
            reader.invalidate();
            log(`${req.action} ${req.id}: ${outcome.ok ? "ok" : outcome.error}`);
            return outcome;
          },
          async dispatch() {
            const result = await wb.dispatch(config.board, config.maxStarts);
            reader.invalidate();
            log(`dispatch from the Bar: ${result.started} started, ${result.promoted} promoted, ${result.failed} failed`);
            if (result.code) warn(`dispatch: ${result.message}. ${FAILURE_HINT[result.code]}`);
            return result;
          },
        },
        warn,
      );
      server = s;
      await new Promise<void>((resolve, reject) => {
        s.once("error", reject);
        s.listen(config.listen.port, config.listen.host, () => {
          s.off("error", reject);
          resolve();
        });
      });
      s.on("error", (err) => warn(`listener error: ${err.message}`));
      const bound = s.address();
      listenerPort = bound && typeof bound === "object" ? bound.port : config.listen.port;
      log(`listener for the Bar app on ${urlFor(config.listen.host, listenerPort)} (ask an agent for clawboard_status for the Bar's settings)`);
    },
    async stop() {
      await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
      server = null;
    },
  });
}

export default definePluginEntry({
  id: "clawboard",
  name: "Reef",
  description: "Your OpenClaw Workboard on the BUSY Bar: watch workers, approve cards with Start, dispatch with a long press.",
  register: (api) => registerClawboard(api),
});
