/**
 * Change my password (/staff/password), for every signed-in account, also one without a restaurant yet.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-03 (staff authenticate), FR-18 · slice 07b item 4
 */
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { PasswordForm, STAFF_PATHS, StaffShell, getStaffContext } from "@/modules/staff-access";
import { translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: translate(await getRequestLocale(), "staff.password.title") };
}

export default async function StaffPasswordPage() {
  const [context, locale] = await Promise.all([getStaffContext(), getRequestLocale()]);
  if (context === null) redirect(STAFF_PATHS.signIn);
  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      <h1 className="text-3xl font-bold tracking-tight">{translate(locale, "staff.password.title")}</h1>
      <PasswordForm locale={locale} email={context.user.email ?? ""} />
      {context.branches.length > 0 ? (
        <Link href={STAFF_PATHS.home} className="w-fit rounded font-semibold text-teal-800 underline underline-offset-4 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700">
          {translate(locale, "staff.manage.back")}
        </Link>
      ) : null}
    </StaffShell>
  );
}
