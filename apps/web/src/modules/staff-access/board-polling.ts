/**
 * Board polling as a PURE state machine: no timers, no fetch, no browser globals.
 *
 * Module:   staff-access
 * Serves:   FR-11 (live board), AT-09 (never an invented state) · ADR-0007 (polling as the server says; pause while
 *           hidden; poll at once on visibilitychange, online and focus; capped backoff with jitter; no Realtime)
 *           · slice 05 item 3 "Live updates"
 * Protects: the board uses the server's pollAfterMs, never hammers the server after errors, never sends two
 *           requests at once, and stops for good when the session ends (401) or the board is gone (404).
 *
 * COPY of claims/polling.ts (slice 03), as slice 05 allows when reuse "needs more than an export": the claims
 * module's public index also carries its server wiring, which would put a crypto polyfill in the staff page's
 * bundle. Differences: no "order ended" stop (a board never ends), two stop reasons instead of one, and a "refresh"
 * event (slice 05b): after a write the board polls at once, and if a poll is already in flight, once more as soon as it
 * answers, because that answer may have been read before the write committed.
 */

/** Longest wait between polls after repeated errors (ADR-0007: "capped, say 60 s"). */
export const BOARD_MAX_BACKOFF_MS = 60_000;
/** Jitter keeps several tablets from retrying in lock-step: the wait is between this share and all of the backoff. */
const MIN_JITTER_SHARE = 0.5;
const BACKOFF_FACTOR = 2;

/** What the last poll returned. */
export type BoardPollResult =
  | { readonly kind: "ok"; readonly pollAfterMs: number } // HTTP 200
  | { readonly kind: "not-modified" } //                    HTTP 304
  | { readonly kind: "signed-out" } //                      HTTP 401: the staff session is gone
  | { readonly kind: "no-access" } //                       HTTP 404: the branch is no longer available to this person
  | { readonly kind: "error" }; //                          network error or 5xx

export type BoardPollEvent =
  | { readonly type: "start" }
  | { readonly type: "timer" }
  | { readonly type: "focus" }
  | { readonly type: "refresh" } // a write just finished (slice 05b)
  | { readonly type: "online" }
  | { readonly type: "offline" }
  | { readonly type: "visibility"; readonly visible: boolean }
  | { readonly type: "result"; readonly result: BoardPollResult };

export type BoardStopReason = "signed-out" | "no-access";

/** What the page should do next. `wait` replaces any earlier timer; `pause` and `stop` cancel it. */
export type BoardPollAction =
  | { readonly kind: "poll-now" }
  | { readonly kind: "wait"; readonly ms: number }
  | { readonly kind: "pause" }
  | { readonly kind: "stop"; readonly reason: BoardStopReason }
  | { readonly kind: "none" };

export interface BoardPollState {
  readonly visible: boolean;
  readonly online: boolean;
  readonly pollAfterMs: number;
  /** Errors in a row since the last good answer. */
  readonly errorCount: number;
  readonly inFlight: boolean;
  /** A refresh arrived during a poll: poll again as soon as that poll answers (CONCURRENCY). */
  readonly refreshQueued: boolean;
  readonly stopped: BoardStopReason | null;
  /** True while errors continue: the page shows a calm "Reconnecting…" line and keeps the last REAL board. */
  readonly isReconnecting: boolean;
}

type Step = { state: BoardPollState; action: BoardPollAction };

/** The state before the first event; `pollAfterMs` comes from the server's first answer (rendered with the page). */
export function initialBoardPollState(start: { visible: boolean; online: boolean; pollAfterMs: number }): BoardPollState {
  return { ...start, errorCount: 0, inFlight: false, refreshQueued: false, stopped: null, isReconnecting: false };
}

const NONE: BoardPollAction = { kind: "none" };
const PAUSE: BoardPollAction = { kind: "pause" };
const canPoll = (state: BoardPollState) => state.visible && state.online;

function pollIfAllowed(state: BoardPollState): Step {
  if (!canPoll(state)) return { state, action: PAUSE };
  if (state.inFlight) return { state, action: NONE };
  return { state: { ...state, inFlight: true }, action: { kind: "poll-now" } };
}

function waitAfterAnswer(state: BoardPollState, random: () => number): BoardPollAction {
  if (!canPoll(state)) return PAUSE;
  if (state.refreshQueued) return { kind: "poll-now" };
  if (state.errorCount === 0) return { kind: "wait", ms: state.pollAfterMs };
  const backoff = Math.min(BOARD_MAX_BACKOFF_MS, state.pollAfterMs * BACKOFF_FACTOR ** state.errorCount);
  return { kind: "wait", ms: Math.round(backoff * (MIN_JITTER_SHARE + (1 - MIN_JITTER_SHARE) * random())) };
}

/** A queued refresh turns the next wait into an immediate poll, which is then in flight. */
function settle(state: BoardPollState, action: BoardPollAction): Step {
  if (action.kind !== "poll-now") return { state, action };
  return { state: { ...state, inFlight: true, refreshQueued: false }, action };
}

function applyResult(state: BoardPollState, result: BoardPollResult, random: () => number): Step {
  const settled = { ...state, inFlight: false };
  switch (result.kind) {
    case "signed-out":
    case "no-access":
      return { state: { ...settled, stopped: result.kind }, action: { kind: "stop", reason: result.kind } };
    case "ok":
    case "not-modified": {
      const pollAfterMs = result.kind === "ok" ? result.pollAfterMs : settled.pollAfterMs;
      const next = { ...settled, pollAfterMs, errorCount: 0, isReconnecting: false };
      return settle(next, waitAfterAnswer(next, random));
    }
    case "error": {
      const next = { ...settled, errorCount: settled.errorCount + 1, isReconnecting: true };
      return settle(next, waitAfterAnswer(next, random));
    }
  }
}

/** The next state and action for an event. `random` returns [0, 1) and is injectable for tests. Once stopped, events are ignored. */
export function nextBoardPollStep(state: BoardPollState, event: BoardPollEvent, random: () => number = Math.random): Step {
  if (state.stopped !== null) return { state, action: NONE };
  switch (event.type) {
    case "result":
      return applyResult(state, event.result, random);
    case "start":
    case "timer":
    case "focus":
      return pollIfAllowed(state);
    case "refresh":
      return state.inFlight ? { state: { ...state, refreshQueued: true }, action: NONE } : pollIfAllowed(state);
    case "visibility":
      return pollIfAllowed({ ...state, visible: event.visible });
    case "online":
      return pollIfAllowed({ ...state, online: true });
    case "offline":
      return { state: { ...state, online: false }, action: PAUSE };
  }
}
