/**
 * Branch page (/staff/[branchId]): a placeholder in slice 04 ("Signed in as … at …, role …"); slice 05 puts the
 * order board here.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-02, FR-03, AT-11 (a branch you may not access looks exactly like one that does not exist) · slice 04 item 2
 * Thin page: findAccessibleBranch works on rows RLS already filtered; anything else is notFound().
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { STAFF_PATHS, StaffShell, findAccessibleBranch, getStaffContext, roleLabel } from "@/modules/staff-access";
import { formatMessage, translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ branchId: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ branchId }, context, locale] = await Promise.all([params, getStaffContext(), getRequestLocale()]);
  const branch = context && findAccessibleBranch(context, branchId);
  return { title: branch ? branch.name : translate(locale, "staff.notFound.title") };
}

export default async function StaffBranchPage({ params }: Props) {
  const [{ branchId }, context, locale] = await Promise.all([params, getStaffContext(), getRequestLocale()]);
  if (context === null) redirect(STAFF_PATHS.signIn);
  const branch = findAccessibleBranch(context, branchId);
  if (branch === null) notFound();

  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      <section className="flex max-w-prose flex-col gap-3" data-testid="branch-placeholder">
        <p className="text-lg text-slate-600">{branch.restaurantName}</p>
        <h1 className="text-4xl font-bold tracking-tight">{branch.name}</h1>
        <p className="text-lg">
          {formatMessage(locale, "staff.placeholder.body", {
            name: context.displayName,
            branch: branch.name,
            restaurant: branch.restaurantName,
            role: branch.roles.map((role) => roleLabel(locale, role)).join(", "),
          })}
        </p>
        <p className="text-slate-600">{translate(locale, "staff.placeholder.next")}</p>
        {context.branches.length > 1 ? (
          <Link
            href={STAFF_PATHS.home}
            className="mt-2 inline-flex min-h-11 w-fit items-center rounded-lg border-2 border-slate-300 px-4 font-semibold text-slate-800 hover:border-slate-500 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            {translate(locale, "staff.placeholder.change")}
          </Link>
        ) : null}
      </section>
    </StaffShell>
  );
}
