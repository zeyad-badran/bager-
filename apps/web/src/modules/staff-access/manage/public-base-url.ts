/**
 * PUBLIC_BASE_URL: the address printed into every branch QR code, checked before anything is shown to print.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-07 (the branch QR) · slice 07b item 5 (<PUBLIC_BASE_URL>/b/<branchId>)
 * Protects: a printed code cannot be corrected later, so a missing, plain-http or malformed address prints nothing. The
 *           address is a server setting and never comes from the request's Host header, which a visitor could forge.
 */

/** Hosts for which plain http is accepted: this computer only (local testing). */
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

export type PublicBaseUrl =
  | { readonly ok: true; readonly origin: string; /** Works on this computer only. */ readonly isLocal: boolean }
  | { readonly ok: false; readonly reason: "missing" | "invalid" | "insecure" };

/** Check the raw setting. A path, query, fragment or sign-in part is "invalid": the link must be exactly <origin>/b/<id>. */
export function readPublicBaseUrl(raw: string | undefined): PublicBaseUrl {
  const value = raw?.trim() ?? "";
  if (value === "") return { ok: false, reason: "missing" };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const isLocal = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) return { ok: false, reason: "insecure" };
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") {
    return { ok: false, reason: "invalid" };
  }
  return { ok: true, origin: url.origin, isLocal };
}

/** The link a branch's QR opens: the customer's number page. */
export function branchEntryUrl(origin: string, branchId: string): string {
  return `${origin}/b/${branchId}`;
}
