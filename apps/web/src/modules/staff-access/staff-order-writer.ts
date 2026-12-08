/**
 * Order writes under the staff member's own session: the orders module's OrderRepository over the two SECURITY
 * DEFINER functions from slice 02, create_manual_order() and transition_order().
 *
 * Module:   staff-access
 * Serves:   FR-06 (manual order entry), FR-10 (transitions), AT-05, AT-06, AT-09, AT-11 · slice 05 item 1 ("Writes:
 *           only the two SECURITY DEFINER functions from slice 02, called with the user's session")
 * Protects: SECURITY: never writes a table directly (rule STAFF-WRITE in scripts/check-module-boundaries.mjs); the
 *           functions decide the role, the branch, the version and the transition, in one transaction with the audit
 *           row and the READY outbox event. Runs with the user-session client only; the service-role key is never used.
 *           The database's SQLSTATE travels on as OrderRepositoryError; orders/order-service.ts maps it.
 */
import { OrderRepositoryError, type Order, type OrderRepository, type OrderStatus } from "../orders";
import { StaffRepositoryError, optionalText, text, type Row } from "./staff-repository";
import { toBoardOrder, utc } from "./staff-orders-repository";
import type { StaffSupabaseClient } from "./supabase-user-client";

/** The one value create_manual_order() writes today (orders.source, slice 02). */
const MANUAL_SOURCE = "manual";

/** A PostgREST error as supabase-js reports it; `code` is the SQLSTATE the function raised. */
interface RpcAnswer {
  data: unknown;
  error: { code?: string; message?: string } | null;
}

/** The function returns one public.orders row; PostgREST sends it as an object. */
function orderFrom(answer: RpcAnswer, name: string): Order {
  if (answer.error) {
    // Only the SQLSTATE matters to the service; the text stays out of client answers (docs/code-style.md §4).
    throw new OrderRepositoryError(answer.error.code ?? "unknown", `${name} failed`);
  }
  const row = (Array.isArray(answer.data) ? answer.data[0] : answer.data) as Row | null | undefined;
  if (row === null || row === undefined || typeof row !== "object") throw new StaffRepositoryError(`${name}: expected a row`);
  const board = toBoardOrder(row);
  if (board.source !== MANUAL_SOURCE) throw new StaffRepositoryError(`${name}: unexpected source`);
  const closedAt = optionalText(row, "closed_at");
  return {
    ...board,
    source: MANUAL_SOURCE,
    restaurantId: text(row, "restaurant_id"),
    branchId: text(row, "branch_id"),
    closedAt: closedAt === null ? null : utc(closedAt, "closed_at"),
  };
}

/** Build the writer around a user-session client (one per request). */
export function createStaffOrderWriter(client: StaffSupabaseClient): OrderRepository {
  return {
    async createManualOrder(branchId: string, ticketNumber: string) {
      const answer = await client.rpc("create_manual_order", { p_branch_id: branchId, p_ticket_number: ticketNumber });
      return orderFrom(answer, "create_manual_order");
    },
    async transitionOrder(orderId: string, expectedVersion: number, toStatus: OrderStatus) {
      // CONCURRENCY: expectedVersion is the version the card showed; the function answers PT409 if it moved on (AT-09).
      const answer = await client.rpc("transition_order", { p_order_id: orderId, p_expected_version: expectedVersion, p_to_status: toStatus });
      return orderFrom(answer, "transition_order");
    },
  };
}
