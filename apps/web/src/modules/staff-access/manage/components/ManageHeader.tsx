/**
 * Top of every management page: the restaurant, its Branches and Staff pages, and the way back to the orders.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02, FR-03, FR-18 · slice 07b items 2 and 3 · WCAG 2.2 AA (named navigation, current page marked)
 */
import Link from "next/link";
import { translate, type Locale } from "../../../shared";
import { STAFF_PATHS } from "../../staff-route-rule";
import type { ManageAccess } from "../manage-access";
import { MANAGE_PATHS } from "../manage-paths";
import { ACTION_LINK } from "./styles";

const TAB = "inline-flex min-h-11 items-center border-b-4 px-3 text-lg font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

export function ManageHeader({ locale, access, current }: { locale: Locale; access: ManageAccess; current: "branches" | "staff" }) {
  const tabs = [
    { id: "branches", href: MANAGE_PATHS.restaurant(access.restaurantId), label: translate(locale, "staff.manage.branches") },
    { id: "staff", href: MANAGE_PATHS.staff(access.restaurantId), label: translate(locale, "staff.manage.staff") },
  ] as const;
  return (
    <header className="flex flex-col gap-3 border-b-2 border-slate-200 print:hidden" data-testid="manage-header">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-2xl font-bold tracking-tight">{access.restaurantName}</p>
        {access.branches.length > 0 ? (
          <Link href={STAFF_PATHS.home} className={ACTION_LINK}>
            {translate(locale, "staff.manage.back")}
          </Link>
        ) : null}
      </div>
      <nav aria-label={translate(locale, "staff.manage.navLabel")} className="flex gap-2">
        {tabs.map(({ id, href, label }) => (
          <Link key={id} href={href} aria-current={id === current ? "page" : undefined} className={`${TAB} ${id === current ? "border-teal-700 text-teal-900" : "border-transparent text-slate-700 hover:border-slate-400"}`}>
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
