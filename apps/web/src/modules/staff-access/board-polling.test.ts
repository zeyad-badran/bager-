/**
 * Tests for the board's polling rules (a copy of the customer page's pure state machine, see board-polling.ts).
 *
 * Module:   staff-access
 * Serves:   FR-11 (live board), AT-09 (the board shows only what the server said) · ADR-0007 (polling, no Realtime)
 *           · slice 05 item 3 "Live updates", Acceptance ("polling reuse")
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { BOARD_MAX_BACKOFF_MS, initialBoardPollState, nextBoardPollStep, type BoardPollState } from "./board-polling";

const POLL_MS = 3_000;
const start = (overrides: Partial<{ visible: boolean; online: boolean }> = {}): BoardPollState =>
  initialBoardPollState({ visible: true, online: true, pollAfterMs: POLL_MS, ...overrides });

function afterFirstPoll(): BoardPollState {
  return nextBoardPollStep(start(), { type: "start" }).state;
}

describe("FR-11 board polling (ADR-0007)", () => {
  it("polls at once on start, then waits the interval the server returned", () => {
    const first = nextBoardPollStep(start(), { type: "start" });
    assert.deepEqual(first.action, { kind: "poll-now" });
    const answered = nextBoardPollStep(first.state, { type: "result", result: { kind: "ok", pollAfterMs: 2_500 } });
    assert.deepEqual(answered.action, { kind: "wait", ms: 2_500 });
  });

  it("never sends a second request while one is in flight (focus during a poll does nothing)", () => {
    const step = nextBoardPollStep(afterFirstPoll(), { type: "focus" });
    assert.deepEqual(step.action, { kind: "none" });
  });

  it("pauses while hidden and polls at once when the page becomes visible, comes online or gets focus", () => {
    const idle = nextBoardPollStep(afterFirstPoll(), { type: "result", result: { kind: "not-modified" } }).state;
    const hidden = nextBoardPollStep(idle, { type: "visibility", visible: false });
    assert.deepEqual(hidden.action, { kind: "pause" });
    assert.deepEqual(nextBoardPollStep(hidden.state, { type: "visibility", visible: true }).action, { kind: "poll-now" });

    const offline = nextBoardPollStep(idle, { type: "offline" });
    assert.deepEqual(offline.action, { kind: "pause" });
    assert.deepEqual(nextBoardPollStep(offline.state, { type: "online" }).action, { kind: "poll-now" });
    assert.deepEqual(nextBoardPollStep(idle, { type: "focus" }).action, { kind: "poll-now" });
  });

  it("backs off with jitter after errors, capped, and shows 'reconnecting' until a good answer", () => {
    let state = afterFirstPoll();
    const waits: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const step = nextBoardPollStep(state, { type: "result", result: { kind: "error" } }, () => 0.999);
      assert.equal(step.state.isReconnecting, true);
      if (step.action.kind === "wait") waits.push(step.action.ms);
      state = nextBoardPollStep(step.state, { type: "timer" }).state;
    }
    assert.ok((waits[1] ?? 0) > (waits[0] ?? 0), "the wait grows");
    assert.ok(waits.every((ms) => ms <= BOARD_MAX_BACKOFF_MS), "and is capped");

    const low = nextBoardPollStep(afterFirstPoll(), { type: "result", result: { kind: "error" } }, () => 0);
    assert.deepEqual(low.action, { kind: "wait", ms: POLL_MS }, "jitter keeps at least half of the backoff (2 x 3 s / 2)");

    const recovered = nextBoardPollStep(state, { type: "result", result: { kind: "ok", pollAfterMs: POLL_MS } });
    assert.equal(recovered.state.isReconnecting, false);
    assert.deepEqual(recovered.action, { kind: "wait", ms: POLL_MS });
  });

  it("stops for good when the session ended (401) or the board is no longer available (404)", () => {
    for (const [kind, reason] of [["signed-out", "signed-out"], ["no-access", "no-access"]] as const) {
      const stopped = nextBoardPollStep(afterFirstPoll(), { type: "result", result: { kind } });
      assert.deepEqual(stopped.action, { kind: "stop", reason });
      assert.deepEqual(nextBoardPollStep(stopped.state, { type: "focus" }).action, { kind: "none" });
    }
  });
});

describe("AT-09 refresh after a write (slice 05b)", () => {
  it("a refresh polls at once when nothing is in flight", () => {
    const idle = nextBoardPollStep(afterFirstPoll(), { type: "result", result: { kind: "not-modified" } }).state;
    assert.deepEqual(nextBoardPollStep(idle, { type: "refresh" }).action, { kind: "poll-now" });
  });

  it("a refresh during a poll is queued, and runs as soon as that poll answers (the answer may predate the write)", () => {
    const queued = nextBoardPollStep(afterFirstPoll(), { type: "refresh" });
    assert.deepEqual(queued.action, { kind: "none" });
    const answered = nextBoardPollStep(queued.state, { type: "result", result: { kind: "ok", pollAfterMs: POLL_MS } });
    assert.deepEqual(answered.action, { kind: "poll-now" });
    const settled = nextBoardPollStep(answered.state, { type: "result", result: { kind: "not-modified" } });
    assert.deepEqual(settled.action, { kind: "wait", ms: POLL_MS });
  });

  it("a refresh is ignored once polling stopped, and waits while the page is hidden", () => {
    const stopped = nextBoardPollStep(afterFirstPoll(), { type: "result", result: { kind: "signed-out" } }).state;
    assert.deepEqual(nextBoardPollStep(stopped, { type: "refresh" }).action, { kind: "none" });
    const hidden = nextBoardPollStep(start(), { type: "visibility", visible: false }).state;
    assert.deepEqual(nextBoardPollStep(hidden, { type: "refresh" }).action, { kind: "pause" });
  });
});
