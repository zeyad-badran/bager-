/**
 * Permission matrix: which role may do what, and at which scope.
 *
 * Module:   identity
 * Serves:   FR-03 (roles and permissions), AT-02 / AT-11 (tenant isolation) · blueprint §8.3
 * Mirrors:  the RLS policies in migration 20261120100500 and the helper functions in
 *           20261120100300; the order rules mirror orders_member_select (20261123100200) and the role
 *           check inside create_manual_order() / transition_order() (20261123100300). Each rule names its source.
 *           Order rules: AT-06, slice 05 item 3 (owner decision 2026-11-21: every staff role except auditor).
 *
 * SECURITY: this file is a UI HINT (hide a button the person could not use anyway).
 *           It is NOT a security boundary. The database RLS policies and the server-side
 *           services decide for real; if this file and the policies ever disagree, the
 *           policies win and this file has a bug.
 */
import type { RoleGrant, StaffRole } from "./roles";

/** Actions that the tenancy and order tables support today. Delivery permissions join with their module. */
export const PERMISSIONS = [
  "restaurant.read",
  "restaurant.update",
  "branch.read",
  "branch.create",
  "branch.update",
  "branch.delete",
  "branchSettings.read",
  "branchSettings.update",
  "membership.read",
  "membership.manage",
  "audit.read",
  "order.read",
  "order.create",
  "order.transition",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * How a rule looks at the person's grants:
 *  - "member":          any grant at all counts (SQL: is_restaurant_member)
 *  - "restaurant-wide": only a grant with branchId = null counts (SQL: has_restaurant_role)
 *  - "branch":          a restaurant-wide grant OR one scoped to the target branch counts
 *                       (SQL: has_branch_role / can_access_branch)
 */
type Scope = "member" | "restaurant-wide" | "branch";

interface Rule {
  readonly scope: Scope;
  /** Roles that satisfy the rule; `"any"` means every role. */
  readonly roles: readonly StaffRole[] | "any";
}

const OWNER_MANAGER: readonly StaffRole[] = ["owner", "manager"];
/** Roles the order functions accept: every staff role except auditor (product owner, 2026-11-21). */
const ORDER_WRITERS: readonly StaffRole[] = ["owner", "manager", "cashier", "kitchen"];

const RULES: Readonly<Record<Permission, Rule>> = {
  // restaurants_member_select
  "restaurant.read": { scope: "member", roles: "any" },
  // restaurants_owner_update
  "restaurant.update": { scope: "restaurant-wide", roles: ["owner"] },
  // branches_member_select
  "branch.read": { scope: "branch", roles: "any" },
  // branches_manager_insert (a new branch has no scope yet, so it needs a restaurant-wide role)
  "branch.create": { scope: "restaurant-wide", roles: OWNER_MANAGER },
  // branches_manager_update
  "branch.update": { scope: "branch", roles: OWNER_MANAGER },
  // branches_owner_delete
  "branch.delete": { scope: "restaurant-wide", roles: ["owner"] },
  // branch_settings_member_select
  "branchSettings.read": { scope: "branch", roles: "any" },
  // branch_settings_manager_update
  "branchSettings.update": { scope: "branch", roles: OWNER_MANAGER },
  // memberships_self_or_manager_select (the "see your own row" half is not role based)
  "membership.read": { scope: "restaurant-wide", roles: OWNER_MANAGER },
  // memberships_owner_insert / _update / _delete
  "membership.manage": { scope: "restaurant-wide", roles: ["owner"] },
  // audit_logs_reader_select
  "audit.read": { scope: "restaurant-wide", roles: ["owner", "manager", "auditor"] },
  // orders_member_select (private.can_access_branch: any role, restaurant-wide or this branch)
  "order.read": { scope: "branch", roles: "any" },
  // create_manual_order(): private.has_branch_role(..., owner/manager/cashier/kitchen)
  "order.create": { scope: "branch", roles: ORDER_WRITERS },
  // transition_order(): the same role check, inside the row lock
  "order.transition": { scope: "branch", roles: ORDER_WRITERS },
};

function grantSatisfies(grant: RoleGrant, rule: Rule, targetBranchId: string | undefined): boolean {
  if (rule.roles !== "any" && !rule.roles.includes(grant.role)) return false;

  switch (rule.scope) {
    case "member":
      return true;
    case "restaurant-wide":
      return grant.branchId === null;
    case "branch":
      // A branch-scoped rule is meaningless without a branch, so deny rather than guess.
      if (targetBranchId === undefined) return grant.branchId === null;
      return grant.branchId === null || grant.branchId === targetBranchId;
  }
}

/**
 * May a person holding `grants` (all within ONE restaurant) perform `permission`?
 *
 * @param grants         the person's role grants for the restaurant being acted on
 * @param permission     the action
 * @param targetBranchId the branch acted on; required for branch-scoped actions to allow
 *                       branch-limited staff (omit it and only restaurant-wide grants pass)
 */
export function can(
  grants: readonly RoleGrant[],
  permission: Permission,
  targetBranchId?: string,
): boolean {
  const rule = RULES[permission];
  return grants.some((grant) => grantSatisfies(grant, rule, targetBranchId));
}
