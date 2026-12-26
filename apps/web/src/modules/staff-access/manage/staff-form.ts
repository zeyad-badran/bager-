/**
 * Add-staff and change-role form rules.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03 (roles), FR-02 (branch-scoped staff) · slice 07b item 3
 * Protects: SECURITY: where a role applies must be chosen. A missing choice is an error, never "the whole restaurant"
 *           (add_staff_member() has no default for the branch for the same reason).
 */
import { isStaffRole, type StaffRole } from "../../identity";
import { fieldText, type FieldError, type FormLike } from "./form-result";
import { SIGN_IN_LIMITS } from "../sign-in";
import { isUuid } from "./uuid";

/** Value of the "where" field for a role in every branch. */
export const WHOLE_RESTAURANT = "restaurant";

export interface RoleInput {
  readonly role: StaffRole;
  /** null = the whole restaurant. */
  readonly branchId: string | null;
}

export interface AddStaffInput extends RoleInput {
  readonly email: string;
}

/** Something before and after one "@", with a dot in the domain. Whether the account exists is the database's answer. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseRoleForm(form: FormLike): { ok: true; input: RoleInput } | FieldError {
  const role = form.get("role");
  if (!isStaffRole(role)) return { ok: false, field: "role", messageKey: "staff.manage.error.role" };
  // memberships_owner_is_restaurant_wide: an owner is never tied to one branch.
  if (role === "owner") return { ok: true, input: { role, branchId: null } };
  const scope = fieldText(form, "scope");
  if (scope === WHOLE_RESTAURANT) return { ok: true, input: { role, branchId: null } };
  if (!isUuid(scope)) return { ok: false, field: "scope", messageKey: "staff.manage.error.scope" };
  return { ok: true, input: { role, branchId: scope } };
}

export function parseAddStaffForm(form: FormLike): { ok: true; input: AddStaffInput } | FieldError {
  const email = fieldText(form, "email").trim();
  if (email.length > SIGN_IN_LIMITS.emailMaxLength || !EMAIL_SHAPE.test(email)) {
    return { ok: false, field: "email", messageKey: "staff.manage.error.email" };
  }
  const role = parseRoleForm(form);
  return role.ok ? { ok: true, input: { email, ...role.input } } : role;
}
