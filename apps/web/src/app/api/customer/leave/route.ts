/**
 * POST /api/customer/leave: stop following the order on this phone (ends the session).
 *
 * Module:   app routes (apps/web/src/app/api/customer)
 * Serves:   FR-09, AT-04 · slice 03 item 4
 * Thin handler: all rules live in the claims module (docs/code-style.md §3).
 */
import { getCustomerRoutes } from "@/modules/claims";

/** Per-request answers built from cookies: never prerendered or cached. */
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return getCustomerRoutes().leave(request);
}
