/**
 * POST /api/customer/claim: claim an order with branch id + ticket number (sets the session cookie).
 *
 * Module:   app routes (apps/web/src/app/api/customer)
 * Serves:   FR-08, AT-03 · ADR-0006 · slice 03 item 4
 * Thin handler: all rules live in the claims module (docs/code-style.md §3).
 */
import { getCustomerRoutes } from "@/modules/claims";

/** Per-request answers built from cookies: never prerendered or cached. */
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return getCustomerRoutes().claim(request);
}
