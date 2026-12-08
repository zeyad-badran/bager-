/**
 * Tests for the board's client-side command rules: which buttons a card shows, how a write's answer becomes a message,
 * that a conflict refreshes and never retries, that one button cannot send two writes, and the duplicate warning.
 *
 * Module:   staff-access
 * Serves:   FR-10 (only valid next steps; READY cannot be cancelled from the UI), AT-09 UI half (stale version: conflict
 *           message and a refresh, never a retry; no double submit), FR-06 (duplicate open number warning)
 *           · slice 05 item 3, Acceptance
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { ORDER_STATUSES, canTransition } from "../orders";
import { cardActions, createSingleFlight, feedbackFor, readCommandAnswer, runBoardCommand, type CommandOutcome } from "./board-commands";
import { isDuplicateOpenTicket, type BoardOrder } from "./board-view";

const order = (ticketNumber: string, status: BoardOrder["status"]): BoardOrder => ({
  id: `id-${ticketNumber}-${status}`,
  ticketNumber,
  status,
  version: 1,
  source: "manual",
  createdAt: "2026-12-09T10:00:00.000Z",
  updatedAt: "2026-12-09T10:00:00.000Z",
  readyAt: null,
});

describe("FR-10 card buttons mirror transitions.ts", () => {
  it("NEW: Start preparing + Cancel; PREPARING: Mark ready + Cancel; READY: Mark collected (receipt check), no Cancel", () => {
    assert.deepEqual(cardActions("new"), { next: "preparing", canCancel: true, needsReceiptCheck: false });
    assert.deepEqual(cardActions("preparing"), { next: "ready", canCancel: true, needsReceiptCheck: false });
    assert.deepEqual(cardActions("ready"), { next: "collected", canCancel: false, needsReceiptCheck: true });
  });

  it("closed orders show no button at all", () => {
    assert.deepEqual(cardActions("collected"), { next: null, canCancel: false, needsReceiptCheck: false });
    assert.deepEqual(cardActions("cancelled"), { next: null, canCancel: false, needsReceiptCheck: false });
  });

  it("every button shown is a move the lifecycle table allows", () => {
    for (const status of ORDER_STATUSES) {
      const actions = cardActions(status);
      if (actions.next !== null) assert.ok(canTransition(status, actions.next), status);
      assert.equal(actions.canCancel, canTransition(status, "cancelled") && status !== "ready", status);
    }
  });
});

describe("AT-09 reading a write's answer", () => {
  const cases: [number, unknown, CommandOutcome][] = [
    [200, { order: {} }, "done"],
    [201, { order: {} }, "done"],
    [409, { error: "CONFLICT", order: null }, "conflict"],
    [409, { error: "DUPLICATE_OPEN_TICKET" }, "duplicate"],
    [422, { error: "INVALID_TRANSITION", order: null }, "invalid-transition"],
    [422, { error: "INVALID_TICKET" }, "invalid-ticket"],
    [422, { error: "BRANCH_INACTIVE" }, "branch-inactive"],
    [403, { error: "NOT_ALLOWED" }, "not-allowed"],
    [404, { error: "NOT_FOUND" }, "not-allowed"],
    [401, { error: "UNAUTHORIZED" }, "signed-out"],
    [503, { error: "UNAVAILABLE" }, "failed"],
    [403, { error: "FORBIDDEN" }, "failed"],
    [0, null, "failed"],
  ];
  for (const [status, body, expected] of cases) {
    it(`HTTP ${status} ${JSON.stringify(body)} -> ${expected}`, () => {
      assert.equal(readCommandAnswer(status, body), expected);
    });
  }

  it("a conflict shows the 'changed by someone else' message and refreshes the board", () => {
    assert.deepEqual(feedbackFor("conflict"), { message: "staff.board.error.conflict", refreshBoard: true });
  });

  it("an illegal step shows its plain message and refreshes; 'not allowed' and 'not found' share one message", () => {
    assert.deepEqual(feedbackFor("invalid-transition"), { message: "staff.board.error.invalidTransition", refreshBoard: true });
    assert.equal(feedbackFor("not-allowed").message, "staff.board.error.notAllowed");
  });

  it("a success shows no message (the moved card and the announcer say it) and refreshes", () => {
    assert.deepEqual(feedbackFor("done"), { message: null, refreshBoard: true });
  });
});

describe("AT-09 one write at a time, never a silent retry", () => {
  it("a stale version: one request, the conflict message, a refresh, and no second request", async () => {
    let sent = 0;
    let refreshed = 0;
    const result = await runBoardCommand(
      createSingleFlight(),
      async () => {
        sent += 1;
        return { status: 409, body: { error: "CONFLICT", order: null } };
      },
      () => (refreshed += 1),
    );
    assert.deepEqual(result, { outcome: "conflict", message: "staff.board.error.conflict" });
    assert.equal(sent, 1);
    assert.equal(refreshed, 1);
  });

  it("a second tap while the first write is in flight sends nothing", async () => {
    const flight = createSingleFlight();
    let sent = 0;
    let release: () => void = () => undefined;
    const slow = () =>
      new Promise<{ status: number; body: unknown }>((resolve) => {
        sent += 1;
        release = () => resolve({ status: 200, body: { order: {} } });
      });
    const first = runBoardCommand(flight, slow, () => undefined);
    assert.equal(flight.isBusy(), true);
    const second = await runBoardCommand(flight, slow, () => undefined);
    assert.equal(second, null);
    release();
    assert.deepEqual(await first, { outcome: "done", message: null });
    assert.equal(sent, 1);
    assert.equal(flight.isBusy(), false);
  });

  it("a network failure frees the button again and says so", async () => {
    const flight = createSingleFlight();
    const result = await runBoardCommand(flight, async () => Promise.reject(new Error("offline")), () => undefined);
    assert.deepEqual(result, { outcome: "failed", message: "staff.board.error.failed" });
    assert.equal(flight.isBusy(), false);
  });
});

describe("FR-06 duplicate open number warning", () => {
  const board = [order("A12", "new"), order("7", "collected"), order("15", "ready")];

  it("the same number in another case or with extra spaces is a duplicate while it is open", () => {
    assert.equal(isDuplicateOpenTicket(board, "a12"), true);
    assert.equal(isDuplicateOpenTicket(board, "  A12 "), true);
    assert.equal(isDuplicateOpenTicket(board, "15"), true);
    assert.equal(isDuplicateOpenTicket(board, "١٥"), true);
  });

  it("a number whose earlier order was collected (or cancelled) is normal reuse, not a duplicate", () => {
    assert.equal(isDuplicateOpenTicket(board, "7"), false);
    assert.equal(isDuplicateOpenTicket([order("9", "cancelled")], "9"), false);
  });

  it("a different number, or part of one, is not a duplicate", () => {
    assert.equal(isDuplicateOpenTicket(board, "A1"), false);
    assert.equal(isDuplicateOpenTicket(board, ""), false);
  });
});
