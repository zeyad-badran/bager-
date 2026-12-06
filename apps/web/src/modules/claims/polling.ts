/**
 * Status-page polling as a PURE state machine: no timers, no fetch, no browser globals.
 *
 * Module:   claims
 * Serves:   FR-13, AT-08 (open-page half) · ADR-0007 §1 (poll about every 5 s as the server says; pause
 *           while hidden; poll at once on visibilitychange, online and focus; recover after sleep) · slice 03 item 2
 * Protects: the page never invents a poll interval (it uses the server's pollAfterMs), never hammers the
 *           server after errors (capped exponential backoff with jitter), and stops for good once the order
 *           has ended or the session is gone.
 *
 * The page (components/OrderStatus.tsx) feeds events in and carries out the returned action. ETag and
 * If-None-Match are handled there; a 304 arrives here as `not-modified`.
 */

/** Longest wait between polls after repeated errors (ADR-0007: "capped, say 60 s"). */
export const MAX_BACKOFF_MS = 60_000;
/** Jitter keeps many phones from retrying in lock-step: the wait is between this share and all of the backoff. */
const MIN_JITTER_SHARE = 0.5;
const BACKOFF_FACTOR = 2;

/** What the last poll returned. */
export type PollResult =
  | { readonly kind: "ok"; readonly pollAfterMs: number; readonly ended: boolean } // HTTP 200
  | { readonly kind: "not-modified" } //                                              HTTP 304
  | { readonly kind: "unauthorized" } //                                              HTTP 401: session gone
  | { readonly kind: "error" }; //                                                    network error or 5xx

/** Something that happened on the page. */
export type PollEvent =
  | { readonly type: "start" }
  | { readonly type: "timer" }
  | { readonly type: "focus" }
  | { readonly type: "online" }
  | { readonly type: "offline" }
  | { readonly type: "visibility"; readonly visible: boolean }
  | { readonly type: "result"; readonly result: PollResult };

/** What the page should do next. `wait` replaces any earlier timer; `pause` and `stop` cancel it. */
export type PollAction =
  | { readonly kind: "poll-now" }
  | { readonly kind: "wait"; readonly ms: number }
  | { readonly kind: "pause" }
  | { readonly kind: "stop"; readonly reason: "ended" | "unauthorized" }
  | { readonly kind: "none" };

export interface PollState {
  readonly visible: boolean;
  readonly online: boolean;
  /** Last interval the server asked for. */
  readonly pollAfterMs: number;
  /** Errors in a row since the last good answer. */
  readonly errorCount: number;
  readonly inFlight: boolean;
  readonly stopped: "ended" | "unauthorized" | null;
  /** True while errors continue: the page shows a calm "reconnecting" line, never a false status. */
  readonly isReconnecting: boolean;
}

/** The state before the first event. `pollAfterMs` comes from the server's first answer (rendered with the page). */
export function initialPollState(start: { visible: boolean; online: boolean; pollAfterMs: number }): PollState {
  return { ...start, errorCount: 0, inFlight: false, stopped: null, isReconnecting: false };
}

const NONE: PollAction = { kind: "none" };
const PAUSE: PollAction = { kind: "pause" };
const canPoll = (state: PollState) => state.visible && state.online;

/** Poll now if the page may, unless a request is already running. */
function pollIfAllowed(state: PollState): { state: PollState; action: PollAction } {
  if (!canPoll(state)) return { state, action: PAUSE };
  if (state.inFlight) return { state, action: NONE };
  return { state: { ...state, inFlight: true }, action: { kind: "poll-now" } };
}

/** Wait after an answer: the server's interval, or a capped, jittered backoff after errors. */
function waitAfterAnswer(state: PollState, random: () => number): PollAction {
  if (!canPoll(state)) return PAUSE;
  if (state.errorCount === 0) return { kind: "wait", ms: state.pollAfterMs };
  const backoff = Math.min(MAX_BACKOFF_MS, state.pollAfterMs * BACKOFF_FACTOR ** state.errorCount);
  return { kind: "wait", ms: Math.round(backoff * (MIN_JITTER_SHARE + (1 - MIN_JITTER_SHARE) * random())) };
}

function applyResult(state: PollState, result: PollResult, random: () => number): { state: PollState; action: PollAction } {
  const settled = { ...state, inFlight: false };
  switch (result.kind) {
    case "unauthorized":
      return { state: { ...settled, stopped: "unauthorized" }, action: { kind: "stop", reason: "unauthorized" } };
    case "ok": {
      const next = { ...settled, pollAfterMs: result.pollAfterMs, errorCount: 0, isReconnecting: false };
      if (result.ended) return { state: { ...next, stopped: "ended" }, action: { kind: "stop", reason: "ended" } };
      return { state: next, action: waitAfterAnswer(next, random) };
    }
    case "not-modified": {
      const next = { ...settled, errorCount: 0, isReconnecting: false };
      return { state: next, action: waitAfterAnswer(next, random) };
    }
    case "error": {
      const next = { ...settled, errorCount: settled.errorCount + 1, isReconnecting: true };
      return { state: next, action: waitAfterAnswer(next, random) };
    }
  }
}

/**
 * The next state and action for an event. `random` returns [0, 1) and is injectable for tests.
 * Once stopped, every event is ignored.
 */
export function nextPollStep(state: PollState, event: PollEvent, random: () => number = Math.random): { state: PollState; action: PollAction } {
  if (state.stopped !== null) return { state, action: NONE };
  switch (event.type) {
    case "result":
      return applyResult(state, event.result, random);
    case "start":
    case "timer":
    case "focus":
      return pollIfAllowed(state);
    case "visibility":
      return pollIfAllowed({ ...state, visible: event.visible });
    case "online":
      return pollIfAllowed({ ...state, online: true });
    case "offline":
      return { state: { ...state, online: false }, action: PAUSE };
  }
}
