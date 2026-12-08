/**
 * Small HTTP helpers shared by the staff route handlers: no-store JSON answers, the safe failure log line, and the
 * same-origin and JSON checks for state-changing routes.
 *
 * Module:   staff-access
 * Serves:   FR-11, AT-11 · slice 05 item 2 ("a same-origin Origin check and Content-Type: application/json on writes";
 *           every answer Cache-Control: no-store)
 * Protects: SECURITY (CSRF): a write must come from this site's own pages. The Origin header must name this host
 *           (browsers always send it on a cross-site POST), and only application/json is accepted, which an HTML form
 *           cannot send cross-site without a CORS preflight. Same rules as the customer routes (claims/customer-routes.ts).
 *           The failure log carries the error class only, never ids, tokens or order data.
 */

const JSON_TYPE = "application/json; charset=utf-8";
/** Write bodies are a ticket number or a version and a status: anything longer is not ours. */
const MAX_BODY_CHARS = 2_048;

/** A response that no cache may keep, with a JSON body (or none, for 304). */
export function answer(status: number, body: string | null, extra: Record<string, string> = {}): Response {
  const headers = new Headers({ "cache-control": "no-store", ...extra });
  if (body !== null) headers.set("content-type", JSON_TYPE);
  return new Response(body, { status, headers });
}

/** One structured line; the error's class name only. */
export function logFailure(route: string, error: unknown): void {
  console.error(JSON.stringify({ event: "staff_route_failed", route, error: error instanceof Error ? error.name : "unknown" }));
}

/** SECURITY (CSRF): the Origin header names this host. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const host = request.headers.get("host") ?? new URL(request.url).host;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** SECURITY (CSRF): only JSON bodies. */
export function isJson(request: Request): boolean {
  return request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json";
}

/** The body as a plain JSON object, or null if it is missing, too long, not JSON or not an object. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
