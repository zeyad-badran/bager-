/**
 * The branches this person manages, each with Edit, QR code and Order board.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02 (branch management), FR-07 (way to the QR), FR-18 · slice 07b item 2 · WCAG 2.2 AA (each link names its
 *           branch for screen readers; "Inactive" is written)
 */
import Link from "next/link";
import { formatMessage, translate, type Locale, type MessageKey } from "../../../shared";
import type { ManageAccess } from "../manage-access";
import { MANAGE_PATHS } from "../manage-paths";
import type { ManagedBranch } from "../manage-service";
import { ACTION_LINK, BADGE, PANEL, PRIMARY_BUTTON } from "./styles";

export function BranchList({ locale, access, branches }: { locale: Locale; access: ManageAccess; branches: readonly ManagedBranch[] }) {
  const linksFor = (branch: ManagedBranch): { key: MessageKey; href: string }[] => [
    { key: "staff.branch.edit", href: MANAGE_PATHS.branch(access.restaurantId, branch.id) },
    { key: "staff.branch.qr", href: MANAGE_PATHS.branchQr(access.restaurantId, branch.id) },
    { key: "staff.branch.board", href: `/staff/${branch.id}` },
  ];
  return (
    <section className="flex flex-col gap-5">
      <h1 className="text-3xl font-bold tracking-tight">{translate(locale, "staff.manage.branches")}</h1>
      {branches.length === 0 ? <p className="max-w-prose text-lg text-slate-700">{translate(locale, "staff.branch.none")}</p> : null}
      <ul className="flex flex-col gap-4" data-testid="branch-list">
        {branches.map((branch) => (
          <li key={branch.id} className={`${PANEL} flex flex-wrap items-center justify-between gap-4`}>
            <div className="flex min-w-0 flex-col gap-1">
              <h2 className="flex flex-wrap items-center gap-2 text-xl font-bold">
                <span dir="auto" className="break-words">{branch.name}</span>
                {branch.isActive ? null : <span className={`${BADGE} text-base`}>{translate(locale, "staff.picker.inactive")}</span>}
              </h2>
              {branch.displayName ? <p className="text-slate-700">{formatMessage(locale, "staff.branch.customersSee", { name: branch.displayName })}</p> : null}
              <p className="text-slate-600">
                <bdi>{branch.timeZone.replaceAll("_", " ")}</bdi>
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              {linksFor(branch).map(({ key, href }) => (
                <Link key={key} href={href} aria-label={formatMessage(locale, "staff.branch.actionFor", { action: translate(locale, key), branch: branch.name })} className={ACTION_LINK}>
                  {translate(locale, key)}
                </Link>
              ))}
            </div>
          </li>
        ))}
      </ul>
      {access.canAddBranch ? (
        <Link href={MANAGE_PATHS.newBranch(access.restaurantId)} className={PRIMARY_BUTTON}>
          {translate(locale, "staff.branch.add")}
        </Link>
      ) : null}
    </section>
  );
}
