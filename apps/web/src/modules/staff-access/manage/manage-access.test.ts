/**
 * Who sees which management screens (UI and server check; RLS decides again).
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02, FR-03, AT-02, AT-11 · slice 07b items 2 and 3
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { StaffRole } from "../../identity";
import type { StaffContext } from "../staff-context";
import { manageAccess, manageableRestaurants } from "./manage-access";

const A = "10000000-0000-4000-8000-000000000001";
const B = "10000000-0000-4000-8000-000000000002";
const branch = (id: string, restaurantId: string) => ({ id, restaurantId, name: id, isActive: true, timeZone: "UTC", restaurantName: restaurantId === A ? "Alpha" : "Beta", roles: [] });
const context = (memberships: [string, string | null, StaffRole][]): StaffContext => ({
  user: { id: "u", email: "u@example.test" },
  displayName: "U",
  preferredLocale: null,
  memberships: memberships.map(([restaurantId, branchId, role]) => ({ restaurantId, branchId, role, restaurantName: restaurantId === A ? "Alpha" : "Beta" })),
  branches: [branch("a1", A), branch("a2", A), branch("b1", B)].filter((b) => memberships.some(([r, id]) => r === b.restaurantId && (id === null || id === b.id))),
});

describe("FR-03 management access", () => {
  it("owner: every branch, may add branches and manage staff", () => {
    const access = manageAccess(context([[A, null, "owner"]]), A);
    assert.deepEqual(access && { ...access, branches: access.branches.map((b) => b.id) }, { restaurantId: A, restaurantName: "Alpha", canAddBranch: true, canManageStaff: true, branches: ["a1", "a2"] });
  });

  it("restaurant-wide manager: branches yes, staff read-only", () => {
    const access = manageAccess(context([[A, null, "manager"]]), A);
    assert.equal(access?.canAddBranch, true);
    assert.equal(access?.canManageStaff, false);
  });

  it("branch manager: only their branch, no new branches; a cashier role elsewhere adds nothing", () => {
    const access = manageAccess(context([[A, "a1", "manager"], [A, "a2", "cashier"]]), A);
    assert.deepEqual(access?.branches.map((b) => b.id), ["a1"]);
    assert.equal(access?.canAddBranch, false);
    assert.equal(access?.canManageStaff, false);
  });

  it("AT-11 cashier, kitchen, auditor, another tenant's owner and a made-up id get the same null", () => {
    for (const role of ["cashier", "kitchen", "auditor"] as const) assert.equal(manageAccess(context([[A, null, role]]), A), null);
    assert.equal(manageAccess(context([[B, null, "owner"]]), A), null);
    assert.equal(manageAccess(context([[A, null, "owner"]]), "nope"), null);
  });

  it("AT-02 lists each manageable restaurant once", () => {
    assert.deepEqual(manageableRestaurants(context([[B, null, "owner"], [A, "a1", "manager"], [A, "a2", "manager"]])), [{ id: A, name: "Alpha" }, { id: B, name: "Beta" }]);
    assert.deepEqual(manageableRestaurants(context([[A, null, "cashier"]])), []);
  });
});
