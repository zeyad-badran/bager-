/**
 * POST /api/customer/push/subscribe: this phone follows its order by notification (saves its push subscription).
 *
 * Module:   app routes (apps/web/src/app/api/customer)
 * Serves:   FR-12, FR-09, AT-11 · slice 06a item 3
 * Thin handler: all rules live in the claims module (docs/code-style.md §3).
 */
import { getPushRoutes } from "@/modules/claims";

/** Per-request answers built from cookies: never prerendered or cached. */
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  return getPushRoutes().subscribe(request);
}
