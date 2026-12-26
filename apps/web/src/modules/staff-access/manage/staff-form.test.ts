/**
 * Staff form rules: email, role, and an explicit choice of where the role applies.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03 (roles), FR-02 (branch-scoped staff) · slice 07b item 3
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { WHOLE_RESTAURANT, parseAddStaffForm, parseRoleForm } from "./staff-form";

const BRANCH = "20000000-0000-4000-8000-000000000001";
const form = (values: Record<string, string>) => new Map(Object.entries(values));

describe("FR-03 staff form", () => {
  it("reads email, role and branch", () => {
    assert.deepEqual(parseAddStaffForm(form({ email: " New@Example.test ", role: "cashier", scope: BRANCH })), {
      ok: true,
      input: { email: "New@Example.test", role: "cashier", branchId: BRANCH },
    });
  });

  it("SECURITY: a missing place is an error, never a silent role for the whole restaurant", () => {
    const missing = parseRoleForm(form({ role: "cashier" }));
    assert.equal(missing.ok ? null : missing.field, "scope");
    assert.equal(parseRoleForm(form({ role: "cashier", scope: "all branches" })).ok, false);
    assert.deepEqual(parseRoleForm(form({ role: "cashier", scope: WHOLE_RESTAURANT })), { ok: true, input: { role: "cashier", branchId: null } });
  });

  it("an owner is always restaurant-wide, whatever the place field says", () => {
    assert.deepEqual(parseRoleForm(form({ role: "owner", scope: BRANCH })), { ok: true, input: { role: "owner", branchId: null } });
    assert.deepEqual(parseRoleForm(form({ role: "owner" })), { ok: true, input: { role: "owner", branchId: null } });
  });

  it("refuses an unknown role and something that is not an email, naming the field", () => {
    const role = parseRoleForm(form({ role: "boss", scope: WHOLE_RESTAURANT }));
    assert.equal(role.ok ? null : role.field, "role");
    for (const email of ["", "  ", "not-an-email", "a@", "@b", "x".repeat(250) + "@b.co"]) {
      const result = parseAddStaffForm(form({ email, role: "cashier", scope: BRANCH }));
      assert.equal(result.ok ? null : result.field, "email", email);
    }
  });
});
