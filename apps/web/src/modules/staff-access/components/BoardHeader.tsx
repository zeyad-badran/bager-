/**
 * Board header: restaurant, branch, the person's role here, and "Change branch" when they have more than one.
 *
 * Module:   staff-access
 * Serves:   FR-11, FR-02, FR-03, FR-18 · slice 05 item 3 ("Header: branch name, restaurant name, who is signed in and their
 *           role, sign out, a link back to the branch picker when there is more than one") · WCAG 2.2 AA
 *
 * Who is signed in and the sign-out button are in StaffShell's top bar.
 */
import Link from "next/link";
import { formatMessage, translate, type Locale } from "../../shared";
import type { AccessibleBranch } from "../staff-context";
import { STAFF_PATHS } from "../staff-route-rule";
import { roleLabel } from "./BranchPicker";

export function BoardHeader({ locale, branch, hasOtherBranches }: { locale: Locale; branch: AccessibleBranch; hasOtherBranches: boolean }) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3" data-testid="board-header">
      <div className="flex flex-col gap-1">
        <p className="text-lg text-slate-600">{branch.restaurantName}</p>
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{branch.name}</h1>
        <p className="text-slate-700">
          {formatMessage(locale, "staff.board.role", { role: branch.roles.map((role) => roleLabel(locale, role)).join(", ") })}
        </p>
      </div>
      {hasOtherBranches ? (
        <Link
          href={STAFF_PATHS.home}
          className="inline-flex min-h-11 items-center rounded-lg border-2 border-slate-300 bg-white px-4 font-semibold text-slate-800 hover:border-slate-500 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        >
          {translate(locale, "staff.board.changeBranch")}
        </Link>
      ) : null}
    </header>
  );
}
