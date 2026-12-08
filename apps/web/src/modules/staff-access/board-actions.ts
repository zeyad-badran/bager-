/**
 * Board write service: add a manual order (with the duplicate-number check) and move an order, for the signed-in
 * staff member, translating the database's answer into a small set of outcomes the routes turn into HTTP.
 *
 * Module:   staff-access
 * Serves:   FR-06 (manual order entry, duplicate open number warning), FR-10 (transitions), AT-05, AT-06, AT-09
 *           (stale version: CONFLICT plus the latest order, never a retry), AT-11 (a branch or order you may not access
 *           is treated exactly like an unknown one) · slice 05 items 1 and 2 · docs/code-style.md §3 (service)
 * Protects: SECURITY: the branch must be one of the person's accessible branches, and the order must belong to that
 *           branch, BEFORE any database function is called. The role, the version and the transition are decided by
 *           create_manual_order() / transition_order(); this service only translates their answer.
 *
 * Duplicate check: compares numbers with the customer claim's own normaliser (claims' public normalizeTicketNumber)
 * plus upper case, as the claim's SQL compares upper(btrim(...)), so "a customer will not be able to follow either
 * order" is exactly true when the warning shows.
 */
import { CUSTOMER_SETTINGS, normalizeTicketNumber } from "../claims";
import { type Order, type OrderService } from "../orders";
import { DomainError } from "../shared";
import type { StaffOrdersReader } from "./board-service";
import type { BoardOrder } from "./board-view";
import { findAccessibleBranch, type StaffContext } from "./staff-context";

export type AddOrderAnswer =
  | { readonly kind: "signed-out" }
  | { readonly kind: "not-found" }
  | { readonly kind: "duplicate" }
  | { readonly kind: "rejected"; readonly code: "INVALID_TICKET" | "BRANCH_INACTIVE" | "NOT_ALLOWED" }
  | { readonly kind: "ok"; readonly order: BoardOrder };

export type TransitionAnswer =
  | { readonly kind: "signed-out" }
  | { readonly kind: "not-found" }
  /** The card was out of date: the page shows a message and this latest state (null if it can no longer be read). */
  | { readonly kind: "stale"; readonly code: "CONFLICT" | "INVALID_TRANSITION"; readonly latest: BoardOrder | null }
  | { readonly kind: "rejected"; readonly code: "INVALID_INPUT" | "NOT_ALLOWED" }
  | { readonly kind: "ok"; readonly order: BoardOrder };

export interface BoardActionsDependencies {
  readonly getContext: () => Promise<StaffContext | null>;
  readonly getOrders: () => Promise<StaffOrdersReader>;
  readonly getOrderService: () => Promise<OrderService>;
}

/** The comparable form the claim uses; a number the claim would refuse falls back to trimmed text (still upper case). */
function claimComparable(raw: string): string {
  return (normalizeTicketNumber(raw, CUSTOMER_SETTINGS.ticketNumberMaxLength) ?? raw.trim()).toUpperCase();
}

/** True when an OPEN order of the branch already has this number (closed orders are normal reuse, blueprint §5.2). */
export function hasOpenDuplicate(openOrders: readonly BoardOrder[], ticketNumber: string): boolean {
  const key = claimComparable(ticketNumber);
  return openOrders.some((order) => claimComparable(order.ticketNumber) === key);
}

/** Only what the board shows: drop restaurant, branch and closed time (slice 05 item 1). */
function toBoard(order: Order): BoardOrder {
  const { id, ticketNumber, status, version, source, createdAt, updatedAt, readyAt } = order;
  return { id, ticketNumber, status, version, source, createdAt, updatedAt, readyAt };
}

/** A DomainError with one of `codes`, or rethrow (outages and bugs answer 503, never a business message). */
function expectDomainError<C extends string>(error: unknown, codes: readonly C[]): C {
  if (error instanceof DomainError && (codes as readonly string[]).includes(error.code)) return error.code as C;
  throw error;
}

/** Build the service (dependency injection keeps it testable without Next.js or a database). */
export function createBoardActions({ getContext, getOrders, getOrderService }: BoardActionsDependencies) {
  return {
    /**
     * FR-06: add a manual order to `branchId` (untrusted). Refuses an open duplicate unless `confirmDuplicate`.
     * @throws on an auth or database outage (the caller answers 503)
     */
    async addOrder(branchId: unknown, ticketNumber: string, confirmDuplicate: boolean): Promise<AddOrderAnswer> {
      const context = await getContext();
      if (context === null) return { kind: "signed-out" };
      const branch = findAccessibleBranch(context, branchId);
      if (branch === null) return { kind: "not-found" };
      if (ticketNumber.trim() === "") return { kind: "rejected", code: "INVALID_TICKET" };

      // Not a lock: two people adding the same number in the same instant both pass. The warning is a safeguard for
      // the customer's claim, not an invariant, and the database still accepts duplicates on purpose (blueprint §5.2).
      if (!confirmDuplicate && hasOpenDuplicate(await (await getOrders()).listOpenOrders(branch.id), ticketNumber)) {
        return { kind: "duplicate" };
      }
      try {
        return { kind: "ok", order: toBoard(await (await getOrderService()).createManualOrder(branch.id, ticketNumber)) };
      } catch (error) {
        const code = expectDomainError(error, ["INVALID_INPUT", "BRANCH_INACTIVE", "NOT_ALLOWED"] as const);
        return { kind: "rejected", code: code === "INVALID_INPUT" ? "INVALID_TICKET" : code };
      }
    },

    /**
     * FR-10: move `orderId` of `branchId` to `toStatus`, provided it is still at `expectedVersion` (AT-09).
     * Called ONCE per tap: a conflict is reported with the latest state, never retried.
     * @throws on an auth or database outage (the caller answers 503)
     */
    async transition(branchId: unknown, orderId: string, expectedVersion: number, toStatus: string): Promise<TransitionAnswer> {
      const context = await getContext();
      if (context === null) return { kind: "signed-out" };
      const branch = findAccessibleBranch(context, branchId);
      if (branch === null) return { kind: "not-found" };
      const orders = await getOrders();
      // SECURITY (AT-11): transition_order() checks the role on the order's own branch; this makes the URL's branch
      // count too, so an order of any other branch answers like one that does not exist.
      if (!isUuid(orderId) || (await orders.findBoardOrder(branch.id, orderId)) === null) return { kind: "not-found" };

      try {
        return { kind: "ok", order: toBoard(await (await getOrderService()).transition(orderId, expectedVersion, toStatus)) };
      } catch (error) {
        const code = expectDomainError(error, ["CONFLICT", "INVALID_TRANSITION", "INVALID_INPUT", "NOT_ALLOWED"] as const);
        if (code === "CONFLICT" || code === "INVALID_TRANSITION") {
          return { kind: "stale", code, latest: await orders.findBoardOrder(branch.id, orderId) };
        }
        return { kind: "rejected", code };
      }
    },
  };
}

export type BoardActions = ReturnType<typeof createBoardActions>;

/** Canonical UUID text form (the same shape orders/order-service.ts accepts). */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: string) => UUID_PATTERN.test(value);
