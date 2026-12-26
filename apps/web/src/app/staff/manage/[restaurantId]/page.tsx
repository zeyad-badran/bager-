/**
 * Restaurant management home (/staff/manage/[restaurantId]): the branches, and the next steps after the first one.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-01, FR-02, AT-11, FR-18 · slice 07b items 2 and 6
 */
import type { Metadata } from "next";
import { BranchList, ManageHeader, NextSteps, StaffShell, getManageRepository } from "@/modules/staff-access";
import { loadManagePage } from "./manage-page";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ restaurantId: string }>; searchParams: Promise<{ first?: string | string[] }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await loadManagePage(params)).access.restaurantName };
}

export default async function ManageRestaurantPage({ params, searchParams }: Props) {
  const [{ context, access, locale }, { first }] = await Promise.all([loadManagePage(params), searchParams]);
  const all = await (await getManageRepository()).listBranches(access.restaurantId);
  // A branch manager may SEE other branches (another role there) but manages only these.
  const branches = all.filter(({ id }) => access.branches.some((branch) => branch.id === id));
  const firstBranch = access.branches.find(({ id }) => id === first);
  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      <ManageHeader locale={locale} access={access} current="branches" />
      {firstBranch ? <NextSteps locale={locale} access={access} branch={firstBranch} /> : null}
      <BranchList locale={locale} access={access} branches={branches} />
    </StaffShell>
  );
}
