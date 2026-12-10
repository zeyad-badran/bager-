/**
 * Tests for the push subscribe body parser (strict validation at the boundary).
 *
 * Module:   claims
 * Serves:   FR-12, AT-11 (SSRF allowlist) · docs/code-style.md §4 (validate external input) · slice 06a item 3
 */
import { describe, expect, it } from "vitest";
import { isAllowedPushEndpoint, parsePushSubscribeBody } from "./push-subscription";
import { CUSTOMER_SETTINGS } from "./settings";

const P256DH = `B${"x".repeat(86)}`;
const AUTH = "a".repeat(22);
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";
const hosts = CUSTOMER_SETTINGS.pushHostAllowlist;

const body = (overrides: Record<string, unknown> = {}, keys: Record<string, unknown> = {}) => ({
  subscription: { endpoint: ENDPOINT, expirationTime: null, keys: { p256dh: P256DH, auth: AUTH, ...keys }, ...overrides },
  locale: "ar",
});

describe("FR-12 push subscribe body", () => {
  it("accepts the browser's PushSubscription JSON plus a locale", () => {
    expect(parsePushSubscribeBody(body(), hosts)).toEqual({ endpoint: ENDPOINT, p256dh: P256DH, auth: AUTH, locale: "ar" });
  });

  it("accepts expirationTime as a number too", () => {
    expect(parsePushSubscribeBody(body({ expirationTime: 1_765_000_000_000 }), hosts)).not.toBeNull();
  });

  it.each([
    ["no body", null],
    ["an array", []],
    ["no subscription", { locale: "en" }],
    ["an unknown locale", { ...body(), locale: "fr" }],
    ["no locale", { subscription: body().subscription }],
  ])("refuses %s", (_label, input) => {
    expect(parsePushSubscribeBody(input, hosts)).toBeNull();
  });

  it.each([
    ["http", { endpoint: "http://fcm.googleapis.com/x" }],
    ["an off-allowlist host", { endpoint: "https://push.evil.test/x" }],
    ["a look-alike host", { endpoint: "https://fcm.googleapis.com.evil.test/x" }],
    ["an IP literal", { endpoint: "https://10.0.0.1/x" }],
    ["a port", { endpoint: "https://fcm.googleapis.com:8443/x" }],
    ["a non-string endpoint", { endpoint: 42 }],
  ])("AT-11 refuses an endpoint with %s", (_label, overrides) => {
    expect(parsePushSubscribeBody(body(overrides), hosts)).toBeNull();
  });

  it.each([
    ["a short p256dh", { p256dh: "B123" }],
    ["a p256dh not starting with B (not an uncompressed point)", { p256dh: `A${"x".repeat(86)}` }],
    ["padding in p256dh", { p256dh: `B${"x".repeat(84)}==` }],
    ["a long auth", { auth: "a".repeat(23) }],
    ["non-base64url characters in auth", { auth: `${"a".repeat(21)}+` }],
    ["missing keys", { p256dh: undefined }],
  ])("refuses %s", (_label, keys) => {
    expect(parsePushSubscribeBody(body({}, keys), hosts)).toBeNull();
  });

  it("the web copy of the allowlist check accepts a one-label Windows subdomain only", () => {
    expect(isAllowedPushEndpoint("https://wns2-par02p.notify.windows.com/w/x", hosts)).toBe(true);
    expect(isAllowedPushEndpoint("https://a.b.notify.windows.com/w/x", hosts)).toBe(false);
  });
});
