/**
 * Branch picker: one ticket-stub tile per accessible branch (restaurant, perforation, branch name, the person's role).
 *
 * Module:   staff-access
 * Serves:   FR-02 (branch-scoped access in the UI), FR-03 (roles shown), FR-18 · slice 04 item 2 · WCAG 2.2 AA
 *           (whole tile is one link with a visible focus ring; "Inactive" is written, never colour alone)
 * Design:   the tiles echo the paper order ticket the product is built around: a dashed perforation separates the
 *           restaurant from the branch you are about to work in.
 */
import Link from "next/link";
import type { StaffRole } from "../../identity";
import { formatMessage, translate, type Locale, type MessageKey } from "../../shared";
import { ACTION_LINK } from "../manage/components/styles";
import { MANAGE_PATHS } from "../manage/manage-paths";
import type { AccessibleBranch } from "../staff-context";

const ROLE_KEYS: Readonly<Record<StaffRole, MessageKey>> = {
  owner: "staff.role.owner",
  manager: "staff.role.manager",
  cashier: "staff.role.cashier",
  kitchen: "staff.role.kitchen",
  auditor: "staff.role.auditor",
};

/** The role's name in the page language. */
export function roleLabel(locale: Locale, role: StaffRole): string {
  return translate(locale, ROLE_KEYS[role]);
}

interface BranchPickerProps {
  locale: Locale;
  branches: readonly AccessibleBranch[];
  /** Restaurants this person may manage (owner or manager): one link each (slice 07b). */
  manageable: readonly { readonly id: string; readonly name: string }[];
}

export function BranchPicker({ locale, branches, manageable }: BranchPickerProps) {
  return (
    <section aria-labelledby="branch-picker-title" className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 id="branch-picker-title" className="text-3xl font-bold tracking-tight">
          {translate(locale, "staff.picker.title")}
        </h1>
        <p className="text-lg text-slate-600">{translate(locale, "staff.picker.hint")}</p>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2" data-testid="branch-picker">
        {branches.map((branch) => (
          <li key={branch.id}>
            <Link
              href={`/staff/${branch.id}`}
              className={`flex min-h-32 flex-col rounded-xl border-2 bg-white shadow-sm transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
                branch.isActive ? "border-slate-300 hover:border-teal-700" : "border-dashed border-slate-300 text-slate-500"
              }`}
            >
              <span className="px-5 pt-4 pb-3 text-base text-slate-600">{branch.restaurantName}</span>
              <span aria-hidden="true" className="mx-3 border-t-2 border-dashed border-slate-300" />
              <span className="flex flex-1 flex-col gap-2 px-5 pt-3 pb-4">
                <span className="text-2xl font-bold tracking-tight">{branch.name}</span>
                <span className="flex flex-wrap items-center gap-2 text-base">
                  <span className="text-slate-700">{branch.roles.map((role) => roleLabel(locale, role)).join(", ")}</span>
                  {branch.isActive ? null : (
                    <span className="rounded-md border border-slate-400 px-2 font-semibold text-slate-700">
                      {translate(locale, "staff.picker.inactive")}
                    </span>
                  )}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {manageable.length > 0 ? (
        <ul className="flex flex-wrap gap-3" data-testid="manage-links">
          {manageable.map(({ id, name }) => (
            <li key={id}>
              <Link href={MANAGE_PATHS.restaurant(id)} className={ACTION_LINK}>
                {formatMessage(locale, "staff.manage.link", { restaurant: name })}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
