/**
 * Request locale with a saved preference: a staff member's profiles.preferred_locale wins over Accept-Language.
 *
 * Module:   shared (i18n)
 * Serves:   FR-18 (localization: "Accept-Language, and the user's profiles.preferred_locale when one is saved")
 *           · slice 04 item 4
 * Protects: the preference travels in a cookie scoped to /staff, so it can only ever change staff pages, and the
 *           root layout's lang/dir and the page text still come from ONE decision (lib/request-locale.ts).
 */
import { localeFromAcceptLanguage } from "./accept-language";
import { isLocale, type Locale } from "./locales";

/**
 * Cookie holding the signed-in staff member's saved locale, written at sign-in from profiles.preferred_locale
 * and cleared at sign-out. Path /staff: browsers never send it to customer pages. Not a secret (a locale code).
 */
export const STAFF_LOCALE_COOKIE = { name: "bager_staff_locale", path: "/staff" } as const;

/** A saved supported locale wins; anything else (missing, unsupported, malformed) falls back to Accept-Language. */
export function localeFromPreference(preferred: string | null | undefined, acceptLanguage: string | null): Locale {
  return isLocale(preferred) ? preferred : localeFromAcceptLanguage(acceptLanguage);
}
