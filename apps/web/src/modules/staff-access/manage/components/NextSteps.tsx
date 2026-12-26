/**
 * Shown right after the first branch: add staff, print the QR, place a test order.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01, FR-02, FR-18 · slice 07b item 6 · blueprint §4.1 (restaurant onboarding)
 */
import Link from "next/link";
import { formatMessage, translate, type Locale, type MessageKey } from "../../../shared";
import type { AccessibleBranch } from "../../staff-context";
import type { ManageAccess } from "../manage-access";
import { MANAGE_PATHS } from "../manage-paths";
import { ACTION_LINK, PANEL } from "./styles";

interface Step {
  readonly title: MessageKey;
  readonly hint: MessageKey;
  readonly href: string;
}

export function NextSteps({ locale, access, branch }: { locale: Locale; access: ManageAccess; branch: AccessibleBranch }) {
  const addStaff: Step = { title: "staff.next.staff", hint: "staff.next.staffHint", href: MANAGE_PATHS.staff(access.restaurantId) };
  const steps: Step[] = [
    ...(access.canManageStaff ? [addStaff] : []),
    { title: "staff.next.qr", hint: "staff.next.qrHint", href: MANAGE_PATHS.branchQr(access.restaurantId, branch.id) },
    { title: "staff.next.order", hint: "staff.next.orderHint", href: `/staff/${branch.id}` },
  ];
  return (
    <section aria-labelledby="next-steps-title" className={`${PANEL} flex flex-col gap-4 border-teal-700`} data-testid="next-steps">
      <h2 id="next-steps-title" className="text-xl font-bold">
        {formatMessage(locale, "staff.next.title", { branch: branch.name })}
      </h2>
      <ol className="flex list-decimal flex-col gap-4 ps-6 marker:font-bold">
        {steps.map(({ title, hint, href }) => (
          <li key={title} className="ps-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-slate-700">{translate(locale, hint)}</p>
              <Link href={href} className={ACTION_LINK}>
                {translate(locale, title)}
              </Link>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
