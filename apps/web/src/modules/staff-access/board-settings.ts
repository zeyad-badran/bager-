/**
 * Queue board settings: the ONE place where the board's timings live.
 *
 * Module:   staff-access
 * Serves:   FR-11 (staff queue board), ADR-0007 (polling interval is a setting the server returns)
 *           · slice 05 item 4 ("one typed settings object; no magic numbers elsewhere")
 * Protects: no magic numbers in the board, the routes or the page (docs/code-style.md §3).
 *
 * The values are the slice 05 proposals, NOT owner-approved product decisions (spec "Notes for the reviewer"):
 * poll every 3 s, delayed after 10 min, recently closed for 30 min. Per-branch overrides are out of scope.
 */

const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;

/** Board timings, all in milliseconds. */
export interface StaffBoardSettings {
  /** How often an open board polls GET orders. Sent to the page as `pollAfterMs`, never a page constant. */
  readonly pollIntervalMs: number;
  /** A NEW or PREPARING order older than this shows "Delayed". */
  readonly delayedAfterMs: number;
  /** Collected and cancelled orders stay in "Recently closed" this long, so a mistaken tap can be understood. */
  readonly recentlyClosedMs: number;
  /** How often the page recomputes "4 min" on its own, without a request. */
  readonly elapsedRefreshMs: number;
}

/** The settings in force. Frozen so nothing can change them at runtime. */
export const STAFF_BOARD_SETTINGS: StaffBoardSettings = Object.freeze({
  pollIntervalMs: 3 * SECOND_MS,
  delayedAfterMs: 10 * MINUTE_MS,
  recentlyClosedMs: 30 * MINUTE_MS,
  elapsedRefreshMs: 30 * SECOND_MS,
});
