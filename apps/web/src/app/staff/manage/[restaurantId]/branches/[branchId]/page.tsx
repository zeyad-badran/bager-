/**
 * Edit a branch (/staff/manage/[restaurantId]/branches/[branchId]).
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-02 (branch management), AT-11, FR-18 · slice 07b item 2
 */
import type { Metadata } from "next";
import Link from "next/link";
import { ACTION_LINK, BranchForm, MANAGE_PATHS, ManageHeader, StaffShell, timeZoneGroups } from "@/modules/staff-access";
import { formatMessage, translate } from "@/modules/shared";
import { loadManagedBranch } from "../../manage-page";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ restaurantId: string; branchId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { branch, locale } = await loadManagedBranch(params);
  return { title: formatMessage(locale, "staff.branch.editTitle", { branch: branch.name }) };
}

export default async function EditBranchPage({ params }: Props) {
  const { context, access, locale, branch } = await loadManagedBranch(params);
  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      <ManageHeader locale={locale} access={access} current="branches" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">{formatMessage(locale, "staff.branch.editTitle", { branch: branch.name })}</h1>
        <Link href={MANAGE_PATHS.branchQr(access.restaurantId, branch.id)} className={ACTION_LINK}>
          {translate(locale, "staff.branch.qr")}
        </Link>
      </div>
      <BranchForm locale={locale} restaurantId={access.restaurantId} branchId={branch.id} initial={branch} timeZones={timeZoneGroups(branch.timeZone)} />
    </StaffShell>
  );
}
