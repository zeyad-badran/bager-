/**
 * Board read service: who is asking, may they open this branch, and what the board shows (with its ETag).
 *
 * Module:   staff-access
 * Serves:   FR-11 (board reads), AT-11 (a branch you may not access is treated exactly like an unknown one), ADR-0007
 *           (ETag so an unchanged board costs a 304) · slice 05 items 1, 2 and 4 · docs/code-style.md §3 (service)
 * Protects: SECURITY: the branch must be one of the person's accessible branches (rows RLS already filtered) BEFORE
 *           any order is read, so "not yours" and "does not exist" take the same path and give the same answer.
 *
 * Server-only (node:crypto). The page and the route handler both call read(), so the first render and every poll
 * agree on body and ETag.
 */
import { createHash } from "node:crypto";
import type { StaffBoardSettings } from "./board-settings";
import type { BoardOrder } from "./board-view";
import { findAccessibleBranch, type AccessibleBranch, type StaffContext } from "./staff-context";

/** The reads the board needs; implemented over the user-session client by staff-orders-repository.ts. RLS applies. */
export interface StaffOrdersReader {
  /** Open orders of the branch plus those closed at or after `closedSince` (ISO-8601 UTC). */
  listBoardOrders(branchId: string, closedSince: string): Promise<readonly BoardOrder[]>;
  /** Open orders only (new, preparing, ready): the duplicate-number check (slice 05b). */
  listOpenOrders(branchId: string): Promise<readonly BoardOrder[]>;
  /** One order, only if it belongs to `branchId` and the person may read it; null otherwise (slice 05b). */
  findBoardOrder(branchId: string, orderId: string): Promise<BoardOrder | null>;
}

/** What GET orders returns. `pollAfterMs` is the server's setting (ADR-0007), never a page constant. */
export interface BoardBody {
  readonly orders: readonly BoardOrder[];
  readonly pollAfterMs: number;
}

export type BoardRead =
  | { readonly kind: "signed-out" }
  | { readonly kind: "not-found" }
  | { readonly kind: "ok"; readonly context: StaffContext; readonly branch: AccessibleBranch; readonly body: BoardBody; readonly etag: string };

export interface BoardServiceDependencies {
  readonly getContext: () => Promise<StaffContext | null>;
  readonly getOrders: () => Promise<StaffOrdersReader>;
  readonly settings: StaffBoardSettings;
  readonly clock: () => Date;
}

/** Length of the hex digest kept for the ETag: 128 bits is plenty to tell two boards apart. */
const ETAG_HEX_LENGTH = 32;

/** Same rows in any order give the same body, so the ETag does not change just because the database did. */
const stableOrder = (a: BoardOrder, b: BoardOrder) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);

/** A strong ETag over the exact JSON the route sends. */
export function boardEtag(body: BoardBody): string {
  return `"${createHash("sha256").update(JSON.stringify(body)).digest("hex").slice(0, ETAG_HEX_LENGTH)}"`;
}

/** Build the service (dependency injection keeps it testable without Next.js or a database). */
export function createBoardService({ getContext, getOrders, settings, clock }: BoardServiceDependencies) {
  return {
    /**
     * Read the board of `branchId` (untrusted input) for the signed-in person.
     * @throws on an auth or database failure (the caller answers 503), never "empty board"
     */
    async read(branchId: unknown): Promise<BoardRead> {
      const context = await getContext();
      if (context === null) return { kind: "signed-out" };
      const branch = findAccessibleBranch(context, branchId);
      if (branch === null) return { kind: "not-found" };

      const closedSince = new Date(clock().getTime() - settings.recentlyClosedMs).toISOString();
      const orders = await (await getOrders()).listBoardOrders(branch.id, closedSince);
      const body: BoardBody = { orders: [...orders].sort(stableOrder), pollAfterMs: settings.pollIntervalMs };
      return { kind: "ok", context, branch, body, etag: boardEtag(body) };
    },
  };
}

export type BoardService = ReturnType<typeof createBoardService>;
