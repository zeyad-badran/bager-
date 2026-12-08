/**
 * The staff route rule: what happens to a /staff page or /api/staff route for a visitor who is or is not signed in.
 *
 * Module:   staff-access
 * Serves:   FR-03 (staff authenticate; permissions enforced server-side), AT-11 (nothing without a session)
 *           · slice 04 item 1
 * Protects: SECURITY: applied in proxy.ts to every staff request, and again by each page and route (the proxy is an
 *           early check, not the only one). Every unauthenticated API answer is the same 401 body.
 */

/** Staff page paths. */
export const STAFF_PATHS = { home: "/staff", signIn: "/staff/sign-in" } as const;

/** The one body of every unauthenticated /api/staff answer (byte-identical, like the customer refusals). */
export const STAFF_UNAUTHORIZED_BODY = '{"error":"UNAUTHORIZED"}';

export type StaffRouteDecision = { kind: "continue" } | { kind: "redirect"; location: string } | { kind: "unauthorized" };

const isUnder = (pathname: string, root: string) => pathname === root || pathname.startsWith(`${root}/`);

/**
 * Decide a request by path and whether a staff session is present.
 * @param pathname   the request path (no query string)
 * @param isSignedIn true when Supabase Auth confirmed a user for this request's session cookie
 */
export function decideStaffRoute(pathname: string, isSignedIn: boolean): StaffRouteDecision {
  if (isUnder(pathname, "/api/staff")) return isSignedIn ? { kind: "continue" } : { kind: "unauthorized" };
  if (pathname === STAFF_PATHS.signIn) return isSignedIn ? { kind: "redirect", location: STAFF_PATHS.home } : { kind: "continue" };
  if (isUnder(pathname, STAFF_PATHS.home)) return isSignedIn ? { kind: "continue" } : { kind: "redirect", location: STAFF_PATHS.signIn };
  return { kind: "continue" };
}
