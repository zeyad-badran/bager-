/**
 * Server actions of the management screens (thin): parse the form, call the management service, answer the form.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01 (create the restaurant), FR-02 (branches), FR-03 (staff), AT-11 · slice 07b items 1 to 3
 * Protects: SECURITY: ids come from the browser and are only ever compared with the person's own access by the service
 *           (manage-service.ts), which checks the role before anything is written. Next.js checks the Origin of server
 *           action posts, so another site cannot send these forms.
 */
"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getManageService, getStaffContext } from "../runtime";
import { STAFF_PATHS } from "../staff-route-rule";
import { outcomeOf } from "./action-result";
import { parseBranchForm, parseRestaurantName } from "./branch-form";
import { formError, formSuccess, type FieldError, type FormState } from "./form-result";
import { manageAccess } from "./manage-access";
import { MANAGE_PATHS } from "./manage-paths";
import { parseAddStaffForm, parseRoleForm } from "./staff-form";

const fieldError = ({ messageKey, field }: FieldError): FormState => formError(messageKey, field);

/** Every staff page may show a changed name, branch or role: drop the browser's copies of them. */
const refreshStaffPages = () => revalidatePath(STAFF_PATHS.home, "layout");

/** After changing a role: a person who just gave up their own access goes home instead of to a "not found" page. */
async function leaveIfAccessEnded(restaurantId: string): Promise<void> {
  const context = await getStaffContext();
  if (context === null || manageAccess(context, restaurantId) === null) redirect(STAFF_PATHS.home);
}

export async function createRestaurantAction(form: FormData): Promise<FormState> {
  const parsed = parseRestaurantName(form);
  if (!parsed.ok) return fieldError(parsed);
  const outcome = await outcomeOf("create_restaurant", () => getManageService().createRestaurant(parsed.name));
  if (outcome.kind === "signed-out") redirect(STAFF_PATHS.signIn);
  if (outcome.kind === "failed") {
    // The one "not allowed" of create_restaurant(): no open invitation (never invited, withdrawn or already used).
    return outcome.state.messageKey === "staff.manage.error.notAllowed" ? formError("staff.setup.notInvited") : outcome.state;
  }
  refreshStaffPages();
  redirect(MANAGE_PATHS.newBranch(outcome.value));
}

export async function createBranchAction(restaurantId: string, form: FormData): Promise<FormState> {
  const parsed = parseBranchForm(form);
  if (!parsed.ok) return fieldError(parsed);
  const outcome = await outcomeOf("create_branch", () => getManageService().createBranch(restaurantId, parsed.input));
  if (outcome.kind === "signed-out") redirect(STAFF_PATHS.signIn);
  if (outcome.kind === "failed") return outcome.state;
  refreshStaffPages();
  const { branchId, isFirst } = outcome.value;
  redirect(isFirst ? MANAGE_PATHS.firstSteps(restaurantId, branchId) : MANAGE_PATHS.restaurant(restaurantId));
}

export async function updateBranchAction(restaurantId: string, branchId: string, form: FormData): Promise<FormState> {
  const parsed = parseBranchForm(form);
  if (!parsed.ok) return fieldError(parsed);
  const outcome = await outcomeOf("update_branch", () => getManageService().updateBranch(restaurantId, branchId, parsed.input));
  if (outcome.kind === "signed-out") redirect(STAFF_PATHS.signIn);
  if (outcome.kind === "failed") return outcome.state;
  refreshStaffPages();
  return formSuccess("staff.branch.saved");
}

export async function addStaffAction(restaurantId: string, form: FormData): Promise<FormState> {
  const parsed = parseAddStaffForm(form);
  if (!parsed.ok) return fieldError(parsed);
  const { email } = parsed.input;
  const outcome = await outcomeOf("add_staff", () => getManageService().addStaff(restaurantId, parsed.input));
  if (outcome.kind === "signed-out") redirect(STAFF_PATHS.signIn);
  if (outcome.kind === "failed") return outcome.state;
  if (outcome.value === "no_account") return formError("staff.team.noAccount", "email", { email });
  if (outcome.value === "already_member") return formError("staff.team.alreadyMember", "email", { email });
  refreshStaffPages();
  return formSuccess("staff.team.added", { email });
}

/** @param email only names the person in the message; the membership id decides which role changes. */
export async function changeStaffAction(restaurantId: string, membershipId: string, email: string, form: FormData): Promise<FormState> {
  const parsed = parseRoleForm(form);
  if (!parsed.ok) return fieldError(parsed);
  const outcome = await outcomeOf("change_staff", () => getManageService().changeStaff(restaurantId, membershipId, parsed.input));
  if (outcome.kind === "signed-out") redirect(STAFF_PATHS.signIn);
  if (outcome.kind === "failed") return outcome.state;
  refreshStaffPages();
  await leaveIfAccessEnded(restaurantId);
  return formSuccess("staff.team.changed", { email });
}

/** @param email only names the person in the message; the membership id decides which role ends. */
export async function removeStaffAction(restaurantId: string, membershipId: string, email: string): Promise<FormState> {
  const outcome = await outcomeOf("remove_staff", () => getManageService().removeStaff(restaurantId, membershipId));
  if (outcome.kind === "signed-out") redirect(STAFF_PATHS.signIn);
  if (outcome.kind === "failed") return outcome.state;
  refreshStaffPages();
  await leaveIfAccessEnded(restaurantId);
  return formSuccess("staff.team.removed", { email });
}
