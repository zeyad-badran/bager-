/**
 * Frame for signed-in staff pages: who is signed in, a sign-out button, and the page content.
 *
 * Module:   staff-access
 * Serves:   FR-03 (sign-out), FR-18 · slice 04 items 1 and 4 · WCAG 2.2 AA (landmarks, 44 px targets, focus)
 *           · FR-11 slice 05 (the board uses the wide layout: three columns on a laptop) · slice 07b item 4 (link to change
 *           the password); the frame is not printed (the branch QR sheet, FR-07)
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { formatMessage, translate, type Locale } from "../../shared";
import { signOutAction } from "../actions";
import { ACTION_LINK } from "../manage/components/styles";
import { MANAGE_PATHS } from "../manage/manage-paths";

/** Page widths: text pages stay readable; the board uses the screen. */
const WIDTHS = { default: "max-w-4xl", wide: "max-w-7xl" } as const;

export function StaffShell({
  locale,
  displayName,
  width = "default",
  children,
}: {
  locale: Locale;
  displayName: string;
  width?: keyof typeof WIDTHS;
  children: ReactNode;
}) {
  const maxWidth = WIDTHS[width];
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 print:min-h-0 print:bg-white">
      <header className="border-b border-slate-200 bg-white print:hidden">
        <div className={`mx-auto flex w-full ${maxWidth} flex-wrap items-center justify-between gap-3 px-4 py-3`}>
          <p className="text-base font-bold tracking-tight">{translate(locale, "app.name")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-slate-600" data-testid="signed-in-as">
              {formatMessage(locale, "staff.signedInAs", { name: displayName })}
            </p>
            <Link href={MANAGE_PATHS.password} className={ACTION_LINK}>
              {translate(locale, "staff.password.title")}
            </Link>
            <form action={signOutAction}>
              <button
                type="submit"
                className="min-h-11 rounded-lg border-2 border-slate-300 px-4 font-semibold text-slate-800 hover:border-slate-500 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
              >
                {translate(locale, "staff.signOut")}
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className={`mx-auto flex w-full ${maxWidth} flex-col gap-6 px-4 py-6 text-start print:max-w-none print:p-0`}>{children}</main>
    </div>
  );
}

/** A plain message page inside the shell (no access, not found). */
export function StaffMessage({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <section className="flex max-w-prose flex-col gap-3" data-testid="staff-message">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      <p className="text-lg text-slate-700">{body}</p>
      {children}
    </section>
  );
}
