/**
 * Tests for the push-endpoint allowlist (SSRF guard).
 *
 * Module:   notifications (supabase/functions/_shared)
 * Serves:   FR-12, AT-11 · ADR-0004 · slice 06 item 7 (allowlist cases)
 */
import { describe, expect, it } from "vitest";
import { isAllowedPushEndpoint } from "./allowlist.ts";
import { PUSH_SETTINGS } from "./settings.ts";

const hosts = PUSH_SETTINGS.allowedPushHosts;

describe("FR-12 / AT-11 push endpoint allowlist (SSRF guard)", () => {
  it.each([
    "https://fcm.googleapis.com/fcm/send/abc:APA91b",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAA",
    "https://web.push.apple.com/QK1x",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
    "https://fcm.googleapis.com",
  ])("accepts the push service endpoint %s", (endpoint) => {
    expect(isAllowedPushEndpoint(endpoint, hosts)).toBe(true);
  });

  it.each([
    ["plain http", "http://fcm.googleapis.com/fcm/send/x"],
    ["an IPv4 literal", "https://142.250.1.1/fcm/send/x"],
    ["an IPv6 literal", "https://[2a00:1450::1]/fcm/send/x"],
    ["a port", "https://fcm.googleapis.com:443/fcm/send/x"],
    ["credentials", "https://user:pw@fcm.googleapis.com/fcm/send/x"],
    ["a user name only", "https://user@fcm.googleapis.com/fcm/send/x"],
    ["a look-alike suffix", "https://fcm.googleapis.com.evil.test/fcm/send/x"],
    ["a look-alike prefix", "https://evilfcm.googleapis.com/fcm/send/x"],
    ["two labels under the wildcard", "https://a.b.notify.windows.com/w/x"],
    ["the bare wildcard suffix", "https://notify.windows.com/w/x"],
    ["an upper-case host", "https://FCM.googleapis.com/fcm/send/x"],
    ["a trailing dot", "https://fcm.googleapis.com./fcm/send/x"],
    ["whitespace", "https://fcm.googleapis.com/fcm send/x"],
    ["an unknown host", "https://push.evil.test/x"],
    ["more than 2048 characters", `https://fcm.googleapis.com/${"a".repeat(2030)}`],
    ["not a URL at all", "fcm.googleapis.com/fcm/send/x"],
  ])("refuses an endpoint with %s", (_label, endpoint) => {
    expect(isAllowedPushEndpoint(endpoint, hosts)).toBe(false);
  });

  it("refuses everything when the allowlist is empty", () => {
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com/x", [])).toBe(false);
  });

  it("refuses non-string input", () => {
    expect(isAllowedPushEndpoint(undefined, hosts)).toBe(false);
    expect(isAllowedPushEndpoint(42, hosts)).toBe(false);
  });
});
