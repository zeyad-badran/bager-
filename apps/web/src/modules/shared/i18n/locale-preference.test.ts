/**
 * Tests for the request locale rule: a staff member's saved preference wins over Accept-Language.
 *
 * Module:   shared (i18n)
 * Serves:   FR-18 (staff locale: Accept-Language, and profiles.preferred_locale when saved) · slice 04 item 4
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { STAFF_LOCALE_COOKIE, localeFromPreference } from "./locale-preference";

describe("FR-18 staff locale preference", () => {
  it("a saved supported locale wins over the browser's language", () => {
    assert.equal(localeFromPreference("ar", "en-US,en;q=0.9"), "ar");
    assert.equal(localeFromPreference("en", "ar-JO"), "en");
  });

  it("no preference, or an unsupported or malformed one, falls back to Accept-Language", () => {
    assert.equal(localeFromPreference(undefined, "ar-JO"), "ar");
    assert.equal(localeFromPreference("fr", "ar-JO"), "ar");
    assert.equal(localeFromPreference("<script>", null), "en");
  });

  it("the cookie has a stable, staff-only name", () => {
    assert.equal(STAFF_LOCALE_COOKIE.name, "bager_staff_locale");
    assert.equal(STAFF_LOCALE_COOKIE.path, "/staff");
  });
});
