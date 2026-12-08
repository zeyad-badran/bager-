/**
 * POST /api/staff/branches/[branchId]/orders/[orderId]/transition { expectedVersion, toStatus }: move an order
 * through transition_order(), with the version the card showed.
 *
 * Module:   app routes (apps/web/src/app/api/staff)
 * Serves:   FR-10, AT-09 (409 CONFLICT with the latest order), AT-11 (an order of another branch or tenant answers
 *           exactly like an unknown one) · slice 05 item 2
 * Thin handler: all rules live in the staff-access module (docs/code-style.md §3).
 */
import { getBoardActionRoutes } from "@/modules/staff-access";

/** Per-request answers under the person's own session: never prerendered or cached. */
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ branchId: string; orderId: string }> };

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { branchId, orderId } = await params;
  return getBoardActionRoutes().transition(request, branchId, orderId);
}
