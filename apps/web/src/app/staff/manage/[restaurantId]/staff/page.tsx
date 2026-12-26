/**
 * Staff list (/staff/manage/[restaurantId]/staff): the owner manages, a manager reads.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-03 (roles), FR-02, AT-11, FR-18 · slice 07b item 3
 * Thin page: list_staff() decides which rows a branch manager gets.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ManageHeader, StaffPanel, StaffShell, getManageService } from "@/modules/staff-access";
import { translate } from "@/modules/shared";
import { loadManagePage } from "../manage-page";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ restaurantId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { access, locale } = await loadManagePage(params);
  return { title: `${translate(locale, "staff.manage.staff")} - ${access.restaurantName}` };
}

export default async function ManageStaffPage({ params }: Props) {
  const { context, access, locale } = await loadManagePage(params);
  const staff = await getManageService().listStaff(access.restaurantId);
  if (staff.kind !== "ok") notFound();
  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      <ManageHeader locale={locale} access={access} current="staff" />
      <StaffPanel
        locale={locale}
        restaurantId={access.restaurantId}
        restaurantName={access.restaurantName}
        members={staff.value}
        branches={access.branches.map(({ id, name }) => ({ id, name }))}
        canManage={access.canManageStaff}
        ownEmail={context.user.email}
      />
    </StaffShell>
  );
}
