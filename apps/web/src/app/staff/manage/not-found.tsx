/**
 * "Page not found" for every management page: the one answer for an unknown id, another tenant's restaurant or branch, and a
 * role that may not manage.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   AT-11 (no difference between "exists but not yours" and "does not exist"), FR-18 · slice 07b
 */
import Link from "next/link";
import { ACTION_LINK, STAFF_PATHS, StaffMessage } from "@/modules/staff-access";
import { translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

export default async function ManageNotFound() {
  const locale = await getRequestLocale();
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 text-start">
        <StaffMessage title={translate(locale, "staff.manage.notFound.title")} body={translate(locale, "staff.manage.notFound.body")}>
          <Link href={STAFF_PATHS.home} className={ACTION_LINK}>
            {translate(locale, "staff.notFound.back")}
          </Link>
        </StaffMessage>
      </main>
    </div>
  );
}
