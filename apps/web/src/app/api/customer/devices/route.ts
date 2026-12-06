/**
 * GET /api/customer/devices: the phones following the caller's own order.
 *
 * Module:   app routes (apps/web/src/app/api/customer)
 * Serves:   FR-09, AT-04 · slice 03 item 4
 * Thin handler: all rules live in the claims module (docs/code-style.md §3).
 */
import { getCustomerRoutes } from "@/modules/claims";

/** Per-request answers built from cookies: never prerendered or cached. */
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return getCustomerRoutes().devices(request);
}
