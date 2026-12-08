/**
 * Board UI hints: may this person add orders and move them on this board, and is the board inactive or read-only.
 *
 * Module:   staff-access
 * Serves:   AT-06 (role rule), FR-02 (branch-scoped staff on their own branch only), FR-03, FR-11 (read-only board for
 *           auditors, "This branch is inactive" banner) · slice 05 item 3
 *           · owner decision 2026-12-09 (slice 05b): an inactive branch keeps its status buttons, because
 *           transition_order() deliberately lets existing orders finish (migration 20261124100100); only adding is off
 * Protects: SECURITY: a HINT only (which controls to show). create_manual_order() and transition_order() check the
 *           role for real; if this file and the database disagree, the database wins and this file has a bug.
 */
import { can, type RoleGrant } from "../identity";
import type { AccessibleBranch, StaffContext } from "./staff-context";

export interface BoardAccess {
  /** Show the add-order field enabled (role allows it and the branch is active). */
  readonly canAddOrders: boolean;
  /** Show the status buttons (Start preparing, Mark ready, Mark collected, Cancel). */
  readonly canChangeStatus: boolean;
  /** Show the "This branch is inactive" banner (the add field is disabled). */
  readonly isInactive: boolean;
  /** Show the small "Read-only" label: the role may look but not change orders. */
  readonly isReadOnly: boolean;
}

/** The person's grants in the branch's restaurant, in the shape the permission matrix reads. */
function grantsFor(context: StaffContext, branch: AccessibleBranch): RoleGrant[] {
  return context.memberships
    .filter((membership) => membership.restaurantId === branch.restaurantId)
    .map(({ role, branchId }) => ({ role, branchId }));
}

/** The hints for one person on one branch's board. */
export function boardAccess(context: StaffContext, branch: AccessibleBranch): BoardAccess {
  const grants = grantsFor(context, branch);
  const canTransition = can(grants, "order.transition", branch.id);
  const canCreate = can(grants, "order.create", branch.id);
  return {
    // create_manual_order() refuses an inactive branch with PT422 (migration 20261124100100); transition_order() does not.
    canAddOrders: canCreate && branch.isActive,
    canChangeStatus: canTransition,
    isInactive: !branch.isActive,
    isReadOnly: !canTransition,
  };
}
