/**
 * Tests for the board's pure rules: settings, columns, elapsed time, the delayed rule, ticket search,
 * "Ready since" in the branch time zone, and what the screen reader is told when the board changes.
 *
 * Module:   staff-access
 * Serves:   FR-11 (staff queue board), FR-10 (status columns mirror the lifecycle), FR-18 (branch time zone),
 *           AT-09 (UI shows the server's state only) · slice 05 items 3 and 4, Acceptance ("elapsed time and the
 *           delayed rule with an injected clock; Ready since in the branch time zone"; settings)
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { normalizeTicketNumber } from "../claims";
import { STAFF_BOARD_SETTINGS } from "./board-settings";
import {
  describeBoardChanges,
  elapsedMinutes,
  formatBranchTime,
  isDelayed,
  layoutBoard,
  matchesTicketSearch,
  ticketSearchKey,
  type BoardOrder,
} from "./board-view";

const NOW = new Date("2026-12-08T10:30:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

function order(overrides: Partial<BoardOrder> & Pick<BoardOrder, "id">): BoardOrder {
  return {
    ticketNumber: "1",
    status: "new",
    version: 1,
    source: "manual",
    createdAt: minutesAgo(1),
    updatedAt: minutesAgo(1),
    readyAt: null,
    ...overrides,
  };
}

describe("slice 05 board settings", () => {
  it("has the spec's values, all in one frozen object", () => {
    assert.deepEqual(STAFF_BOARD_SETTINGS, {
      pollIntervalMs: 3_000,
      delayedAfterMs: 10 * 60_000,
      recentlyClosedMs: 30 * 60_000,
      elapsedRefreshMs: 30_000,
    });
    assert.ok(Object.isFrozen(STAFF_BOARD_SETTINGS));
  });
});

describe("FR-11 board columns", () => {
  it("puts open orders in NEW, PREPARING and READY, oldest first, and closed ones in 'recently closed', newest first", () => {
    const layout = layoutBoard([
      order({ id: "n2", status: "new", createdAt: minutesAgo(2) }),
      order({ id: "n5", status: "new", createdAt: minutesAgo(5) }),
      order({ id: "p", status: "preparing", createdAt: minutesAgo(8) }),
      order({ id: "r-late", status: "ready", createdAt: minutesAgo(20), readyAt: minutesAgo(1) }),
      order({ id: "r-early", status: "ready", createdAt: minutesAgo(9), readyAt: minutesAgo(4) }),
      order({ id: "c-old", status: "collected", updatedAt: minutesAgo(20) }),
      order({ id: "x-new", status: "cancelled", updatedAt: minutesAgo(3) }),
    ]);
    const ids = (list: readonly BoardOrder[]) => list.map((o) => o.id);
    assert.deepEqual(ids(layout.columns.new), ["n5", "n2"]);
    assert.deepEqual(ids(layout.columns.preparing), ["p"]);
    assert.deepEqual(ids(layout.columns.ready), ["r-early", "r-late"], "READY is ordered by the time it became ready");
    assert.deepEqual(ids(layout.recentlyClosed), ["x-new", "c-old"]);
  });
});

describe("FR-11 elapsed time and the delayed rule (injected clock)", () => {
  it("counts whole minutes since the order was created, never below zero", () => {
    assert.equal(elapsedMinutes(minutesAgo(4.9), NOW), 4);
    assert.equal(elapsedMinutes(minutesAgo(0.2), NOW), 0);
    // A tablet clock a little behind the server must not show "-1 min".
    assert.equal(elapsedMinutes(new Date(NOW.getTime() + 30_000).toISOString(), NOW), 0);
  });

  it("marks NEW and PREPARING orders older than 10 minutes as delayed, and never READY or closed ones", () => {
    assert.equal(isDelayed(order({ id: "a", status: "new", createdAt: minutesAgo(10) }), NOW), false, "exactly 10 min is not older than 10");
    assert.equal(isDelayed(order({ id: "b", status: "new", createdAt: minutesAgo(10.1) }), NOW), true);
    assert.equal(isDelayed(order({ id: "c", status: "preparing", createdAt: minutesAgo(25) }), NOW), true);
    assert.equal(isDelayed(order({ id: "d", status: "ready", createdAt: minutesAgo(25) }), NOW), false);
    assert.equal(isDelayed(order({ id: "e", status: "collected", createdAt: minutesAgo(25) }), NOW), false);
  });

  it("uses the threshold from the settings it is given", () => {
    const strict = { ...STAFF_BOARD_SETTINGS, delayedAfterMs: 60_000 };
    assert.equal(isDelayed(order({ id: "a", createdAt: minutesAgo(2) }), NOW, strict), true);
  });
});

describe("FR-11 ticket search (same normalisation as the customer claim: trimmed, case-insensitive)", () => {
  it("matches regardless of case, surrounding spaces and Arabic-Indic digits", () => {
    assert.equal(matchesTicketSearch("A-12", "  a-12 "), true);
    assert.equal(matchesTicketSearch("42", "٤٢"), true);
    assert.equal(matchesTicketSearch("42", "۴۲"), true);
    assert.equal(matchesTicketSearch("142", "42"), true, "part of a number narrows the list while typing");
    assert.equal(matchesTicketSearch("15", "42"), false);
  });

  it("an empty box shows every card", () => {
    assert.equal(matchesTicketSearch("15", ""), true);
    assert.equal(matchesTicketSearch("15", "   "), true);
  });

  it("gives the same key as the claims module's normaliser for every valid ticket number (the copy cannot drift)", () => {
    for (const raw of ["42", " 42 ", "a-12", "A-12", "Ab 7", "٤٢", "۴۲", "ｂ９"]) {
      assert.equal(ticketSearchKey(raw), normalizeTicketNumber(raw, 20)?.toUpperCase(), raw);
    }
  });
});

describe("FR-18 times in the branch time zone", () => {
  it("formats 'Ready since' in the branch's zone, not the server's or the tablet's", () => {
    assert.match(formatBranchTime("2026-12-08T10:04:00.000Z", "en", "Asia/Amman"), /^1:04\sPM$/);
    assert.match(formatBranchTime("2026-12-08T10:04:00.000Z", "en", "UTC"), /^10:04\sAM$/);
  });

  it("falls back to UTC for an unknown zone instead of breaking the board", () => {
    assert.match(formatBranchTime("2026-12-08T10:04:00.000Z", "en", "Not/AZone"), /^10:04\sAM$/);
  });
});

describe("FR-11 screen-reader announcements (aria-live polite)", () => {
  it("announces new open orders and status changes, and nothing on the first load or when nothing changed", () => {
    const before = [order({ id: "a", ticketNumber: "42", status: "new" }), order({ id: "b", ticketNumber: "7", status: "preparing" })];
    const after = [
      order({ id: "a", ticketNumber: "42", status: "preparing", version: 2 }),
      order({ id: "b", ticketNumber: "7", status: "preparing" }),
      order({ id: "c", ticketNumber: "55", status: "new" }),
    ];
    assert.deepEqual(describeBoardChanges(before, after), [
      { kind: "moved", ticketNumber: "42", status: "preparing" },
      { kind: "added", ticketNumber: "55", status: "new" },
    ]);
    assert.deepEqual(describeBoardChanges(after, after), []);
  });

  it("an order that closes is announced with its final status", () => {
    const before = [order({ id: "a", ticketNumber: "15", status: "ready" })];
    const after = [order({ id: "a", ticketNumber: "15", status: "collected", version: 4 })];
    assert.deepEqual(describeBoardChanges(before, after), [{ kind: "moved", ticketNumber: "15", status: "collected" }]);
  });
});
