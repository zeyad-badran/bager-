/**
 * Branch form rules: names, time zone from the list, language, active or not.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02 (branch management), FR-18 · slice 07b item 2 · mirrors the branches constraints (20261120100100)
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { DEFAULT_TIME_ZONE, parseBranchForm, parseRestaurantName, timeZoneGroups } from "./branch-form";

const form = (values: Record<string, string>) => new Map(Object.entries({ name: "Downtown", displayName: "", timeZone: "Asia/Amman", locale: "ar", ...values }));

describe("FR-02 branch form", () => {
  it("trims names; a blank customer name means 'use the branch name' (null)", () => {
    assert.deepEqual(parseBranchForm(form({ name: "  Downtown ", displayName: "  ", isActive: "on" })), {
      ok: true,
      input: { name: "Downtown", displayName: null, timeZone: "Asia/Amman", locale: "ar", isActive: true },
    });
    const named = parseBranchForm(form({ displayName: " Rainbow Street " }));
    assert.ok(named.ok);
    assert.equal(named.input.displayName, "Rainbow Street");
    assert.equal(named.input.isActive, false, "an unticked box is not sent by the browser");
  });

  it("names are 1 to 120 characters, counted as Postgres counts them", () => {
    for (const name of ["", "   ", "x".repeat(121)]) assert.equal(parseBranchForm(form({ name })).ok, false);
    assert.equal(parseBranchForm(form({ name: "🍔".repeat(120) })).ok, true);
    const long = parseBranchForm(form({ displayName: "x".repeat(121) }));
    assert.deepEqual(long.ok ? null : long.field, "displayName");
    assert.deepEqual(parseRestaurantName(new Map([["name", "  Falafel House "]])), { ok: true, name: "Falafel House" });
    assert.equal(parseRestaurantName(new Map([["name", "  "]])).ok, false);
  });

  it("refuses an unknown time zone or language and names the field", () => {
    const zone = parseBranchForm(form({ timeZone: "Mars/Olympus" }));
    assert.equal(zone.ok ? null : zone.field, "timeZone");
    for (const locale of ["fr", "", "english"]) {
      const language = parseBranchForm(form({ locale }));
      assert.equal(language.ok ? null : language.field, "locale", locale);
    }
    assert.equal(parseBranchForm(form({ locale: "ar-JO" })).ok, true, "a regional tag saved earlier can be kept");
  });

  it("the time zone list has the default, is grouped, and keeps a branch's current zone even if the list lacks it", () => {
    const all = timeZoneGroups("Asia/Amman").flatMap((group) => group.zones);
    assert.equal(DEFAULT_TIME_ZONE, "Asia/Amman");
    assert.ok(all.includes("Asia/Amman") && all.includes("Europe/London") && all.includes("UTC"));
    assert.equal(new Set(all).size, all.length);
    assert.ok(timeZoneGroups("Etc/GMT+1").flatMap((group) => group.zones).includes("Etc/GMT+1"));
  });
});
