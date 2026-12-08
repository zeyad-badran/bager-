/**
 * /api/staff/branches/[branchId]/orders
 *   GET:  the branch's open orders plus those closed in the last 30 minutes, polled by the queue board (ETag / 304).
 *   POST: add a manual order { ticketNumber, confirmDuplicate? } through create_manual_order().
 *
 * Module:   app routes (apps/web/src/app/api/staff)
 * Serves:   FR-11, FR-06, AT-11 (401 with a fixed body; "not yours" answers exactly like "does not exist"), ADR-0007
 *           · slice 05 item 2
 * Thin handler: all rules live in the staff-access module (docs/code-style.md §3).
 */
import { getBoardActionRoutes, getBoardRoutes } from "@/modules/staff-access";

/** Per-request answers under the person's own session: never prerendered or cached. */
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ branchId: string }> };

export async function GET(request: Request, { params }: Context): Promise<Response> {
  const { branchId } = await params;
  return getBoardRoutes().orders(request, branchId);
}

export async function POST(request: Request, { params }: Context): Promise<Response> {
  const { branchId } = await params;
  return getBoardActionRoutes().addOrder(request, branchId);
}
