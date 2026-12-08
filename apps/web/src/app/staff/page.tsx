/**
 * Staff home (/staff): the branch picker, or straight to the only branch, or "no access".
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-02 (branch-scoped access in the UI), FR-03, AT-11 · slice 04 item 2
 * Thin page: getStaffContext() reads under the user's own session, so RLS decides which branches appear.
 */
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BranchPicker, STAFF_PATHS, StaffMessage, StaffShell, getStaffContext } from "@/modules/staff-access";
import { translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: translate(await getRequestLocale(), "staff.picker.title") };
}

export default async function StaffHomePage() {
  const [context, locale] = await Promise.all([getStaffContext(), getRequestLocale()]);
  if (context === null) redirect(STAFF_PATHS.signIn);
  const [onlyBranch] = context.branches;
  if (context.branches.length === 1 && onlyBranch) redirect(`/staff/${onlyBranch.id}`);

  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      {context.branches.length === 0 ? (
        <StaffMessage title={translate(locale, "staff.noAccess.title")} body={translate(locale, "staff.noAccess.body")} />
      ) : (
        <BranchPicker locale={locale} branches={context.branches} />
      )}
    </StaffShell>
  );
}
