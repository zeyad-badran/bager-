/**
 * Server wiring: getStaffContext() for staff pages and routes, built per request from the user-session client.
 *
 * Module:   staff-access
 * Serves:   FR-02, FR-03, AT-02, AT-11 · slice 04 item 2 ("one server function, getStaffContext()")
 * Protects: one context per request (React cache), so a page and its metadata never see two different answers,
 *           and a client is never shared between requests (@supabase/ssr requirement).
 */
import { cache } from "react";
import { createStaffRepository } from "./staff-repository";
import { loadStaffContext, type StaffContext } from "./staff-context";
import { createStaffServerClient } from "./supabase-user-client";

/**
 * The signed-in staff member, their memberships and accessible branches, read under their own session (RLS).
 * @returns null when nobody is signed in
 * @throws StaffAuthConfigError or StaffRepositoryError on misconfiguration or an outage (never "no access")
 */
export const getStaffContext = cache(async (): Promise<StaffContext | null> => {
  return loadStaffContext(createStaffRepository(await createStaffServerClient()));
});
