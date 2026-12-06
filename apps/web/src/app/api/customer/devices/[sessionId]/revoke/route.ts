/**
 * POST /api/customer/devices/[sessionId]/revoke: remove ANOTHER phone from the caller's own order.
 *
 * Module:   app routes (apps/web/src/app/api/customer)
 * Serves:   FR-09, AT-04 · ADR-0006 · slice 03 item 4
 * Thin handler: all rules live in the claims module (docs/code-style.md §3).
 */
import { getCustomerRoutes } from "@/modules/claims";

/** Per-request answers built from cookies: never prerendered or cached. */
export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ sessionId: string }> }): Promise<Response> {
  const { sessionId } = await context.params;
  return getCustomerRoutes().revokeDevice(request, sessionId);
}
