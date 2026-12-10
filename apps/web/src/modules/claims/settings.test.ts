/**
 * Tests for the customer settings: the defaults the spec and ADRs name, and their sanity rules.
 *
 * Module:   claims
 * Serves:   FR-08, FR-09, FR-13, AT-03, AT-04 · ADR-0006 (limits and cap are settings), ADR-0007 §1
 *           (poll about every 5 s, returned by the server) · slice 03 item 2
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { CUSTOMER_SETTINGS } from "./settings";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

describe("slice 03 customer settings (FR-13, AT-03, AT-04)", () => {
  it("ADR-0007 polls about every 5 seconds", () => {
    assert.equal(CUSTOMER_SETTINGS.pollIntervalMs, 5 * SECOND);
  });

  it("ADR-0006 session TTL 6 h, device cap 5, grace after close 10 min", () => {
    assert.equal(CUSTOMER_SETTINGS.sessionTtlMs, 6 * HOUR);
    assert.equal(CUSTOMER_SETTINGS.deviceCap, 5);
    assert.equal(CUSTOMER_SETTINGS.graceAfterCloseMs, 10 * MINUTE);
  });

  it("AT-03 rate limits: 10 per IP, 10 per device, 300 per branch, per 10 minutes", () => {
    assert.deepEqual(CUSTOMER_SETTINGS.rateLimits, {
      windowMs: 10 * MINUTE,
      perIp: 10,
      perDevice: 10,
      perBranch: 300,
    });
  });

  it("AT-03 every claim answer takes at least 300 ms", () => {
    assert.equal(CUSTOMER_SETTINGS.minClaimResponseMs, 300);
  });

  it("ADR-0007 notifications stay off in slice 03 (nothing sends one yet)", () => {
    assert.equal(CUSTOMER_SETTINGS.notificationsEnabled, false);
  });

  it("FR-12 / AT-11 slice 06: the push host allowlist names the four push services; subscribe bodies stay small", () => {
    assert.deepEqual([...CUSTOMER_SETTINGS.pushHostAllowlist], [
      "fcm.googleapis.com",
      "updates.push.services.mozilla.com",
      "web.push.apple.com",
      "*.notify.windows.com",
    ]);
    assert.ok(Object.isFrozen(CUSTOMER_SETTINGS.pushHostAllowlist));
    assert.equal(CUSTOMER_SETTINGS.pushBodyMaxBytes, 4_096);
  });

  it("the ticket number limit matches the orders_ticket_number_length constraint (20)", () => {
    assert.equal(CUSTOMER_SETTINGS.ticketNumberMaxLength, 20);
  });

  it("is frozen, including the nested rate limits, so no code can change a setting at runtime", () => {
    assert.ok(Object.isFrozen(CUSTOMER_SETTINGS));
    assert.ok(Object.isFrozen(CUSTOMER_SETTINGS.rateLimits));
  });

  it("is internally consistent: positive whole numbers, and a session outlives the poll interval", () => {
    const numbers = [
      CUSTOMER_SETTINGS.pollIntervalMs,
      CUSTOMER_SETTINGS.sessionTtlMs,
      CUSTOMER_SETTINGS.deviceCap,
      CUSTOMER_SETTINGS.graceAfterCloseMs,
      CUSTOMER_SETTINGS.minClaimResponseMs,
      CUSTOMER_SETTINGS.deviceCookieMaxAgeMs,
      ...Object.values(CUSTOMER_SETTINGS.rateLimits),
    ];
    for (const value of numbers) assert.ok(Number.isInteger(value) && value > 0, `${value} must be a positive integer`);
    assert.ok(CUSTOMER_SETTINGS.sessionTtlMs > CUSTOMER_SETTINGS.pollIntervalMs);
    assert.ok(CUSTOMER_SETTINGS.rateLimits.perBranch >= CUSTOMER_SETTINGS.rateLimits.perIp);
  });
});
