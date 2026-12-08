/**
 * Tests for the board's UI hints: who sees a read-only board, and why.
 *
 * Module:   staff-access
 * Serves:   AT-06 (role rule as a UI hint: every staff role except auditor may change orders), AT-05, FR-03, FR-02
 *           (branch-scoped staff on their own branch only), FR-11 (inactive branch banner) · slice 05 item 3
 *           ("Auditors see the board read-only", "Inactive branch"), Acceptance ("the UI hints for every role")
 *
 * SECURITY: these are hints. create_manual_order() and transition_order() decide for real (migration 20261123100300).
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { StaffRole } from "../identity";
import { boardAccess } from "./board-access";
import type { AccessibleBranch, StaffContext } from "./staff-context";

const ALPHA = "10000000-0000-4000-8000-000000000001";
const DOWNTOWN = "20000000-0000-4000-8000-000000000001";
const AIRPORT = "20000000-0000-4000-8000-000000000002";

const branch = (id: string, isActive = true): AccessibleBranch => ({
  id,
  name: id === DOWNTOWN ? "Alpha Downtown" : "Alpha Airport",
  isActive,
  timeZone: "Asia/Amman",
  restaurantId: ALPHA,
  restaurantName: "Alpha Burgers",
  roles: [],
});

function contextWith(role: StaffRole, branchId: string | null): StaffContext {
  return {
    user: { id: "u", email: "u@example.test" },
    displayName: "U",
    preferredLocale: null,
    memberships: [{ restaurantId: ALPHA, branchId, role, restaurantName: "Alpha Burgers" }],
    branches: [branch(DOWNTOWN), branch(AIRPORT)],
  };
}

describe("AT-06 board hints for every role", () => {
  it("owner, manager, cashier and kitchen may change orders; the auditor sees a read-only board", () => {
    for (const role of ["owner", "manager", "cashier", "kitchen"] as const) {
      assert.deepEqual(boardAccess(contextWith(role, null), branch(DOWNTOWN)), { canChangeOrders: true, readOnlyReason: null }, role);
      assert.deepEqual(boardAccess(contextWith(role, DOWNTOWN), branch(DOWNTOWN)), { canChangeOrders: true, readOnlyReason: null }, `${role} (branch)`);
    }
    assert.deepEqual(boardAccess(contextWith("auditor", null), branch(DOWNTOWN)), { canChangeOrders: false, readOnlyReason: "role" });
  });

  it("FR-02 a branch-scoped role counts only on its own branch", () => {
    assert.equal(boardAccess(contextWith("cashier", DOWNTOWN), branch(AIRPORT)).canChangeOrders, false);
  });

  it("an inactive branch is read-only for everyone, with its own reason (the banner)", () => {
    assert.deepEqual(boardAccess(contextWith("owner", null), branch(DOWNTOWN, false)), { canChangeOrders: false, readOnlyReason: "inactive" });
    assert.deepEqual(boardAccess(contextWith("auditor", null), branch(DOWNTOWN, false)), { canChangeOrders: false, readOnlyReason: "inactive" });
  });

  it("memberships in another restaurant never count", () => {
    const other: StaffContext = {
      ...contextWith("owner", null),
      memberships: [{ restaurantId: "10000000-0000-4000-8000-000000000002", branchId: null, role: "owner", restaurantName: "Beta Cafe" }],
    };
    assert.equal(boardAccess(other, branch(DOWNTOWN)).canChangeOrders, false);
  });
});
