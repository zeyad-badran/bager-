/**
 * The board's pure rules: which column an order sits in, elapsed time, the delayed rule, ticket search,
 * branch-time formatting and what changed between two polls. No React, no fetch, no browser globals.
 *
 * Module:   staff-access
 * Serves:   FR-11 (staff queue board), FR-06 (duplicate open number warning), FR-10 (columns follow the lifecycle of blueprint §5.1), FR-18 (branch time
 *           zone), AT-09 (the board only ever shows what the server returned) · slice 05 item 3
 * Protects: the same normalisation for search as the customer claim (trimmed, case-insensitive, Arabic-Indic digits
 *           read as 0-9), so the number staff find is the number the customer typed.
 *
 * Why a copy of the ticket normalisation: the claims module's public index also exports its server wiring, and
 * importing it from this client-side file pulls a ~450 KB crypto polyfill into the staff page (measured with a
 * throwaway build). board-view.test.ts checks this copy against claims' normalizeTicketNumber so they cannot drift.
 */
import type { OrderStatus } from "../orders";
import { STAFF_BOARD_SETTINGS, type StaffBoardSettings } from "./board-settings";

/** One order as the board route returns it. Only these fields: no customer data exists on an order (slice 05 item 1). */
export interface BoardOrder {
  readonly id: string;
  /** Display value; repeats and is reused (blueprint §5.2). */
  readonly ticketNumber: string;
  readonly status: OrderStatus;
  /** Sent back with every write as expectedVersion (AT-09). */
  readonly version: number;
  readonly source: string;
  /** ISO-8601 UTC. */
  readonly createdAt: string;
  /** ISO-8601 UTC. For a closed order this is the moment it closed (terminal states never change again). */
  readonly updatedAt: string;
  readonly readyAt: string | null;
}

/** The three open columns, in lifecycle order (blueprint §5.1). */
export const BOARD_COLUMNS = ["new", "preparing", "ready"] as const satisfies readonly OrderStatus[];
export type BoardColumn = (typeof BOARD_COLUMNS)[number];

export interface BoardLayout {
  readonly columns: Readonly<Record<BoardColumn, readonly BoardOrder[]>>;
  /** Collected or cancelled within the window the server applied, newest first. */
  readonly recentlyClosed: readonly BoardOrder[];
}

const MINUTE_MS = 60_000;
const DELAYABLE: readonly OrderStatus[] = ["new", "preparing"];
const byTime = (pick: (order: BoardOrder) => string) => (a: BoardOrder, b: BoardOrder) =>
  pick(a).localeCompare(pick(b)) || a.id.localeCompare(b.id);

function isBoardColumn(status: OrderStatus): status is BoardColumn {
  return (BOARD_COLUMNS as readonly OrderStatus[]).includes(status);
}

/** Split orders into columns. Open columns are first-in first-out; READY by the time it became ready. */
export function layoutBoard(orders: readonly BoardOrder[]): BoardLayout {
  const columns: Record<BoardColumn, BoardOrder[]> = { new: [], preparing: [], ready: [] };
  const recentlyClosed: BoardOrder[] = [];
  for (const order of orders) {
    if (isBoardColumn(order.status)) columns[order.status].push(order);
    else recentlyClosed.push(order);
  }
  columns.new.sort(byTime((o) => o.createdAt));
  columns.preparing.sort(byTime((o) => o.createdAt));
  columns.ready.sort(byTime((o) => o.readyAt ?? o.createdAt));
  recentlyClosed.sort((a, b) => byTime((o) => o.updatedAt)(b, a));
  return { columns, recentlyClosed };
}

/** Whole minutes since `createdAt`. Never negative: a tablet clock slightly behind the server shows 0. */
export function elapsedMinutes(createdAt: string, now: Date): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(createdAt)) / MINUTE_MS));
}

/** A NEW or PREPARING order strictly older than the delayed threshold (slice 05: default 10 minutes). */
export function isDelayed(order: BoardOrder, now: Date, settings: StaffBoardSettings = STAFF_BOARD_SETTINGS): boolean {
  return DELAYABLE.includes(order.status) && now.getTime() - Date.parse(order.createdAt) > settings.delayedAfterMs;
}

/** Arabic-Indic (U+0660-0669) and Eastern Arabic-Indic (U+06F0-06F9) digits, as in claims' normaliser. */
const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
const ARABIC_ZERO = 0x0660;
const EASTERN_ARABIC_ZERO = 0x06f0;

/** The comparable form of a ticket number: NFKC, Arabic digits as 0-9, trimmed, upper case (SQL: upper(btrim(...))). */
export function ticketSearchKey(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(ARABIC_DIGITS, (digit) => {
      const code = digit.charCodeAt(0);
      return String(code - (code >= EASTERN_ARABIC_ZERO ? EASTERN_ARABIC_ZERO : ARABIC_ZERO));
    })
    .trim()
    .toUpperCase();
}

/** Does the search box text match this ticket? Empty text matches all; part of a number narrows while typing. */
export function matchesTicketSearch(ticketNumber: string, query: string): boolean {
  const key = ticketSearchKey(query);
  return key === "" || ticketSearchKey(ticketNumber).includes(key);
}

/**
 * FR-06 duplicate warning: is this number already OPEN on the board (same comparable form as the claim)? A number
 * whose earlier order was collected or cancelled is normal reuse (blueprint §5.2). The server repeats this check
 * (board-actions.ts) and refuses without confirmDuplicate; this copy only decides whether to warn before sending.
 */
export function isDuplicateOpenTicket(orders: readonly BoardOrder[], ticketNumber: string): boolean {
  const key = ticketSearchKey(ticketNumber);
  return key !== "" && orders.some((order) => isBoardColumn(order.status) && ticketSearchKey(order.ticketNumber) === key);
}

const FALLBACK_TIME_ZONE = "UTC";

/** A clock time ("1:04 PM") in the BRANCH's time zone and the staff member's locale; UTC if the zone is unknown. */
export function formatBranchTime(isoUtc: string, locale: string, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
  const instant = new Date(isoUtc);
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(instant);
  } catch {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone: FALLBACK_TIME_ZONE }).format(instant);
  }
}

/** Something a screen reader should hear after a poll. */
export interface BoardChange {
  readonly kind: "added" | "moved";
  readonly ticketNumber: string;
  readonly status: OrderStatus;
}

/** New open orders and status changes between two server answers, in the order of `next`. */
export function describeBoardChanges(previous: readonly BoardOrder[], next: readonly BoardOrder[]): BoardChange[] {
  const before = new Map(previous.map((order) => [order.id, order.status]));
  const changes: BoardChange[] = [];
  for (const order of next) {
    const earlier = before.get(order.id);
    if (earlier === undefined && isBoardColumn(order.status)) {
      changes.push({ kind: "added", ticketNumber: order.ticketNumber, status: order.status });
    } else if (earlier !== undefined && earlier !== order.status) {
      changes.push({ kind: "moved", ticketNumber: order.ticketNumber, status: order.status });
    }
  }
  return changes;
}
