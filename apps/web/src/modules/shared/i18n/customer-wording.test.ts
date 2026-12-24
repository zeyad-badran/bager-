/**
 * Customer wording rules: every customer string exists in English and Arabic with the same placeholders,
 * no string promises that the phone will ring, buzz or vibrate, and no customer string claims that a notification was
 * delivered or seen.
 *
 * Module:   shared (i18n)
 * Serves:   FR-18 (localization), FR-12 / FR-13 (customer text) · ADR-0007 §5 ("notification", never "ring";
 *           a unit test fails on ring, buzz or vibrate promises) · slice 03 items 5 and 6
 *           · slice 06b item 7 (alarm, delivered, seen; the notification area's texts)
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { MESSAGES, formatMessage, type MessageKey } from "./messages";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const keys = Object.keys(MESSAGES.en) as MessageKey[];

describe("ADR-0007 §5 forbidden wording", () => {
  /** English forms of the promises the product must never make. */
  const FORBIDDEN_EN = /\b(ring|rings|ringing|rang|ringtone|buzz|buzzes|buzzing|buzzer|vibrat\w*|alarms?)\b/i;
  /** The same promises in Arabic: "يرن/رنين" (ring), "يهتز/اهتزاز" (vibrate), "طنين" (buzz), "منبّه" (alarm). */
  const FORBIDDEN_AR = /(يرن|رنين|ترن|يهتز|اهتزاز|تهتز|طنين|منب[هّ])/;
  /** Web Push proves neither (CLAUDE.md, ADR-0007 §5): customer text never says a notification was delivered or seen. */
  const FORBIDDEN_CLAIM_EN = /\b(delivered|delivery|seen)\b/i;
  const FORBIDDEN_CLAIM_AR = /(تم التسليم|تم التوصيل|تم الإيصال|شوهد|تمت المشاهدة|تمت مشاهدة)/;

  it("no English message says ring, buzz or vibrate", () => {
    const offenders = keys.filter((key) => FORBIDDEN_EN.test(MESSAGES.en[key]));
    assert.deepEqual(offenders, []);
  });

  it("no Arabic message makes the same promises", () => {
    const offenders = keys.filter((key) => FORBIDDEN_AR.test(MESSAGES.ar[key]));
    assert.deepEqual(offenders, []);
  });

  it("no customer message claims a notification was delivered or seen", () => {
    const customerKeys = keys.filter((key) => key.startsWith("customer."));
    assert.deepEqual(customerKeys.filter((key) => FORBIDDEN_CLAIM_EN.test(MESSAGES.en[key]) || FORBIDDEN_CLAIM_AR.test(MESSAGES.ar[key])), []);
    assert.ok(FORBIDDEN_CLAIM_EN.test("Notification delivered") && FORBIDDEN_CLAIM_EN.test("Seen at 14:02"));
  });

  it("AT-08 every state of the notification area has its text, and blocking keeps the page useful", () => {
    const states = keys.filter((key) => key.startsWith("customer.notify."));
    for (const state of ["canAsk", "asking", "subscribed", "denied", "error", "unsupported"]) {
      assert.ok(states.includes(`customer.notify.${state}` as MessageKey), state);
    }
    assert.equal(MESSAGES.en["customer.notify.denied" as MessageKey], "You blocked notifications. Keep this page open and you will still see your order here.");
  });

  it("the scanner itself catches the words it must catch", () => {
    for (const bad of ["Your phone will ring", "We buzz you", "It vibrates when ready", "Vibration on", "Set an alarm"]) assert.ok(FORBIDDEN_EN.test(bad), bad);
    for (const fine of ["Get a notification", "Bring your receipt", "during the evening"]) assert.equal(FORBIDDEN_EN.test(fine), false, fine);
  });

  it("customer text says notification (ADR-0007 §5) where it talks about alerts", () => {
    assert.match(MESSAGES.en["customer.install.benefit"], /notification/);
  });
});

describe("FR-18 customer strings in English and Arabic", () => {
  it("every customer key exists in both languages, non-empty", () => {
    const customerKeys = keys.filter((key) => key.startsWith("customer."));
    assert.ok(customerKeys.length > 30, `expected the customer catalogue, got ${customerKeys.length} keys`);
    for (const key of customerKeys) {
      assert.notEqual(MESSAGES.en[key].trim(), "", `en:${key}`);
      assert.notEqual(MESSAGES.ar[key].trim(), "", `ar:${key}`);
    }
  });

  it("the Arabic text is really Arabic (not an untranslated copy of the English)", () => {
    const untranslated = keys.filter((key) => key.startsWith("customer.") && MESSAGES.ar[key] === MESSAGES.en[key]);
    assert.deepEqual(untranslated, []);
  });

  it("every message uses the same placeholders in both languages", () => {
    for (const key of keys) assert.deepEqual(placeholders(MESSAGES.ar[key]), placeholders(MESSAGES.en[key]), key);
  });
});

describe("FR-18 formatMessage", () => {
  it("fills placeholders", () => {
    assert.equal(formatMessage("en", "customer.order.readySince", { time: "14:32" }), "Ready since 14:32");
    assert.ok(formatMessage("ar", "customer.order.readySince", { time: "14:32" }).includes("14:32"));
  });

  it("leaves no braces behind when a value is given, and keeps an unknown placeholder visible for tests", () => {
    assert.equal(formatMessage("en", "customer.devices.otherPhone", { n: 2 }), "Other phone 2");
    assert.equal(formatMessage("en", "customer.devices.otherPhone", {}), "Other phone {n}");
  });
});
