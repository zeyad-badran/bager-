/**
 * Tests for the status-page presentation helpers.
 *
 * Module:   claims
 * Serves:   FR-13 (status in words + icon + colour; "Ready since" in the branch time zone and customer locale),
 *           FR-12 (in-page READY alert title), FR-09 (device labels), FR-18 · slice 03 item 4
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { ORDER_STATUSES } from "../orders";
import { MESSAGES } from "../shared";
import { STATUS_PRESENTATION, deviceLabels, documentTitle, formatClockTime } from "./status-view";

describe("FR-13 status presentation", () => {
  it("every order status has words, a detail line, an icon and a tone (colour is never the only signal)", () => {
    for (const status of ORDER_STATUSES) {
      const view = STATUS_PRESENTATION[status];
      assert.ok(MESSAGES.en[view.titleKey] && MESSAGES.en[view.detailKey], status);
      assert.ok(view.icon.length > 0 && view.tone.length > 0, status);
    }
  });

  it("each status looks different: no two share a tone and icon", () => {
    const looks = ORDER_STATUSES.map((s) => `${STATUS_PRESENTATION[s].tone}/${STATUS_PRESENTATION[s].icon}`);
    assert.equal(new Set(looks).size, ORDER_STATUSES.length);
  });

  it("only READY uses the full-screen ready tone", () => {
    assert.deepEqual(ORDER_STATUSES.filter((s) => STATUS_PRESENTATION[s].tone === "ready"), ["ready"]);
  });
});

describe("FR-13 'Ready since' in the branch time zone and customer locale", () => {
  const READY_AT = "2026-12-06T11:32:00.000Z";

  it("Amman is UTC+3: 11:32 UTC reads 2:32 PM for an English customer", () => {
    assert.equal(formatClockTime(READY_AT, "en", "Asia/Amman"), "2:32 PM");
  });

  it("the same instant in London reads 11:32 AM", () => {
    assert.equal(formatClockTime(READY_AT, "en", "Europe/London"), "11:32 AM");
  });

  it("an Arabic customer gets the Arabic format of the same branch time", () => {
    const arabic = formatClockTime(READY_AT, "ar", "Asia/Amman");
    const asciiDigits = arabic.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
    assert.notEqual(arabic, "2:32 PM");
    assert.match(asciiDigits, /2:32/);
  });

  it("an unknown time zone falls back to UTC instead of breaking the page", () => {
    assert.equal(formatClockTime(READY_AT, "en", "Not/AZone"), "11:32 AM");
  });
});

describe("FR-12 document title", () => {
  it("names the order, and says READY when it is ready", () => {
    assert.equal(documentTitle("en", "preparing", "42"), "Order 42");
    assert.equal(documentTitle("en", "ready", "42"), "Ready: order 42");
    assert.ok(documentTitle("ar", "ready", "42").includes("42"));
  });
});

describe("FR-09 device labels", () => {
  it("this phone first-class, others numbered in list order; no ids or order numbers in labels", () => {
    const labels = deviceLabels(
      [
        { id: "a", createdAt: "1", isThisDevice: false },
        { id: "b", createdAt: "2", isThisDevice: true },
        { id: "c", createdAt: "3", isThisDevice: false },
      ],
      "en",
    );
    assert.deepEqual(labels, [
      { id: "a", label: "Other phone 1", isThisDevice: false },
      { id: "b", label: "This phone", isThisDevice: true },
      { id: "c", label: "Other phone 2", isThisDevice: false },
    ]);
  });
});
