/**
 * Who may open the management screens of a restaurant, and what they may do there.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02 (managers edit the branches they manage), FR-03 (only the owner manages staff), AT-02, AT-11 · slice 07b
 * Protects: SECURITY: used by the service before every write. The rules mirror the RLS policies through the permission
 *           matrix (identity/permissions.ts); RLS checks again. Everyone without a manager or owner role, and every
 *           unknown or other-tenant id, gets the same null.
 */
import { can } from "../../identity";
import type { AccessibleBranch, StaffContext } from "../staff-context";

export interface ManageAccess {
  readonly restaurantId: string;
  readonly restaurantName: string;
  readonly canAddBranch: boolean;
  /** Add, change and remove staff: owner only. Everyone with access may see the staff list. */
  readonly canManageStaff: boolean;
  /** The branches this person may edit and print the QR for. */
  readonly branches: readonly AccessibleBranch[];
}

export function manageAccess(context: StaffContext, restaurantId: string): ManageAccess | null {
  const memberships = context.memberships.filter((m) => m.restaurantId === restaurantId);
  const managing = memberships.find((m) => m.role === "owner" || m.role === "manager");
  if (!managing) return null;
  return {
    restaurantId,
    restaurantName: managing.restaurantName,
    canAddBranch: can(memberships, "branch.create"),
    canManageStaff: can(memberships, "membership.manage"),
    branches: context.branches.filter((b) => b.restaurantId === restaurantId && can(memberships, "branch.update", b.id)),
  };
}

/** The restaurants with a "Manage" link for this person, by name. */
export function manageableRestaurants(context: StaffContext): { readonly id: string; readonly name: string }[] {
  const ids = [...new Set(context.memberships.map((m) => m.restaurantId))];
  return ids
    .map((id) => manageAccess(context, id))
    .filter((access) => access !== null)
    .map(({ restaurantId, restaurantName }) => ({ id: restaurantId, name: restaurantName }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
