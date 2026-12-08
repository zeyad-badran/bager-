/**
 * Board reads under the staff member's own session: a branch's open orders plus those closed recently.
 *
 * Module:   staff-access
 * Serves:   FR-11 (board reads), AT-11, AT-02 · slice 05 item 1 ("through the signed-in user's own session,
 *           public.orders is already readable by staff of the branch (orders_member_select, RLS)")
 * Protects: SECURITY: reads only, through the user-session client, so RLS decides which rows come back. No staff
 *           code writes a table directly (scripts/check-module-boundaries.mjs, rule STAFF-WRITE); writes go through
 *           create_manual_order() / transition_order() (staff-order-writer.ts). The service-role key is never used here.
 *           Only the columns the board needs are selected; an order holds no customer data.
 */
import { isOrderStatus } from "../orders";
import type { StaffOrdersReader } from "./board-service";
import type { BoardOrder } from "./board-view";
import { StaffRepositoryError, optionalText, rows, text, type Row } from "./staff-repository";
import type { StaffSupabaseClient } from "./supabase-user-client";

const BOARD_COLUMNS = "id, ticket_number, status, version, source, created_at, updated_at, ready_at";
/** The open states (blueprint §5.1); closed ones are read by closed_at instead. */
const OPEN_STATUSES = ["new", "preparing", "ready"] as const;

/** Postgres prints "…+00:00" with microseconds; the board works with one UTC form ("…Z"). */
export function utc(value: string, key: string): string {
  const time = Date.parse(value);
  if (Number.isNaN(time)) throw new StaffRepositoryError(`unexpected ${key}`);
  return new Date(time).toISOString();
}

/** Check one orders row and convert it to the board's shape (shared with staff-order-writer.ts). */
export function toBoardOrder(row: Row): BoardOrder {
  const status = row.status;
  if (!isOrderStatus(status)) throw new StaffRepositoryError("unexpected status");
  if (typeof row.version !== "number" || !Number.isInteger(row.version)) throw new StaffRepositoryError("unexpected version");
  const readyAt = optionalText(row, "ready_at");
  return {
    id: text(row, "id"),
    ticketNumber: text(row, "ticket_number"),
    status,
    version: row.version,
    source: text(row, "source"),
    createdAt: utc(text(row, "created_at"), "created_at"),
    updatedAt: utc(text(row, "updated_at"), "updated_at"),
    readyAt: readyAt === null ? null : utc(readyAt, "ready_at"),
  };
}

/** Build the reader around a user-session client (one per request). */
export function createStaffOrdersRepository(client: StaffSupabaseClient): StaffOrdersReader {
  const openOrders = (branchId: string) =>
    client.from("orders").select(BOARD_COLUMNS).eq("branch_id", branchId).in("status", [...OPEN_STATUSES]).order("created_at");
  return {
    async listOpenOrders(branchId) {
      return rows("orders", await openOrders(branchId)).map(toBoardOrder);
    },
    async findBoardOrder(branchId, orderId) {
      // SECURITY: filtered by branch too, so an order of another branch (even one the person can read) is "not found".
      const [first] = rows("orders", await client.from("orders").select(BOARD_COLUMNS).eq("id", orderId).eq("branch_id", branchId).limit(1));
      return first === undefined ? null : toBoardOrder(first);
    },
    async listBoardOrders(branchId, closedSince) {
      // Two simple queries instead of one `or=(…)` filter: no quoting of timestamps inside a PostgREST expression.
      const [open, closed] = await Promise.all([
        openOrders(branchId),
        client.from("orders").select(BOARD_COLUMNS).eq("branch_id", branchId).gte("closed_at", closedSince).order("created_at"),
      ]);
      return [...rows("orders", open), ...rows("orders", closed)].map(toBoardOrder);
    },
  };
}
