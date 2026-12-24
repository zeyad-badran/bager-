/**
 * GET /b/[branchId]/manifest.webmanifest: the web app manifest that makes the Home Screen app open on this branch.
 *
 * Module:   app routes (apps/web/src/app/b)
 * Serves:   FR-07, FR-12, AT-03 (same answer for every well-formed id) · ADR-0007 §6 · slice 06b item 6
 * Thin handler: the content comes from the claims module. 404 while this server cannot send notifications.
 */
import { buildBranchManifest, isPushConfigured } from "@/modules/claims";
import { getRequestLocale } from "@/lib/request-locale";

/** Depends on server settings and Accept-Language: never prerendered. */
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ branchId: string }> }): Promise<Response> {
  const [{ branchId }, locale] = await Promise.all([params, getRequestLocale()]);
  const manifest = isPushConfigured() ? buildBranchManifest(branchId, locale) : null;
  if (manifest === null) return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  return new Response(JSON.stringify(manifest), {
    headers: { "content-type": "application/manifest+json; charset=utf-8", "cache-control": "no-store" },
  });
}
