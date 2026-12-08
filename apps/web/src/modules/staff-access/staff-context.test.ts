/**
 * Tests for getStaffContext's rules: who the staff member is, and which branches they may work in.
 *
 * Module:   staff-access
 * Serves:   FR-02 (branch-scoped access), FR-03 (staff identity and roles), AT-02, AT-11 · slice 04 item 2
 *
 * The fake repository returns, for each seeded user, exactly the rows Postgres RLS returns for that user
 * (proved against the real policies by supabase/tests/fr02_staff_context_rls.sql). So these tests check the
 * module's own work on top of RLS: names, roles per branch, ordering, and the "not found" answer.
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { findAccessibleBranch, loadStaffContext, type StaffAccessRepository } from "./staff-context";

const ALPHA = "10000000-0000-4000-8000-000000000001";
const BETA = "10000000-0000-4000-8000-000000000002";
const DOWNTOWN = "20000000-0000-4000-8000-000000000001";
const AIRPORT = "20000000-0000-4000-8000-000000000002";
const MALL = "20000000-0000-4000-8000-000000000011";
const OLD_TOWN = "20000000-0000-4000-8000-000000000012";
const UNKNOWN_BRANCH = "20000000-0000-4000-8000-0000000000ff";

const RESTAURANTS = [
  { id: ALPHA, name: "Alpha Burgers" },
  { id: BETA, name: "Beta Cafe" },
];
const BRANCHES = [
  { id: DOWNTOWN, restaurantId: ALPHA, name: "Alpha Downtown", isActive: true, timeZone: "Asia/Amman" },
  { id: AIRPORT, restaurantId: ALPHA, name: "Alpha Airport", isActive: false, timeZone: "Asia/Amman" },
  { id: MALL, restaurantId: BETA, name: "Beta Mall", isActive: true, timeZone: "Asia/Amman" },
  { id: OLD_TOWN, restaurantId: BETA, name: "Beta Old Town", isActive: true, timeZone: "Asia/Amman" },
];
type Grant = { restaurantId: string; branchId: string | null; role: "owner" | "manager" | "cashier" | "kitchen" | "auditor" };
const USERS: Record<string, { id: string; name: string | null; locale: string | null; grants: Grant[] }> = {
  "alpha.owner": { id: "u01", name: "Alpha Owner", locale: null, grants: [{ restaurantId: ALPHA, branchId: null, role: "owner" }] },
  "alpha.manager": { id: "u02", name: "Alpha Manager", locale: null, grants: [{ restaurantId: ALPHA, branchId: null, role: "manager" }] },
  "alpha.cashier": { id: "u03", name: "Alpha Cashier", locale: "ar", grants: [{ restaurantId: ALPHA, branchId: DOWNTOWN, role: "cashier" }] },
  "alpha.kitchen": { id: "u04", name: "Alpha Kitchen", locale: null, grants: [{ restaurantId: ALPHA, branchId: DOWNTOWN, role: "kitchen" }] },
  "alpha.auditor": { id: "u05", name: "Alpha Auditor", locale: null, grants: [{ restaurantId: ALPHA, branchId: null, role: "auditor" }] },
  "beta.cashier": { id: "u13", name: "Beta Cashier", locale: null, grants: [{ restaurantId: BETA, branchId: MALL, role: "cashier" }] },
  stranger: { id: "u99", name: null, locale: null, grants: [] },
};

/** What RLS returns for this user: own memberships, restaurants they belong to, branches they can access. */
function fakeRepository(userKey: keyof typeof USERS | null): StaffAccessRepository {
  const user = userKey === null ? null : USERS[userKey];
  const grants = user?.grants ?? [];
  const canSee = (branch: (typeof BRANCHES)[number]) =>
    grants.some((g) => g.restaurantId === branch.restaurantId && (g.branchId === null || g.branchId === branch.id));
  return {
    getSignedInUser: async () => (user ? { id: user.id, email: `${userKey}@example.test` } : null),
    getProfile: async () => (user ? { displayName: user.name, preferredLocale: user.locale } : null),
    listOwnMemberships: async () => grants,
    listRestaurants: async () => RESTAURANTS.filter((r) => grants.some((g) => g.restaurantId === r.id)),
    listBranches: async () => BRANCHES.filter(canSee),
  };
}

