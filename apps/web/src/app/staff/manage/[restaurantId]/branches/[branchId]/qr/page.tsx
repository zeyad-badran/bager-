/**
 * Printable QR page of a branch (/staff/manage/[restaurantId]/branches/[branchId]/qr). Only the sheet itself is printed.
 *
 * Module:   app routes (apps/web/src/app/staff)
 * Serves:   FR-07 (the branch QR), FR-18, AT-11 · slice 07b item 5
 * Protects: without a usable PUBLIC_BASE_URL the page says why and shows no code and no print button (public-base-url.ts).
 */
import type { Metadata } from "next";
import { ManageHeader, PrintButton, QrSheet, StaffMessage, StaffShell, branchEntryUrl, readPublicBaseUrl } from "@/modules/staff-access";
import { formatMessage, translate, type MessageKey } from "@/modules/shared";
import { loadManagedBranch } from "../../../manage-page";

/** Per request: PUBLIC_BASE_URL is read from the running server, not fixed at build time. */
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ restaurantId: string; branchId: string }> };

const BLOCKED_KEYS = {
  missing: "staff.qr.blocked.missing",
  insecure: "staff.qr.blocked.insecure",
  invalid: "staff.qr.blocked.invalid",
} as const satisfies Record<string, MessageKey>;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { branch, locale } = await loadManagedBranch(params);
  return { title: formatMessage(locale, "staff.qr.title", { branch: branch.name }) };
}

export default async function BranchQrPage({ params }: Props) {
  const { context, access, locale, branch } = await loadManagedBranch(params);
  const base = readPublicBaseUrl(process.env.PUBLIC_BASE_URL);
  const warnings: MessageKey[] = [
    "staff.qr.warning",
    ...(base.ok && base.isLocal ? (["staff.qr.local"] as const) : []),
    ...(branch.isActive ? [] : (["staff.qr.inactive"] as const)),
  ];
  return (
    <StaffShell locale={locale} displayName={context.displayName}>
      <ManageHeader locale={locale} access={access} current="branches" />
      {base.ok ? (
        <>
          <div className="flex flex-col gap-4 print:hidden">
            <h1 className="text-3xl font-bold tracking-tight">{formatMessage(locale, "staff.qr.title", { branch: branch.name })}</h1>
            <p className="text-lg text-slate-700">{translate(locale, "staff.qr.hint")}</p>
            <ul className="flex max-w-prose list-disc flex-col gap-2 rounded-xl border-2 border-amber-500 bg-amber-50 p-4 ps-9 text-amber-950" data-testid="qr-warnings">
              {warnings.map((key) => (
                <li key={key}>{translate(locale, key)}</li>
              ))}
            </ul>
            <PrintButton label={translate(locale, "staff.qr.print")} />
          </div>
          <QrSheet locale={locale} restaurantName={access.restaurantName} branchName={branch.displayName ?? branch.name} branchLocale={branch.locale} link={branchEntryUrl(base.origin, branch.id)} />
        </>
      ) : (
        <StaffMessage title={translate(locale, "staff.qr.blocked.title")} body={translate(locale, BLOCKED_KEYS[base.reason])} />
      )}
    </StaffShell>
  );
}
