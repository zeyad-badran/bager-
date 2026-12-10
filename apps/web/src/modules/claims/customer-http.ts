/**
 * HTTP helpers shared by the customer route handlers (claim, status, devices, push): cookies, the Origin and
 * content-type gates, and no-store JSON answers. Moved unchanged out of customer-routes.ts in slice 06a so the push
 * routes apply exactly the same rules.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, FR-12, FR-13, AT-03, AT-11 · ADR-0006 (identical failures, cookie session) · slice 03 item 4,
 *           slice 06a item 3
 * Protects: every answer is `Cache-Control: no-store`; cookies are HttpOnly and SameSite=Lax; state-changing routes
 *           refuse cross-site requests (Origin) and non-JSON bodies.
 */

/** The customer's session token (HttpOnly; JavaScript on the page never sees it). */
export const SESSION_COOKIE = "bager_session";

export type JsonBody = Readonly<Record<string, unknown>>;

/** The one refusal body for "no live session", whatever the reason (ADR-0006). */
export const UNAUTHORIZED: JsonBody = { error: "UNAUTHORIZED" };

export interface CookieOptions {
  readonly maxAgeSeconds: number;
  readonly secure: boolean;
}

/** `Set-Cookie` value with the flags the spec requires (HttpOnly, SameSite=Lax, Path=/, Secure on https). */
export function serializeCookie(name: string, value: string, { maxAgeSeconds, secure }: CookieOptions): string {
  const parts = [`${name}=${value}`, "Path=/", `Max-Age=${maxAgeSeconds}`, "HttpOnly", "SameSite=Lax"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function readCookie(request: Request, name: string): string | null {
  for (const part of request.headers.get("cookie")?.split(";") ?? []) {
    const separator = part.indexOf("=");
    if (separator !== -1 && part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return null;
}

/**
 * Secure cookies on https. Local http (laptop, phones on the LAN) gets no Secure flag, or the browser
 * would drop the cookie. x-forwarded-proto covers a TLS-terminating proxy (ADR-0003, Proposed).
 */
export function isSecureRequest(request: Request): boolean {
  return new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
}

/** SECURITY (CSRF): the Origin header must name this host. Browsers always send it on a cross-site POST. */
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

/** SECURITY (CSRF): only JSON; an HTML form cannot send application/json cross-site without a preflight. */
export function isJson(request: Request): boolean {
  return request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json";
}

export function json(status: number, body: JsonBody | null, headers: Record<string, string> = {}, cookies: string[] = []): Response {
  const responseHeaders = new Headers({ "cache-control": "no-store", ...headers });
  if (body !== null) responseHeaders.set("content-type", "application/json; charset=utf-8");
  for (const cookie of cookies) responseHeaders.append("set-cookie", cookie);
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: responseHeaders });
}

/** Log an unexpected failure with the route name and error class only: never a token or request data. */
export function logFailure(route: string, error: unknown): void {
  console.error(JSON.stringify({ event: "customer_route_failed", route, error: error instanceof Error ? error.name : "unknown" }));
}

/** The session cookie, cleared (Max-Age=0) with the same flags it was set with. */
export function clearSessionCookie(request: Request): string {
  return serializeCookie(SESSION_COOKIE, "", { maxAgeSeconds: 0, secure: isSecureRequest(request) });
}

/** 401 with the one refusal body; also clears the dead session cookie. */
export function unauthorized(request: Request): Response {
  return json(401, UNAUTHORIZED, {}, [clearSessionCookie(request)]);
}

/** Wrap a handler: no-store 503 with no detail on any unexpected error. */
export const guarded =
  (route: string, handler: (request: Request) => Promise<Response>) =>
  async (request: Request): Promise<Response> => {
    try {
      return await handler(request);
    } catch (error) {
      logFailure(route, error);
      return json(503, { error: "UNAVAILABLE" });
    }
  };

/** Origin + content-type gate for state-changing routes, then `guarded`. */
export const stateChanging =
  (route: string, handler: (request: Request) => Promise<Response>) =>
  (request: Request): Promise<Response> => {
    if (!isSameOrigin(request)) return Promise.resolve(json(403, { error: "FORBIDDEN" }));
    if (!isJson(request)) return Promise.resolve(json(415, { error: "UNSUPPORTED_MEDIA_TYPE" }));
    return guarded(route, handler)(request);
  };
