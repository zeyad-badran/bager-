/**
 * Customer status page (/order): the order this browser follows (session cookie), rendered on the server
 * for the first paint, then kept current by polling (ADR-0007 §1).
 *
 * Module:   app routes (apps/web/src/app/order)
 * Serves:   FR-13 (status page), FR-12 (in-page READY alert: the tab title names the order), FR-09 (devices
 *           panel), AT-04, AT-08 (open-page half), FR-18 · ADR-0006, ADR-0007 · slice 03 item 4,
 *           slice 06b item 6 (push state on the first paint, manifest link for the Home Screen app,
 *           way back to the branch's number page)
 * Thin page: the order comes from the claims module; the client component polls /api/customer/order.
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { cache } from "react";
import {
  BRANCH_COOKIE,
  NoOrder,
  OrderStatus,
  SESSION_COOKIE,
  branchEntryPath,
  branchManifestPath,
  documentTitle,
  isPushConfigured,
  readCustomerOrder,
} from "@/modules/claims";
import { translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

/** Per-request and per-cookie: never prerendered or cached. */
export const dynamic = "force-dynamic";

/** One database read per request, shared by the metadata and the page. "unavailable" means the read failed. */
const loadOrder = cache(async () => {
  const cookieStore = await cookies();
  try {
    return await readCustomerOrder(cookieStore.get(SESSION_COOKIE)?.value ?? null);
  } catch {
    return "unavailable" as const;
  }
});

/** The branch this browser last claimed at (untrusted: the claims module checks it). */
const readBranchCookie = async () => (await cookies()).get(BRANCH_COOKIE)?.value;

/** ADR-0007 §6: the manifest of the branch this browser claimed at, so "Add to Home Screen" here opens that branch. */
async function manifestLink(): Promise<Pick<Metadata, "manifest">> {
  const path = isPushConfigured() ? branchManifestPath(await readBranchCookie()) : null;
  return path === null ? {} : { manifest: path };
}

/**
 * The tab title names the order on the server too: after the client-side move from the entry page, Next applies
 * this metadata, which would otherwise replace the title with the app name.
 */
export async function generateMetadata(): Promise<Metadata> {
  const [order, locale, manifest] = await Promise.all([loadOrder(), getRequestLocale(), manifestLink()]);
  if (order === null || order === "unavailable") return { title: translate(locale, "app.name") };
  return { title: documentTitle(locale, order.body.status, order.body.ticketNumber), ...manifest };
}

export default async function OrderPage() {
  const [order, locale, branchId] = await Promise.all([loadOrder(), getRequestLocale(), readBranchCookie()]);
  const entryPath = branchEntryPath(branchId);
  if (order === "unavailable") {
    return (
      <main className="mx-auto w-full max-w-md p-4 text-start">
        <h1 className="text-2xl font-bold">{translate(locale, "common.error")}</h1>
      </main>
    );
  }
  if (order === null) return <NoOrder locale={locale} entryPath={entryPath} />;
  return <OrderStatus locale={locale} initial={order.body} initialEtag={order.etag} entryPath={entryPath} />;
}
