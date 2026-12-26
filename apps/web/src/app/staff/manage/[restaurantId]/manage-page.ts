/**
 * What every management page does first: the signed-in person and their access to this restaurant, or away.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-02, FR-03, AT-11 (unknown, other-tenant and not-a-manager all end on the same "not found") · slice 07b
 */
import { notFound, redirect } from "next/navigation";
import { STAFF_PATHS, getManageRepository, getStaffContext, manageAccess } from "@/modules/staff-access";
import { getRequestLocale } from "@/lib/request-locale";

export async function loadManagePage(params: Promise<{ restaurantId: string }>) {
  const [{ restaurantId }, context, locale] = await Promise.all([params, getStaffContext(), getRequestLocale()]);
  if (context === null) redirect(STAFF_PATHS.signIn);
  const access = manageAccess(context, restaurantId);
  if (access === null) notFound();
  return { context, access, locale };
}

/** The same for a page about one branch, with the branch's full details. */
export async function loadManagedBranch(params: Promise<{ restaurantId: string; branchId: string }>) {
  const [{ branchId }, page] = await Promise.all([params, loadManagePage(params)]);
  if (!page.access.branches.some((branch) => branch.id === branchId)) notFound();
  const branches = await (await getManageRepository()).listBranches(page.access.restaurantId);
  const branch = branches.find(({ id }) => id === branchId);
  if (branch === undefined) notFound();
  return { ...page, branch };
}
