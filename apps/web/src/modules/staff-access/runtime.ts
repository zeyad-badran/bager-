/**
 * Server wiring: getStaffContext() for staff pages and routes, and the board read and write services, built per
 * request from the user-session client.
 *
 * Module:   staff-access
 * Serves:   FR-02, FR-03, AT-02, AT-11 · slice 04 item 2 ("one server function, getStaffContext()") · FR-11 slice 05
 *           items 1 and 2 (board reads, and writes through create_manual_order() / transition_order(), under the
 *           user's own session) · FR-06, FR-10, AT-09
 * Protects: one client and one context per request (React cache), so a page, its metadata and the board read never
 *           see two different answers, and a client is never shared between requests (@supabase/ssr requirement).
 *           The service-role key is never used here.
 */
import { cache } from "react";
import { createOrderService } from "../orders";
import { createBoardActionRoutes, type BoardActionRoutes } from "./board-action-routes";
import { createBoardActions, type BoardActions } from "./board-actions";
import { createBoardRoutes, type BoardRoutes } from "./board-routes";
import { createBoardService, type BoardService } from "./board-service";
import { STAFF_BOARD_SETTINGS } from "./board-settings";
import { createManageRepository } from "./manage/manage-repository";
import { createManageService, type ManageRepository, type ManageService } from "./manage/manage-service";
import { createStaffOrderWriter } from "./staff-order-writer";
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

/** The board write service for this request: the orders module's service over the user-session writer. */
export function getBoardActions(): BoardActions {
  return createBoardActions({
    getContext: getStaffContext,
    getOrders: async () => createStaffOrdersRepository(await getRequestClient()),
    getOrderService: async () => createOrderService(createStaffOrderWriter(await getRequestClient())),
  });
}

/** The write route handlers (POST orders, POST transition). */
export function getBoardActionRoutes(): BoardActionRoutes {
  return createBoardActionRoutes(getBoardActions);
}

/** Management reads for pages (branch details, "may this account create a restaurant"), under the person's own session. */
export async function getManageRepository(): Promise<ManageRepository> {
  return createManageRepository(await getRequestClient());
}

/** The management service (slice 07b): used by the staff list page and by every management server action. */
export function getManageService(): ManageService {
  return createManageService({ getContext: getStaffContext, getRepository: getManageRepository });
}
