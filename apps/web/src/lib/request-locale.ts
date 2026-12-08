/**
 * The locale of the current request, for server components.
 *
 * Module:   app shell (apps/web/src/lib)
 * Serves:   FR-18 (localization, RTL) · slice 01b scope item 3 · slice 04 item 4 (a staff member's saved
 *           profiles.preferred_locale wins over Accept-Language on staff pages)
 * Protects: one place decides the locale, so the layout's `lang`/`dir` and the page text
 *           can never disagree. The staff preference cookie is scoped to /staff, so customer pages
 *           still follow Accept-Language only.
 */
import { cookies, headers } from "next/headers";
import { STAFF_LOCALE_COOKIE, localeFromPreference, type Locale } from "@/modules/shared";

/** Locale for this request: the staff preference cookie when present, else Accept-Language, else the default. */
export async function getRequestLocale(): Promise<Locale> {
  const [requestHeaders, cookieStore] = await Promise.all([headers(), cookies()]);
  return localeFromPreference(cookieStore.get(STAFF_LOCALE_COOKIE.name)?.value, requestHeaders.get("accept-language"));
}