const branchIds = async (userKey: keyof typeof USERS) => (await loadStaffContext(fakeRepository(userKey)))?.branches.map((b) => b.id);

describe("FR-03 getStaffContext: who is signed in", () => {
  it("returns null when nobody is signed in (the page redirects to sign-in)", async () => {
    assert.equal(await loadStaffContext(fakeRepository(null)), null);
  });

  it("uses the profile's display name, falling back to the email when there is none", async () => {
    assert.equal((await loadStaffContext(fakeRepository("alpha.owner")))?.displayName, "Alpha Owner");
    assert.equal((await loadStaffContext(fakeRepository("stranger")))?.displayName, "stranger@example.test");
  });

  it("returns a saved preferred locale, and ignores a value that is not a supported locale", async () => {
    assert.equal((await loadStaffContext(fakeRepository("alpha.cashier")))?.preferredLocale, "ar");
    assert.equal((await loadStaffContext(fakeRepository("alpha.owner")))?.preferredLocale, null);
    const repository = { ...fakeRepository("alpha.owner"), getProfile: async () => ({ displayName: "X", preferredLocale: "fr" }) };
    assert.equal((await loadStaffContext(repository))?.preferredLocale, null);
  });
});

describe("FR-02 / AT-02 / AT-11 getStaffContext: accessible branches per seeded role", () => {
  it("owner, manager and auditor (restaurant-wide) see every branch of their own restaurant only", async () => {
    for (const user of ["alpha.owner", "alpha.manager", "alpha.auditor"] as const) {
      assert.deepEqual(await branchIds(user), [AIRPORT, DOWNTOWN], user);
    }
  });

  it("branch-scoped cashier and kitchen see only their own branch", async () => {
    assert.deepEqual(await branchIds("alpha.cashier"), [DOWNTOWN]);
    assert.deepEqual(await branchIds("alpha.kitchen"), [DOWNTOWN]);
    assert.deepEqual(await branchIds("beta.cashier"), [MALL]);
  });

  it("a user with no membership gets an empty context, not an error", async () => {
    const context = await loadStaffContext(fakeRepository("stranger"));
    assert.ok(context);
    assert.deepEqual(context.branches, []);
    assert.deepEqual(context.memberships, []);
  });

  it("each branch carries its restaurant name, the person's roles there and whether it is active", async () => {
    const context = await loadStaffContext(fakeRepository("alpha.owner"));
    const airport = context?.branches.find((b) => b.id === AIRPORT);
    assert.deepEqual(airport, { id: AIRPORT, name: "Alpha Airport", isActive: false, timeZone: "Asia/Amman", restaurantId: ALPHA, restaurantName: "Alpha Burgers", roles: ["owner"] });
  });

  it("ignores a branch row RLS should not have returned (defence in depth: the UI hint agrees with RLS)", async () => {
    const leaky = { ...fakeRepository("alpha.cashier"), listBranches: async () => BRANCHES };
    const context = await loadStaffContext(leaky);
    assert.deepEqual(context?.branches.map((b) => b.id), [DOWNTOWN]);
  });
});

describe("AT-11 findAccessibleBranch: one answer for 'not yours' and 'does not exist'", () => {
  it("finds a branch the person may access", async () => {
    const context = await loadStaffContext(fakeRepository("alpha.cashier"));
    assert.equal(context && findAccessibleBranch(context, DOWNTOWN)?.name, "Alpha Downtown");
  });

  it("unknown id, own-tenant branch outside the scope, other tenant's branch and a malformed id all give null", async () => {
    const context = await loadStaffContext(fakeRepository("alpha.cashier"));
    assert.ok(context);
    const answers = [UNKNOWN_BRANCH, AIRPORT, MALL, "not-a-uuid", "", undefined].map((id) => findAccessibleBranch(context, id));
    assert.deepEqual(answers, [null, null, null, null, null, null]);
  });
});
