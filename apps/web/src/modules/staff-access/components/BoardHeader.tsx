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
import { ACTION_LINK } from "../manage/components/styles";
import { MANAGE_PATHS } from "../manage/manage-paths";
import type { AccessibleBranch } from "../staff-context";
import { STAFF_PATHS } from "../staff-route-rule";
import { roleLabel } from "./BranchPicker";

interface BoardHeaderProps {
  locale: Locale;
  branch: AccessibleBranch;
  hasOtherBranches: boolean;
  /** Owner or manager: a person with one branch never sees the picker, so the management link is here too (slice 07b). */
  canManage: boolean;
}

export function BoardHeader({ locale, branch, hasOtherBranches, canManage }: BoardHeaderProps) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3" data-testid="board-header">
      <div className="flex flex-col gap-1">
        <p className="text-lg text-slate-600">{branch.restaurantName}</p>
        <h1 className="text-3xl font-bold tracking-tight md:text-4xl">{branch.name}</h1>
        <p className="text-slate-700">
          {formatMessage(locale, "staff.board.role", { role: branch.roles.map((role) => roleLabel(locale, role)).join(", ") })}
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        {canManage ? (
          <Link href={MANAGE_PATHS.restaurant(branch.restaurantId)} className={ACTION_LINK}>
            {translate(locale, "staff.manage.linkShort")}
          </Link>
        ) : null}
        {hasOtherBranches ? (
          <Link href={STAFF_PATHS.home} className={ACTION_LINK}>
            {translate(locale, "staff.board.changeBranch")}
          </Link>
        ) : null}
      </div>
    </header>
  );
}
