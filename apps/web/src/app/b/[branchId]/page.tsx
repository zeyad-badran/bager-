/**
 * Branch entry page (/b/[branchId]): the page a branch QR code opens. Shows the restaurant and branch
 * name and one field for the order number; an unknown or inactive branch gets the same neutral page.
 *
 * Module:   app routes (apps/web/src/app/b)
 * Serves:   FR-07 (customer QR entry), FR-08, AT-03 (unknown and inactive look identical), FR-18 (locale from
 *           Accept-Language via request-locale.ts; layout sets lang/dir) · ADR-0006 · slice 03 item 4,
 *           ADR-0007 §6 (manifest link: the Home Screen app opens on this page) · slice 06b item 6
 * Thin page: names come from the claims module (get_branch_identity); the form posts to /api/customer/claim.
 */
import type { Metadata } from "next";
import { ClaimForm, branchManifestPath, getClaimService, isPushConfigured, type BranchIdentity } from "@/modules/claims";
import { translate, type Locale } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

/** Per-request: the branch can be deactivated at any time. */
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ branchId: string }> };
type Lookup = { kind: "active"; identity: BranchIdentity } | { kind: "inactive" } | { kind: "unavailable" };

/** Unknown and inactive branches are the same "inactive" answer; a database outage is "unavailable". */
async function lookUpBranch(branchId: string): Promise<Lookup> {
  try {
    const identity = await getClaimService().getBranchIdentity(branchId);
    return identity === null ? { kind: "inactive" } : { kind: "active", identity };
  } catch {
    return { kind: "unavailable" };
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const [{ branchId }, locale] = await Promise.all([params, getRequestLocale()]);
  const lookup = await lookUpBranch(branchId);
  if (lookup.kind !== "active") return { title: translate(locale, "app.name") };
  const manifest = isPushConfigured() ? branchManifestPath(branchId) : null;
  return { title: lookup.identity.restaurantName, ...(manifest === null ? {} : { manifest }) };
}

function Message({ locale, titleKey, bodyKey }: { locale: Locale; titleKey: "customer.inactive.title" | "common.error"; bodyKey?: "customer.inactive.body" }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-3 p-4 text-start" data-testid="branch-message">
      <h1 className="text-2xl font-bold">{translate(locale, titleKey)}</h1>
      {bodyKey ? <p>{translate(locale, bodyKey)}</p> : null}
    </main>
  );
}

export default async function BranchEntryPage({ params }: Props) {
  const [{ branchId }, locale] = await Promise.all([params, getRequestLocale()]);
  const lookup = await lookUpBranch(branchId);

  if (lookup.kind === "inactive") return <Message locale={locale} titleKey="customer.inactive.title" bodyKey="customer.inactive.body" />;
  if (lookup.kind === "unavailable") return <Message locale={locale} titleKey="common.error" />;

  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-6 p-4 text-start">
      <header className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold">{lookup.identity.restaurantName}</h1>
        <p className="text-muted-foreground text-lg">{lookup.identity.branchName}</p>
      </header>
      <ClaimForm branchId={branchId} locale={locale} />
    </main>
  );
}
