/**
 * The staff context: who is signed in, their roles, and the branches they may work in.
 *
 * Module:   staff-access
 * Serves:   FR-02 (branch-scoped access), FR-03 (staff identity and roles), AT-02, AT-11 · blueprint §8.3, §11
 *           · slice 04 item 2
 * Protects: SECURITY: the rows come from the repository, which reads them under the user's OWN session, so Postgres
 *           RLS decides what exists for this person (supabase/tests/fr02_staff_context_rls.sql). The checks here
 *           (canAccessBranch) are a second, UI-level filter that can only remove rows, never add them.
 *           findAccessibleBranch gives one answer for "not yours" and "does not exist" (AT-11).
 */
import { type StaffRole } from "../identity";
import { isLocale, type Locale } from "../shared";
import { canAccessBranch, type Membership } from "../tenancy";

export interface StaffUser {
  readonly id: string;
  readonly email: string | null;
}

/** One row of public.memberships (the person's own). */
export interface MembershipRow {
  readonly restaurantId: string;
  /** null = restaurant-wide. */
  readonly branchId: string | null;
  readonly role: StaffRole;
}

export interface RestaurantRow {
  readonly id: string;
  readonly name: string;
}

export interface BranchRow {
  readonly id: string;
  readonly restaurantId: string;
  readonly name: string;
  readonly isActive: boolean;
  /** IANA zone; board times are shown in it (blueprint §8.2). */
  readonly timeZone: string;
}

export interface ProfileRow {
  readonly displayName: string | null;
  readonly preferredLocale: string | null;
}

/** Reads made under the signed-in user's session (RLS applies). Implemented by staff-repository.ts. */
export interface StaffAccessRepository {
  /** The user Supabase Auth confirms for this session, or null. */
  getSignedInUser(): Promise<StaffUser | null>;
  getProfile(userId: string): Promise<ProfileRow | null>;
  /** The person's OWN memberships (owners and managers could read others' too, so the filter is explicit). */
  listOwnMemberships(userId: string): Promise<readonly MembershipRow[]>;
  listRestaurants(): Promise<readonly RestaurantRow[]>;
  listBranches(): Promise<readonly BranchRow[]>;
}

/** A branch this person may open, with what the picker shows. */
export interface AccessibleBranch {
  readonly id: string;
  readonly name: string;
  readonly isActive: boolean;
  /** IANA zone of the branch (slice 05: board times are shown in it). */
  readonly timeZone: string;
  readonly restaurantId: string;
  readonly restaurantName: string;
  /** The person's roles that apply here (restaurant-wide ones and any for this branch). */
  readonly roles: readonly StaffRole[];
}

export interface StaffContext {
  readonly user: StaffUser;
  readonly displayName: string;
  /** profiles.preferred_locale when it is a supported locale, otherwise null (Accept-Language decides). */
  readonly preferredLocale: Locale | null;
  readonly memberships: readonly (MembershipRow & { readonly restaurantName: string })[];
  /** Sorted by restaurant name, then branch name. Empty for a person with no membership. */
  readonly branches: readonly AccessibleBranch[];
}

const byName = (a: AccessibleBranch, b: AccessibleBranch) =>
  a.restaurantName.localeCompare(b.restaurantName) || a.name.localeCompare(b.name);

function accessibleBranches(
  memberships: readonly Membership[],
  restaurants: readonly RestaurantRow[],
  branches: readonly BranchRow[],
): AccessibleBranch[] {
  const restaurantNames = new Map(restaurants.map((r) => [r.id, r.name]));
  return branches
    .filter((branch) => canAccessBranch(memberships, branch.restaurantId, branch.id))
    .map((branch) => ({
      id: branch.id,
      name: branch.name,
      isActive: branch.isActive,
      timeZone: branch.timeZone,
      restaurantId: branch.restaurantId,
      restaurantName: restaurantNames.get(branch.restaurantId) ?? "",
      roles: memberships
        .filter((m) => m.restaurantId === branch.restaurantId && (m.branchId === null || m.branchId === branch.id))
        .map((m) => m.role),
    }))
    .sort(byName);
}

/**
 * Load the staff context for the current session.
 * @returns null when nobody is signed in; a context with no branches for a person with no membership.
 * @throws whatever the repository throws (a database or Auth outage is an error, never "no access").
 */
export async function loadStaffContext(repository: StaffAccessRepository): Promise<StaffContext | null> {
  const user = await repository.getSignedInUser();
  if (user === null) return null;
  const [profile, ownMemberships, restaurants, branches] = await Promise.all([
    repository.getProfile(user.id),
    repository.listOwnMemberships(user.id),
    repository.listRestaurants(),
    repository.listBranches(),
  ]);
  const memberships: Membership[] = ownMemberships.map((m) => ({ ...m, userId: user.id }));
  const restaurantNames = new Map(restaurants.map((r) => [r.id, r.name]));
  const preferred = profile?.preferredLocale ?? null;
  return {
    user,
    displayName: profile?.displayName || user.email || "",
    preferredLocale: isLocale(preferred) ? preferred : null,
    memberships: ownMemberships.map((m) => ({ ...m, restaurantName: restaurantNames.get(m.restaurantId) ?? "" })),
    branches: accessibleBranches(memberships, restaurants, branches),
  };
}

/**
 * The branch with this id if the person may access it, otherwise null.
 * SECURITY (AT-11): unknown, malformed, out-of-scope and other-tenant ids all return null, so the page shows the
 * same "not found" for each.
 */
export function findAccessibleBranch(context: StaffContext, branchId: unknown): AccessibleBranch | null {
  if (typeof branchId !== "string") return null;
  return context.branches.find((branch) => branch.id === branchId) ?? null;
}
