/**
 * GET /api/customer/order: the caller's own order status (ETag / 304), polled by the status page.
 *
 * Module:   app routes (apps/web/src/app/api/customer)
 * Serves:   FR-13, AT-08 (open-page half) · ADR-0007 §1 · slice 03 item 4
 * Thin handler: all rules live in the claims module (docs/code-style.md §3).
 */
import { getCustomerRoutes } from "@/modules/claims";

/** Per-request answers built from cookies: never prerendered or cached. */
export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  return getCustomerRoutes().order(request);
}
