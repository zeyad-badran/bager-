/**
 * Tests for the status-page polling state machine (pure, no timers).
 *
 * Module:   claims
 * Serves:   FR-13, AT-08 (open-page half) · ADR-0007 §1 (poll about every 5 s as the server says, pause
 *           while hidden, poll at once on visibilitychange/online/focus, ETag) · slice 03 item 2
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { MAX_BACKOFF_MS, initialPollState, nextPollStep, type PollEvent, type PollState } from "./polling";

const POLL_MS = 5_000;
const visibleOnline = () => initialPollState({ visible: true, online: true, pollAfterMs: POLL_MS });
const midRandom = () => 0.5;

/** Apply events in order and return the final state and the last action. */
function run(events: PollEvent[], state: PollState = visibleOnline(), random = midRandom) {
  let action = null as ReturnType<typeof nextPollStep>["action"] | null;
  for (const event of events) ({ state, action } = nextPollStep(state, event, random));
  return { state, action };
}

const ok = (ended = false, pollAfterMs = POLL_MS): PollEvent => ({ type: "result", result: { kind: "ok", pollAfterMs, ended } });
const notModified: PollEvent = { type: "result", result: { kind: "not-modified" } };
const failed: PollEvent = { type: "result", result: { kind: "error" } };

describe("FR-13 polling: normal rhythm", () => {
  it("polls at once when the page starts visible and online", () => {
    assert.deepEqual(run([{ type: "start" }]).action, { kind: "poll-now" });
  });

  it("after a 200 it waits the server's pollAfterMs (a setting, not a page constant)", () => {
    assert.deepEqual(run([{ type: "start" }, ok(false, 7_000)]).action, { kind: "wait", ms: 7_000 });
  });

  it("a 304 keeps the state and waits the last known interval", () => {
    const { state, action } = run([{ type: "start" }, ok(false, 6_000), { type: "timer" }, notModified]);
    assert.deepEqual(action, { kind: "wait", ms: 6_000 });
    assert.equal(state.errorCount, 0);
  });

  it("the timer firing means poll now", () => {
    assert.deepEqual(run([{ type: "start" }, ok(), { type: "timer" }]).action, { kind: "poll-now" });
  });

  it("does not start a second request while one is in flight", () => {
    const { action } = run([{ type: "start" }, { type: "focus" }]);
    assert.deepEqual(action, { kind: "none" });
  });
});

describe("AT-08 polling: visibility, focus and network", () => {
  it("pauses while the page is hidden", () => {
    assert.deepEqual(run([{ type: "start" }, ok(), { type: "visibility", visible: false }]).action, { kind: "pause" });
  });

  it("a result that arrives while hidden does not schedule the next poll", () => {
    assert.deepEqual(run([{ type: "start" }, { type: "visibility", visible: false }, ok()]).action, { kind: "pause" });
  });

  it("starting hidden pauses instead of polling", () => {
    const hidden = initialPollState({ visible: false, online: true, pollAfterMs: POLL_MS });
    assert.deepEqual(run([{ type: "start" }], hidden).action, { kind: "pause" });
  });

  it("polls at once when the page becomes visible again", () => {
    const events: PollEvent[] = [{ type: "start" }, ok(), { type: "visibility", visible: false }, { type: "visibility", visible: true }];
    assert.deepEqual(run(events).action, { kind: "poll-now" });
  });

  it("polls at once on focus", () => {
    assert.deepEqual(run([{ type: "start" }, ok(), { type: "focus" }]).action, { kind: "poll-now" });
  });

  it("pauses while offline and polls at once when back online", () => {
    assert.deepEqual(run([{ type: "start" }, ok(), { type: "offline" }]).action, { kind: "pause" });
    assert.deepEqual(run([{ type: "start" }, ok(), { type: "offline" }, { type: "online" }]).action, { kind: "poll-now" });
  });

  it("coming back online while hidden still waits for the page to be visible", () => {
    const events: PollEvent[] = [{ type: "start" }, ok(), { type: "visibility", visible: false }, { type: "offline" }, { type: "online" }];
    assert.deepEqual(run(events).action, { kind: "pause" });
  });
});

describe("FR-13 polling: errors back off with jitter, capped", () => {
  it("the first error waits about the poll interval, then doubles", () => {
    const first = run([{ type: "start" }, failed], visibleOnline(), () => 1);
    assert.deepEqual(first.action, { kind: "wait", ms: POLL_MS * 2 });
    const second = run([{ type: "timer" }, failed], first.state, () => 1);
    assert.deepEqual(second.action, { kind: "wait", ms: POLL_MS * 4 });
  });

  it("jitter spreads the wait between half and all of the backoff", () => {
    const low = run([{ type: "start" }, failed], visibleOnline(), () => 0).action;
    const high = run([{ type: "start" }, failed], visibleOnline(), () => 0.999_999).action;
    assert.deepEqual(low, { kind: "wait", ms: POLL_MS });
    assert.ok(high?.kind === "wait" && high.ms > POLL_MS * 1.99 && high.ms <= POLL_MS * 2);
  });

  it("never waits longer than the cap, however many errors", () => {
    let state = visibleOnline();
    let action;
    ({ state } = nextPollStep(state, { type: "start" }, midRandom));
    for (let i = 0; i < 30; i += 1) {
      ({ state, action } = nextPollStep(state, failed, () => 1));
      ({ state } = nextPollStep(state, { type: "timer" }, midRandom));
    }
    assert.deepEqual(action, { kind: "wait", ms: MAX_BACKOFF_MS });
    assert.equal(MAX_BACKOFF_MS, 60_000);
  });

  it("a success after errors resets the backoff", () => {
    const { state, action } = run([{ type: "start" }, failed, { type: "timer" }, failed, { type: "timer" }, ok()]);
    assert.deepEqual(action, { kind: "wait", ms: POLL_MS });
    assert.equal(state.errorCount, 0);
  });

  it("reports that the page is reconnecting while errors continue", () => {
    assert.equal(run([{ type: "start" }, failed]).state.isReconnecting, true);
    assert.equal(run([{ type: "start" }, failed, { type: "timer" }, notModified]).state.isReconnecting, false);
  });
});

describe("FR-13 polling: stops for good", () => {
  it("stops when the order has ended (COLLECTED or CANCELLED)", () => {
    assert.deepEqual(run([{ type: "start" }, ok(true)]).action, { kind: "stop", reason: "ended" });
  });

  it("stops when the session is gone (401)", () => {
    const { action } = run([{ type: "start" }, { type: "result", result: { kind: "unauthorized" } }]);
    assert.deepEqual(action, { kind: "stop", reason: "unauthorized" });
  });

  it("after stopping, visibility, focus, online and timer events do nothing", () => {
    const stopped = run([{ type: "start" }, ok(true)]).state;
    for (const event of [{ type: "focus" }, { type: "online" }, { type: "timer" }, { type: "visibility", visible: true }] as PollEvent[]) {
      assert.deepEqual(nextPollStep(stopped, event, midRandom).action, { kind: "none" }, event.type);
    }
  });
});
