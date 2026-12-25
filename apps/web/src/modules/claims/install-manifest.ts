/**
 * The branch's number page and its web app manifest. The manifest makes "Add to Home Screen" open the branch entry page as an app of its own, which is the
 * only place an iPhone allows notifications.
 *
 * Module:   claims
 * Serves:   FR-07, FR-12, FR-13 (way back from /order), FR-18, AT-03 · ADR-0007 §4 and §6 (the Home Screen app has its own storage, so it must open
 *           where the order number is typed once more) · slice 06b item 6 (owner decision, 2026-12-24)
 * Protects: the answer is the same for every well-formed branch id, so it never tells whether a branch exists (AT-03). The
 *           branch id is in the printed QR link: it is not a secret. No database call.
 */
import { getDirection, translate, type Locale } from "../shared";
import { isUuid } from "./claim-service";

/**
 * The branch of the last successful claim, so /order can link the manifest and lead back to the number page. Not a secret
 * and grants nothing.
 */
export const BRANCH_COOKIE = "bager_branch";

export interface BranchManifest {
  readonly name: string;
  readonly short_name: string;
  readonly start_url: string;
  readonly scope: string;
  readonly display: "standalone";
  readonly lang: Locale;
  readonly dir: "ltr" | "rtl";
}

/** FR-07: the branch's number page, or null when the id (from a URL or a cookie) is not a UUID. */
export function branchEntryPath(branchId: string | null | undefined): string | null {
  return isUuid(branchId) ? `/b/${branchId}` : null;
}

/** The manifest's address for a branch, or null when the id (from a URL or a cookie) is not a UUID. */
export function branchManifestPath(branchId: string | null | undefined): string | null {
  return isUuid(branchId) ? `/b/${branchId}/manifest.webmanifest` : null;
}

/** The manifest itself, or null for a malformed id. Scope "/" keeps /order inside the app after the claim. */
export function buildBranchManifest(branchId: string, locale: Locale): BranchManifest | null {
  const startUrl = branchEntryPath(branchId);
  if (startUrl === null) return null;
  const name = translate(locale, "app.name");
  return { name, short_name: name, start_url: startUrl, scope: "/", display: "standalone", lang: locale, dir: getDirection(locale) };
}
