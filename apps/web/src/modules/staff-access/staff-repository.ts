/**
 * Staff reads under the user's own session: profile, own memberships, restaurants and branches.
 *
 * Module:   staff-access
 * Serves:   FR-02, FR-03, AT-02, AT-11 · slice 04 item 2 (read "through the user's own session ... so RLS does the
 *           filtering")
 * Protects: SECURITY: every query goes through the user-session client, so RLS returns only what this person may see
 *           (supabase/tests/fr02_staff_context_rls.sql runs these same reads). Memberships are ALSO filtered on
 *           user_id, because owners and managers may read their colleagues' memberships too.
 */
import { isStaffRole } from "../identity";
import type { BranchRow, MembershipRow, ProfileRow, RestaurantRow, StaffAccessRepository, StaffUser } from "./staff-context";
import type { StaffSupabaseClient } from "./supabase-user-client";

/** A database answer without the expected shape, or a database error (a bug or an outage, never "no access"). */
export class StaffRepositoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StaffRepositoryError";
  }
}

/** One PostgREST row before it is checked (shared with staff-orders-repository.ts). */
export type Row = Record<string, unknown>;

const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_SERVER_ERROR_MIN = 500;

/** A required text column, or StaffRepositoryError if the answer has another shape. */
export function text(row: Row, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new StaffRepositoryError(`unexpected ${key}`);
  return value;
}

/** A nullable text column. */
export function optionalText(row: Row, key: string): string | null {
  return row[key] === null || row[key] === undefined ? null : text(row, key);
}

/** Unwrap a PostgREST answer; only the table name and error code reach the message. */
export function rows(table: string, answer: { data: unknown; error: { code?: string } | null }): Row[] {
  if (answer.error) throw new StaffRepositoryError(`${table} read failed (${answer.error.code ?? "no code"})`);
  if (!Array.isArray(answer.data)) throw new StaffRepositoryError(`${table}: expected rows`);
  return answer.data as Row[];
}

/** Build the repository around a user-session client (one per request). */
export function createStaffRepository(client: StaffSupabaseClient): StaffAccessRepository {
  return {
    async getSignedInUser(): Promise<StaffUser | null> {
      const { data, error } = await client.auth.getUser();
      if (error) {
        // 4xx: no session, or an expired/revoked token. Anything else (network, 5xx) is an outage: throw.
        const status = error.status ?? 0;
        if (status >= HTTP_CLIENT_ERROR_MIN && status < HTTP_SERVER_ERROR_MIN) return null;
        throw new StaffRepositoryError(`auth getUser failed (${error.code ?? status})`);
      }
      return data.user ? { id: data.user.id, email: data.user.email ?? null } : null;
    },

    async getProfile(userId): Promise<ProfileRow | null> {
      const [row] = rows("profiles", await client.from("profiles").select("display_name, preferred_locale").eq("id", userId).limit(1));
      return row === undefined ? null : { displayName: optionalText(row, "display_name"), preferredLocale: optionalText(row, "preferred_locale") };
    },

    async listOwnMemberships(userId): Promise<MembershipRow[]> {
      const answer = await client.from("memberships").select("restaurant_id, branch_id, role").eq("user_id", userId);
      return rows("memberships", answer).map((row) => {
        if (!isStaffRole(row.role)) throw new StaffRepositoryError("unexpected role");
        return { restaurantId: text(row, "restaurant_id"), branchId: optionalText(row, "branch_id"), role: row.role };
      });
    },

    async listRestaurants(): Promise<RestaurantRow[]> {
      return rows("restaurants", await client.from("restaurants").select("id, name")).map((row) => ({ id: text(row, "id"), name: text(row, "name") }));
    },

    async listBranches(): Promise<BranchRow[]> {
      const answer = await client.from("branches").select("id, restaurant_id, name, is_active, time_zone");
      return rows("branches", answer).map((row) => {
        if (typeof row.is_active !== "boolean") throw new StaffRepositoryError("unexpected is_active");
        return {
          id: text(row, "id"),
          restaurantId: text(row, "restaurant_id"),
          name: text(row, "name"),
          isActive: row.is_active,
          timeZone: text(row, "time_zone"),
        };
      });
    },
  };
}
