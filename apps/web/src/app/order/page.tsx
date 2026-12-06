/**
 * Customer status page (/order): the order this browser follows (session cookie), rendered on the server
 * for the first paint, then kept current by polling (ADR-0007 §1).
 *
 * Module:   app routes (apps/web/src/app/order)
 * Serves:   FR-13 (status page), FR-12 (in-page READY alert: the tab title names the order), FR-09 (devices
 *           panel), AT-04, AT-08 (open-page half), FR-18 · ADR-0006, ADR-0007 · slice 03 item 4
 * Thin page: the order comes from the claims module; the client component polls /api/customer/order.
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { cache } from "react";
import { NoOrder, OrderStatus, SESSION_COOKIE, documentTitle, getClaimService } from "@/modules/claims";
import { translate } from "@/modules/shared";
import { getRequestLocale } from "@/lib/request-locale";

/** Per-request and per-cookie: never prerendered or cached. */
export const dynamic = "force-dynamic";

/** One database read per request, shared by the metadata and the page. "unavailable" means the read failed. */
const loadOrder = cache(async () => {
  const cookieStore = await cookies();
  try {
    return await getClaimService().readOrder(cookieStore.get(SESSION_COOKIE)?.value ?? null);
  } catch {
    return "unavailable" as const;
  }
});

/**
 * The tab title names the order on the server too: after the client-side move from the entry page, Next applies
 * this metadata, which would otherwise replace the title with the app name.
 */
export async function generateMetadata(): Promise<Metadata> {
  const [order, locale] = await Promise.all([loadOrder(), getRequestLocale()]);
  if (order === null || order === "unavailable") return { title: translate(locale, "app.name") };
  return { title: documentTitle(locale, order.body.status, order.body.ticketNumber) };
}

export default async function OrderPage() {
  const [order, locale] = await Promise.all([loadOrder(), getRequestLocale()]);
  if (order === "unavailable") {
    return (
      <main className="mx-auto w-full max-w-md p-4 text-start">
        <h1 className="text-2xl font-bold">{translate(locale, "common.error")}</h1>
      </main>
    );
  }
  if (order === null) return <NoOrder locale={locale} />;
  return <OrderStatus locale={locale} initial={order.body} initialEtag={order.etag} />;
}
