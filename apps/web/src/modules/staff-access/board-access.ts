/**
 * Board UI hints: may this person change orders on this board, and if not, why (role or inactive branch).
 *
 * Module:   staff-access
 * Serves:   AT-06 (role rule), FR-02 (branch-scoped staff on their own branch only), FR-03, FR-11 (read-only board for
 *           auditors, "This branch is inactive" banner) · slice 05 item 3
 * Protects: SECURITY: a HINT only (which controls to show). create_manual_order() and transition_order() check the
 *           role for real; if this file and the database disagree, the database wins and this file has a bug.
 */
import { can, type RoleGrant } from "../identity";
import type { AccessibleBranch, StaffContext } from "./staff-context";

export interface BoardAccess {
  /** Show the add field and the action buttons (next slice). */
  readonly canChangeOrders: boolean;
  /** Why the board is read-only: "inactive" shows the banner, "role" the small "Read-only" label. */
  readonly readOnlyReason: "inactive" | "role" | null;
}

/** The person's grants in the branch's restaurant, in the shape the permission matrix reads. */
function grantsFor(context: StaffContext, branch: AccessibleBranch): RoleGrant[] {
  return context.memberships
    .filter((membership) => membership.restaurantId === branch.restaurantId)
    .map(({ role, branchId }) => ({ role, branchId }));
}

/** Inactive wins over the role: the banner explains more than "Read-only" would. */
export function boardAccess(context: StaffContext, branch: AccessibleBranch): BoardAccess {
  if (!branch.isActive) return { canChangeOrders: false, readOnlyReason: "inactive" };
  const grants = grantsFor(context, branch);
  const canChange = can(grants, "order.create", branch.id) && can(grants, "order.transition", branch.id);
  return { canChangeOrders: canChange, readOnlyReason: canChange ? null : "role" };
}
