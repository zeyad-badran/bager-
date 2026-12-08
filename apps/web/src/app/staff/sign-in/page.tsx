/**
 * Staff sign-in page (/staff/sign-in): email and password, no sign-up and no password reset.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-03 (staff authenticate), FR-18 · slice 04 items 1 and 4 ("Ask the restaurant owner for access")
 * Thin page: the form posts to the staff-access sign-in action. A signed-in visitor is sent on to /staff by proxy.ts.
 */
import type { Metadata } from "next";
import { SignInForm } from "@/modules/staff-access";
import { translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return { title: translate(await getRequestLocale(), "staff.signIn.title") };
}

export default async function StaffSignInPage() {
  const locale = await getRequestLocale();
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <main className="mx-auto flex w-full max-w-sm flex-col gap-8 px-4 py-12 text-start sm:py-20">
        <p className="text-base font-bold tracking-tight text-teal-800">{translate(locale, "app.name")}</p>
        <h1 className="text-4xl font-bold tracking-tight">{translate(locale, "staff.signIn.title")}</h1>
        <SignInForm locale={locale} />
        <p className="border-t border-slate-200 pt-5 text-base text-slate-600">{translate(locale, "staff.signIn.askOwner")}</p>
      </main>
    </div>
  );
}
