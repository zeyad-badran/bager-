/**
 * Branch board page (/staff/[branchId]): the queue board for one branch (replaces slice 04's placeholder).
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-11 (staff queue board), FR-02, FR-03, AT-11 (a branch you may not access looks exactly like one that does
 *           not exist), FR-18 (staff locale, branch time zone) · slice 04 item 2, slice 05 item 3
 * Thin page: the board service reads under the user's own session (RLS) and decides "not found"; the page only
 * renders. The first board comes with the page, so the client starts with real data and the server's poll interval.
 */
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { BoardHeader, QueueBoard, STAFF_PATHS, StaffShell, boardAccess, findAccessibleBranch, getBoardService, getStaffContext, manageAccess } from "@/modules/staff-access";
import { translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ branchId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ branchId }, context, locale] = await Promise.all([params, getStaffContext(), getRequestLocale()]);
  const branch = context && findAccessibleBranch(context, branchId);
  return { title: branch ? branch.name : translate(locale, "staff.notFound.title") };
}

export default async function StaffBranchPage({ params }: Props) {
  const [{ branchId }, locale] = await Promise.all([params, getRequestLocale()]);
  const read = await getBoardService().read(branchId);
  if (read.kind === "signed-out") redirect(STAFF_PATHS.signIn);
  if (read.kind === "not-found") notFound();
  const { context, branch, body, etag } = read;

  return (
    <StaffShell locale={locale} displayName={context.displayName} width="wide">
      <BoardHeader locale={locale} branch={branch} hasOtherBranches={context.branches.length > 1} canManage={manageAccess(context, branch.restaurantId) !== null} />
      <QueueBoard
        locale={locale}
        branchId={branch.id}
        timeZone={branch.timeZone}
        initial={body}
        initialEtag={etag}
        renderedAt={new Date().toISOString()}
        access={boardAccess(context, branch)}
      />
    </StaffShell>
  );
}
