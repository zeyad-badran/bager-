/**
 * "Branch not found" for /staff/[branchId]: the one answer for an unknown id and for a branch the person may not access.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   AT-11 (no difference between "exists but not yours" and "does not exist"), FR-02, FR-18 · slice 04 item 2
 */
import Link from "next/link";
import { STAFF_PATHS, StaffMessage } from "@/modules/staff-access";
import { translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

export default async function StaffBranchNotFound() {
  const locale = await getRequestLocale();
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 text-start">
        <StaffMessage title={translate(locale, "staff.notFound.title")} body={translate(locale, "staff.notFound.body")}>
          <Link
            href={STAFF_PATHS.home}
            className="mt-2 inline-flex min-h-11 w-fit items-center rounded-lg border-2 border-slate-300 px-4 font-semibold text-slate-800 hover:border-slate-500 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            {translate(locale, "staff.notFound.back")}
          </Link>
        </StaffMessage>
      </main>
    </div>
  );
}
