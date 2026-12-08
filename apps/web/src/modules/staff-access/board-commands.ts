/**
 * The board's client-side command rules, pure: which buttons a card shows, how a write's HTTP answer becomes an
 * outcome and a message, and the one-write-at-a-time guard. No React, no fetch, no browser globals.
 *
 * Module:   staff-access
 * Serves:   FR-10 (only valid next steps, mirror of orders/transitions.ts; READY cannot be cancelled from the UI),
 *           AT-09 UI half (a stale version shows the conflict message and refreshes; never a silent retry; no double
 *           submit; no optimistic UI), AT-05, AT-06 (database answers become plain messages) · slice 05 item 3
 * Protects: CONCURRENCY: a button sends at most one write at a time, and a conflict is shown, never retried, so a
 *           second person's change is never overwritten.
 */
import { canTransition, nextStatuses, type OrderStatus } from "../orders";
import type { MessageKey } from "../shared";

/** The buttons of one card. */
export interface CardActions {
  /** The primary step: NEW -> preparing, PREPARING -> ready, READY -> collected; null on closed orders. */
  readonly next: OrderStatus | null;
  /** Cancel as a secondary action behind a confirmation (NEW and PREPARING only). */
  readonly canCancel: boolean;
  /** The step is "Mark collected": open the receipt-check confirmation first (ADR-0006 compensating control). */
  readonly needsReceiptCheck: boolean;
}

/**
 * Blueprint §5.1 through transitions.ts. READY -> cancelled is not in the table today; the explicit check keeps the
 * spec's "READY cards cannot be cancelled by the UI" true even if the table ever allowed it.
 */
export function cardActions(status: OrderStatus): CardActions {
  const next = nextStatuses(status).find((to) => to !== "cancelled") ?? null;
  return { next, canCancel: status !== "ready" && canTransition(status, "cancelled"), needsReceiptCheck: next === "collected" };
}

/** What a write's answer means for the page. */
export type CommandOutcome =
  | "done"
  | "duplicate"
  | "conflict"
  | "invalid-transition"
  | "invalid-ticket"
  | "branch-inactive"
  | "not-allowed"
  | "signed-out"
  | "failed";

const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const isSuccess = (status: number) => status >= 200 && status < 300;

const BY_ERROR_CODE: Readonly<Record<string, CommandOutcome>> = {
  DUPLICATE_OPEN_TICKET: "duplicate",
  CONFLICT: "conflict",
  INVALID_TRANSITION: "invalid-transition",
  INVALID_TICKET: "invalid-ticket",
  BRANCH_INACTIVE: "branch-inactive",
  NOT_ALLOWED: "not-allowed",
};

/** Read the route's answer (board-action-routes.ts). 404 joins "not allowed": one message for both (AT-11). */
export function readCommandAnswer(status: number, body: unknown): CommandOutcome {
  if (isSuccess(status)) return "done";
  if (status === HTTP_UNAUTHORIZED) return "signed-out";
  if (status === HTTP_NOT_FOUND) return "not-allowed";
  const code = typeof body === "object" && body !== null ? (body as { error?: unknown }).error : undefined;
  const outcome = typeof code === "string" ? BY_ERROR_CODE[code] : undefined;
  // A 403 FORBIDDEN (Origin) or anything unexpected is a failure to retry by hand, not a business answer.
  if (outcome === undefined || (status === HTTP_FORBIDDEN && outcome !== "not-allowed")) return "failed";
  return outcome;
}

export interface CommandFeedback {
  /** The plain message to show, or null when the board itself shows the result. */
  readonly message: MessageKey | null;
  /** Ask the server for the latest board now (never an invented state). */
  readonly refreshBoard: boolean;
}

const MESSAGES: Readonly<Record<CommandOutcome, MessageKey | null>> = {
  done: null,
  duplicate: "staff.board.add.duplicate",
  conflict: "staff.board.error.conflict",
  "invalid-transition": "staff.board.error.invalidTransition",
  "invalid-ticket": "staff.board.error.invalidTicket",
  "branch-inactive": "staff.board.error.branchInactive",
  "not-allowed": "staff.board.error.notAllowed",
  "signed-out": "staff.board.signedOut",
  failed: "staff.board.error.failed",
};

/** The message and whether to refresh. Every outcome refreshes except a duplicate warning (nothing changed yet). */
export function feedbackFor(outcome: CommandOutcome): CommandFeedback {
  return { message: MESSAGES[outcome], refreshBoard: outcome !== "duplicate" };
}

/** At most one task at a time; a call while busy is ignored (it does not queue). */
export interface SingleFlight {
  run<T>(task: () => Promise<T>): Promise<T | undefined>;
  isBusy(): boolean;
}

export function createSingleFlight(): SingleFlight {
  let isBusy = false;
  return {
    async run(task) {
      if (isBusy) return undefined;
      isBusy = true;
      try {
        return await task();
      } finally {
        isBusy = false;
      }
    },
    isBusy: () => isBusy,
  };
}

/** A write's raw answer; status 0 stands for "no answer" (network failure). */
export interface CommandResponse {
  readonly status: number;
  readonly body: unknown;
}

/**
 * Send ONE write through `flight`, then refresh the board if the outcome asks for it.
 * @returns the outcome and message, or null if a write from this button was still in flight (nothing was sent)
 */
export async function runBoardCommand(
  flight: SingleFlight,
  send: () => Promise<CommandResponse>,
  refresh: () => void,
): Promise<{ outcome: CommandOutcome; message: MessageKey | null } | null> {
  const response = await flight.run(() => send().catch((): CommandResponse => ({ status: 0, body: null })));
  if (response === undefined) return null;
  const outcome = readCommandAnswer(response.status, response.body);
  const feedback = feedbackFor(outcome);
  if (feedback.refreshBoard) refresh();
  return { outcome, message: feedback.message };
}
