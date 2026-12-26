/**
 * Staff home (/staff): create the restaurant (invited), the branch picker, straight to the only branch, or a clear message.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-02 (branch-scoped access in the UI), FR-03, AT-11 · slice 04 item 2 · FR-01 slice 07b item 1 (first sign-in)
 * Thin page: getStaffContext() reads under the user's own session, so RLS decides which branches appear.
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  BranchPicker,
  CreateRestaurantForm,
  MANAGE_PATHS,
  STAFF_PATHS,
  StaffMessage,
  StaffShell,
  getManageRepository,
  getStaffContext,
  manageableRestaurants,
  type StaffContext,
} from "@/modules/staff-access";
import { formatMessage, translate, type Locale } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const [context, locale] = await Promise.all([getStaffContext(), getRequestLocale()]);
  return { title: translate(locale, context?.memberships.length === 0 ? "app.name" : "staff.picker.title") };
}

/** Signed in, but no branch to open: which of the three reasons is it? */
async function NothingToOpen({ context, locale }: { context: StaffContext; locale: Locale }) {
  const [membership] = context.memberships;
  if (membership) {
    const body = formatMessage(locale, "staff.noBranches.body", { restaurant: membership.restaurantName });
    return <StaffMessage title={translate(locale, "staff.noBranches.title")} body={body} />;
  }
  if (await (await getManageRepository()).canCreateRestaurant()) return <CreateRestaurantForm locale={locale} />;
  const body = formatMessage(locale, "staff.noAccess.body", { account: context.user.email ?? context.displayName });
  return <StaffMessage title={translate(locale, "staff.noAccess.title")} body={body} />;
}

export default async function StaffHomePage() {
  const [context, locale] = await Promise.all([getStaffContext(), getRequestLocale()]);
  if (context === null) redirect(STAFF_PATHS.signIn);
  const manageable = manageableRestaurants(context);
  const [onlyBranch] = context.branches;
  const [onlyManaged] = manageable;
  // One branch: straight to its board, unless that would hide another restaurant this person manages.
  if (context.branches.length === 1 && onlyBranch && manageable.every(({ id }) => id === onlyBranch.restaurantId)) redirect(`/staff/${onlyBranch.id}`);
  if (context.branches.length === 0 && manageable.length === 1 && onlyManaged) redirect(MANAGE_PATHS.restaurant(onlyManaged.id));

  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      {context.branches.length === 0 && manageable.length === 0 ? (
        <NothingToOpen context={context} locale={locale} />
      ) : (
        <BranchPicker locale={locale} branches={context.branches} manageable={manageable} />
      )}
    </StaffShell>
  );
}
