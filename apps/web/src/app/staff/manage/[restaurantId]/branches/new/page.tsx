/**
 * Add a branch (/staff/manage/[restaurantId]/branches/new).
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-02 (branch management), AT-11, FR-18 · slice 07b item 2 (time zone default Asia/Amman)
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BranchForm, DEFAULT_TIME_ZONE, ManageHeader, StaffShell, timeZoneGroups } from "@/modules/staff-access";
import { translate } from "@/modules/shared";
import { loadManagePage } from "../../manage-page";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ restaurantId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: translate((await loadManagePage(params)).locale, "staff.branch.addTitle") };
}

export default async function NewBranchPage({ params }: Props) {
  const { context, access, locale } = await loadManagePage(params);
  if (!access.canAddBranch) notFound();
  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      <ManageHeader locale={locale} access={access} current="branches" />
      <h1 className="text-3xl font-bold tracking-tight">{translate(locale, "staff.branch.addTitle")}</h1>
      <BranchForm
        locale={locale}
        restaurantId={access.restaurantId}
        branchId={null}
        initial={{ name: "", displayName: null, timeZone: DEFAULT_TIME_ZONE, locale, isActive: true }}
        timeZones={timeZoneGroups(DEFAULT_TIME_ZONE)}
      />
    </StaffShell>
  );
}
