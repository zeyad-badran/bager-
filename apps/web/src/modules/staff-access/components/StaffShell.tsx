/**
 * Frame for signed-in staff pages: who is signed in, a sign-out button, and the page content.
 *
 * Module:   staff-access
 * Serves:   FR-03 (sign-out), FR-18 · slice 04 items 1 and 4 · WCAG 2.2 AA (landmarks, 44 px targets, focus)
 */
import type { ReactNode } from "react";
import { formatMessage, translate, type Locale } from "../../shared";
import { signOutAction } from "../actions";

export function StaffShell({ locale, displayName, children }: { locale: Locale; displayName: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <p className="text-base font-bold tracking-tight">{translate(locale, "app.name")}</p>
          <div className="flex items-center gap-3">
            <p className="text-slate-600" data-testid="signed-in-as">
              {formatMessage(locale, "staff.signedInAs", { name: displayName })}
            </p>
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
      <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 px-4 py-8 text-start">{children}</main>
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
