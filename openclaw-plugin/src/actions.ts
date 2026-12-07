// What a press on the Bar does to a card. Every action checks the card's current state first, so a press made on
// a screen that is a few seconds old never moves a card that changed meanwhile.
import type { ClawboardConfig } from "./config.js";
import { enteredAt, SIGNATURE } from "./snapshot.js";
import { classifyFailure, FAILURE_TEXT, type Card, type GatewayFailure, type Status, type Workboard } from "./workboard.js";

export type Action = "approve" | "queue" | "retry" | "run" | "return";
export const ACTIONS: readonly Action[] = ["approve", "queue", "retry", "run", "return"];

/** `message` is always a fixed phrase (never the gateway's own text), so the Bar can show it on any screen. */
export type Outcome =
  | { ok: true; status: Status; message: string }
  | { ok: false; error: "not_found" | "stale" | "not_allowed" | "bad_request"; message: string }
  | { ok: false; error: "failed"; code: GatewayFailure; message: string };

const INBOX: readonly Status[] = ["triage", "backlog", "todo", "scheduled"];

/** Which statuses each action accepts. */
const FROM: Record<Action, readonly Status[]> = {
  approve: ["review"],
  queue: INBOX,
  retry: ["blocked"],
  run: ["ready"],
  return: ["review", "blocked"],
};

export interface ActionRequest {
  id: string;
  action: Action;
  /** The card version the Bar saw. */
  u?: number;
  /** Index into config.reasons, for "return". */
  reason?: number;
}

/** Leaves a note on the card. A note that fails doesn't undo a move that worked, so it is only logged. */
async function sign(board: Workboard, id: string, body: string, warn: (msg: string) => void): Promise<void> {
  try {
    await board.comment(id, body);
  } catch (err) {
    warn(`moved ${id} but could not comment: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function perform(board: Workboard, config: ClawboardConfig, req: ActionRequest, warn: (msg: string) => void = () => {}): Promise<Outcome> {
  if (!ACTIONS.includes(req.action)) return { ok: false, error: "bad_request", message: "Unknown action" };
  const reason = req.action === "return" ? config.reasons[req.reason ?? -1] : undefined;
  if (req.action === "return" && !reason) return { ok: false, error: "bad_request", message: "Unknown reason" };

  const { cards } = await board.list(config.board);
  const card: Card | undefined = cards.find((c) => c.id === req.id);
  if (!card) return { ok: false, error: "not_found", message: "Card is gone" };
  if (req.u !== undefined && enteredAt(card) !== req.u) return { ok: false, error: "stale", message: "Card changed. Look again." };
  if (!FROM[req.action].includes(card.status)) return { ok: false, error: "not_allowed", message: `Card is ${card.status} now` };

  try {
    switch (req.action) {
      case "approve":
        await board.move(card.id, "done", card.updatedAt);
        await sign(board, card.id, `Approved ${SIGNATURE}.`, warn);
        return { ok: true, status: "done", message: "Approved" };
      case "queue":
        await board.move(card.id, "ready", card.updatedAt);
        return { ok: true, status: "ready", message: "Queued for the next dispatch" };
      case "retry":
        await board.move(card.id, "ready", card.updatedAt);
        await sign(board, card.id, `Retry requested ${SIGNATURE}.`, warn);
        return { ok: true, status: "ready", message: "Back in Ready" };
      case "run":
        await board.start(card.id);
        return { ok: true, status: "running", message: "Worker starting" };
      case "return": {
        const r = reason!;
        // Move first (unless it stays put), so the version check guards the move; then leave the reason.
        if (r.to !== card.status) await board.move(card.id, r.to, card.updatedAt);
        await sign(board, card.id, `Sent back ${SIGNATURE}: ${r.label}.`, warn);
        return { ok: true, status: r.to, message: `Sent back: ${r.label}` };
      }
    }
  } catch (err) {
    const code = classifyFailure(err);
    const hint = code === "needs_sandbox" ? " Sandbox the agent, or set fullHostWorkers (README)." : "";
    warn(`${req.action} ${card.id} refused: ${err instanceof Error ? err.message : String(err)}${hint}`);
    return { ok: false, error: "failed", code, message: FAILURE_TEXT[code] };
  }
}
