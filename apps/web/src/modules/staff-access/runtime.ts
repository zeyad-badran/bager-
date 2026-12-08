/**
 * Server wiring: getStaffContext() for staff pages and routes, and the board read service, built per request from
 * the user-session client.
 *
 * Module:   staff-access
 * Serves:   FR-02, FR-03, AT-02, AT-11 · slice 04 item 2 ("one server function, getStaffContext()") · FR-11 slice 05
 *           items 1 and 2 (board reads under the user's own session)
 * Protects: one client and one context per request (React cache), so a page, its metadata and the board read never
 *           see two different answers, and a client is never shared between requests (@supabase/ssr requirement).
 *           The service-role key is never used here.
 */
import { cache } from "react";
import { createBoardRoutes, type BoardRoutes } from "./board-routes";
import { createBoardService, type BoardService } from "./board-service";
import { STAFF_BOARD_SETTINGS } from "./board-settings";
import { createStaffOrdersRepository } from "./staff-orders-repository";
import { createStaffRepository } from "./staff-repository";
import { loadStaffContext, type StaffContext } from "./staff-context";
import { createStaffServerClient } from "./supabase-user-client";

/** The request's user-session client (built once per request). */
const getRequestClient = cache(createStaffServerClient);

/**
 * The signed-in staff member, their memberships and accessible branches, read under their own session (RLS).
 * @returns null when nobody is signed in
 * @throws StaffAuthConfigError or StaffRepositoryError on misconfiguration or an outage (never "no access")
 */
export const getStaffContext = cache(async (): Promise<StaffContext | null> => {
  return loadStaffContext(createStaffRepository(await getRequestClient()));
});

/** The board read service for this request (page first render and GET orders share it). */
export function getBoardService(): BoardService {
  return createBoardService({
    getContext: getStaffContext,
    getOrders: async () => createStaffOrdersRepository(await getRequestClient()),
    settings: STAFF_BOARD_SETTINGS,
    clock: () => new Date(),
  });
}

/** The board route handlers used by the files under app/api/staff/branches. */
export function getBoardRoutes(): BoardRoutes {
  return createBoardRoutes(getBoardService);
}
