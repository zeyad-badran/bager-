/**
 * The staff user-session Supabase client: the ONE place that imports @supabase/ssr.
 *
 * Module:   staff-access
 * Serves:   FR-03 (staff authenticate; permissions enforced server-side), AT-11 · ADR-0001 (Supabase Auth)
 *           · slice 04 item 1
 * Protects: SECURITY: uses only the PUBLIC values NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY plus the
 *           user's own session cookie, so every read runs as that user and RLS decides. It never names or uses the
 *           service-role key (scripts/check-module-boundaries.mjs rules SERVICE-KEY and USER-CLIENT). Session
 *           cookies are HttpOnly (the @supabase/ssr default is not), SameSite=Lax, Path=/, and Secure on https.
 *           No token is ever put in localStorage, a URL or a log.
 *
 * Refresh: proxy.ts calls refreshStaffSession on every /staff and /api/staff request, the way @supabase/ssr documents
 * for Next.js, using only standard Next.js request/response cookies (no host-specific API, ADR-0003).
 */
import { createServerClient, type CookieOptionsWithName } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

/** The public Supabase settings are missing: staff sign-in cannot work (fail closed). */
export class StaffAuthConfigError extends Error {
  constructor() {
    super("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY must be set");
    this.name = "StaffAuthConfigError";
  }
}

function readPublicConfig(): { url: string; anonKey: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new StaffAuthConfigError();
  return { url, anonKey };
}

/** SECURITY: override @supabase/ssr's defaults (httpOnly false) so page scripts can never read the session. */
function sessionCookieOptions(isSecure: boolean): CookieOptionsWithName {
  return { httpOnly: true, secure: isSecure, sameSite: "lax", path: "/" };
}

/** Secure cookies on https only: local http (laptop, tablet on the LAN) would otherwise drop them. */
function isHttps(protocol: string | null, forwardedProto: string | null): boolean {
  return protocol === "https:" || forwardedProto === "https";
}

/**
 * A user-session client for server components, server actions and route handlers. Create one per request.
 * In a server component cookies are read-only; the proxy has already refreshed the session, so a failed write
 * there is expected and ignored.
 * @throws StaffAuthConfigError when the public Supabase settings are missing
 */
export async function createStaffServerClient() {
  const { url, anonKey } = readPublicConfig();
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  return createServerClient(url, anonKey, {
    cookieOptions: sessionCookieOptions(isHttps(null, headerList.get("x-forwarded-proto"))),
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) cookieStore.set(name, value, options);
        } catch {
          // Server component render: cookies cannot be written here; proxy.ts refreshes the session instead.
        }
      },
    },
  });
}

/** The client type the repository works with (kept here so no other file imports @supabase packages). */
export type StaffSupabaseClient = Awaited<ReturnType<typeof createStaffServerClient>>;

/**
 * Refresh the session for one proxied request and report whether a user is signed in.
 * Refreshed cookies (and the no-store headers @supabase/ssr asks for) are written to the returned response, which the
 * caller must return or copy from. Missing settings or an Auth outage count as "not signed in" (fail closed).
 */
export async function refreshStaffSession(request: NextRequest): Promise<{ response: NextResponse; isSignedIn: boolean }> {
  let response = NextResponse.next({ request });
  let config: { url: string; anonKey: string };
  try {
    config = readPublicConfig();
  } catch {
    return { response, isSignedIn: false };
  }
  const client = createServerClient(config.url, config.anonKey, {
    cookieOptions: sessionCookieOptions(isHttps(request.nextUrl.protocol, request.headers.get("x-forwarded-proto"))),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, cacheHeaders) {
        for (const { name, value } of cookiesToSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(cacheHeaders)) response.headers.set(key, value);
      },
    },
  });
  try {
    // getUser asks Auth to confirm the token (not only decode it), and refreshes an expired session.
    const { data } = await client.auth.getUser();
    return { response, isSignedIn: data.user !== null };
  } catch {
    return { response, isSignedIn: false };
  }
}
