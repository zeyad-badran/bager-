/**
 * Request pipeline for staff pages and routes: refresh the Supabase session, then apply the staff route rule.
 *
 * Module:   app shell (apps/web/src)
 * Serves:   FR-03 (staff authenticate; unauthenticated staff requests never reach a page or route), AT-11
 *           · slice 04 item 1 ("refresh the session in the request pipeline the way @supabase/ssr documents")
 * Protects: SECURITY: runs only for /staff and /api/staff (customer pages never touch the staff session). It is an
 *           early check: every staff page and route checks the session again with getStaffContext().
 *           Next.js 16 calls this file "proxy" (formerly middleware); it is standard Next.js, not a host feature.
 */
import { NextResponse, type NextRequest } from "next/server";
import { STAFF_UNAUTHORIZED_BODY, decideStaffRoute, refreshStaffSession } from "@/modules/staff-access";

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { response, isSignedIn } = await refreshStaffSession(request);
  const decision = decideStaffRoute(request.nextUrl.pathname, isSignedIn);
  if (decision.kind === "continue") return response;

  const answer =
    decision.kind === "unauthorized"
      ? new NextResponse(STAFF_UNAUTHORIZED_BODY, {
          status: 401,
          headers: { "content-type": "application/json", "cache-control": "no-store" },
        })
      : NextResponse.redirect(new URL(decision.location, request.url));
  // Keep any cookie the refresh wrote (for example, clearing an expired session).
  for (const cookie of response.cookies.getAll()) answer.cookies.set(cookie);
  return answer;
}

export const config = {
  matcher: ["/staff", "/staff/:path*", "/api/staff", "/api/staff/:path*"],
};
