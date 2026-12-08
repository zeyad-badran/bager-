/**
 * GET /api/staff/session: who is signed in and which branches they may open (JSON for the slice 05 board).
 *
 * Module:   app routes (apps/web/src/app/api/staff)
 * Serves:   FR-02, FR-03, AT-11 (401 with the same body every time without a session) · slice 04 item 1
 * Thin handler: getStaffContext() reads under the user's own session (RLS). Answers are never cached.
 */
import { STAFF_UNAUTHORIZED_BODY, getStaffContext } from "@/modules/staff-access";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "no-store" };

export async function GET(): Promise<Response> {
  let context;
  try {
    context = await getStaffContext();
  } catch {
    return Response.json({ error: "UNAVAILABLE" }, { status: 503, headers: NO_STORE });
  }
  if (context === null) {
    return new Response(STAFF_UNAUTHORIZED_BODY, { status: 401, headers: { ...NO_STORE, "content-type": "application/json" } });
  }
  return Response.json(
    {
      displayName: context.displayName,
      branches: context.branches.map(({ id, name, isActive, restaurantName, roles }) => ({ id, name, isActive, restaurantName, roles })),
    },
    { headers: NO_STORE },
  );
}
