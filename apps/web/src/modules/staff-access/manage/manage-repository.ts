/**
 * Management reads and writes under the person's own session: the slice 07a functions, and direct writes to `branches`
 * and `memberships`, whose RLS policies (migration 20261120100500) were made for this.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01, FR-02, FR-03, FR-14 (audit triggers see the real person), AT-02, AT-11 · slice 07b
 * Protects: SECURITY: the user-session client only, never the service-role key. This is the ONE staff file allowed to write
 *           tables directly, and only these two (rule STAFF-WRITE in scripts/check-module-boundaries.mjs). Every write
 *           filters on restaurant_id as well, and asks for the changed ids back, because RLS hides a forbidden row
 *           silently instead of raising an error.
 */
import { isStaffRole } from "../../identity";
import { StaffRepositoryError, optionalText, text, type Row } from "../staff-repository";
import type { StaffSupabaseClient } from "../supabase-user-client";
import type { BranchInput } from "./branch-form";
import { ManageRepositoryError, type AddStaffOutcome, type ManageRepository, type ManagedBranch, type StaffMember } from "./manage-service";

interface Answer {
  data: unknown;
  error: { code?: string } | null;
}

/** The answer's data, or a ManageRepositoryError carrying only the SQLSTATE. */
function dataOf({ data, error }: Answer, operation: string): unknown {
  if (error) throw new ManageRepositoryError(error.code || "unknown", operation);
  return data;
}

function rowsOf(answer: Answer, operation: string): Row[] {
  const data = dataOf(answer, operation);
  if (!Array.isArray(data)) throw new StaffRepositoryError(`${operation}: expected rows`);
  return data as Row[];
}

const ADD_OUTCOMES: readonly AddStaffOutcome[] = ["added", "already_member", "no_account"];

const branchColumns = (input: BranchInput) => ({
  name: input.name,
  display_name: input.displayName,
  time_zone: input.timeZone,
  locale: input.locale,
  is_active: input.isActive,
});

function toBranch(row: Row): ManagedBranch {
  if (typeof row.is_active !== "boolean") throw new StaffRepositoryError("unexpected is_active");
  return {
    id: text(row, "id"),
    name: text(row, "name"),
    displayName: optionalText(row, "display_name"),
    timeZone: text(row, "time_zone"),
    locale: text(row, "locale"),
    isActive: row.is_active,
  };
}

function toStaffMember(row: Row): StaffMember {
  if (!isStaffRole(row.role)) throw new StaffRepositoryError("unexpected role");
  return {
    membershipId: text(row, "membership_id"),
    email: optionalText(row, "email") ?? "",
    displayName: optionalText(row, "display_name"),
    role: row.role,
    branchId: optionalText(row, "branch_id"),
  };
}

/** Build the repository around a user-session client (one per request). */
export function createManageRepository(client: StaffSupabaseClient): ManageRepository {
  return {
    async canCreateRestaurant() {
      return dataOf(await client.rpc("can_create_restaurant"), "can_create_restaurant") === true;
    },

    async createRestaurant(name) {
      const id = dataOf(await client.rpc("create_restaurant", { p_name: name }), "create_restaurant");
      if (typeof id !== "string") throw new StaffRepositoryError("create_restaurant: expected an id");
      return id;
    },

    async listBranches(restaurantId) {
      const answer = await client.from("branches").select("id, name, display_name, time_zone, locale, is_active").eq("restaurant_id", restaurantId);
      return rowsOf(answer, "list branches").map(toBranch).sort((a, b) => a.name.localeCompare(b.name));
    },

    async createBranch(restaurantId, input) {
      const answer = await client.from("branches").insert({ restaurant_id: restaurantId, ...branchColumns(input) }).select("id");
      const [row] = rowsOf(answer, "create branch");
      if (row === undefined) throw new StaffRepositoryError("create branch: expected a row");
      return text(row, "id");
    },

    async updateBranch(restaurantId, branchId, input) {
      const answer = await client.from("branches").update(branchColumns(input)).eq("id", branchId).eq("restaurant_id", restaurantId).select("id");
      return rowsOf(answer, "update branch").length > 0;
    },

    async listStaff(restaurantId) {
      return rowsOf(await client.rpc("list_staff", { p_restaurant_id: restaurantId }), "list_staff").map(toStaffMember);
    },

    async addStaff(restaurantId, { email, role, branchId }) {
      const answer = await client.rpc("add_staff_member", { p_restaurant_id: restaurantId, p_email: email, p_role: role, p_branch_id: branchId });
      const outcome = ADD_OUTCOMES.find((known) => known === dataOf(answer, "add_staff_member"));
      if (outcome === undefined) throw new StaffRepositoryError("add_staff_member: unexpected answer");
      return outcome;
    },

    async updateMembership(restaurantId, membershipId, { role, branchId }) {
      const answer = await client.from("memberships").update({ role, branch_id: branchId }).eq("id", membershipId).eq("restaurant_id", restaurantId).select("id");
      return rowsOf(answer, "update membership").length > 0;
    },

    async deleteMembership(restaurantId, membershipId) {
      const answer = await client.from("memberships").delete().eq("id", membershipId).eq("restaurant_id", restaurantId).select("id");
      return rowsOf(answer, "delete membership").length > 0;
    },
  };
}
