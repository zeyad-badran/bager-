/**
 * Tests for reading the caller's IP (a rate-limit key only).
 *
 * Module:   claims
 * Serves:   AT-03 (rate limit per IP) · ADR-0006 · ADR-0003 (Proposed: which proxy header is trusted) · slice 03 item 2
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { UNKNOWN_CLIENT_IP, clientIpFromHeaders } from "./client-ip";

const withXff = (value: string) => new Headers({ "x-forwarded-for": value });

describe("AT-03 client IP for the rate limit", () => {
  it("uses the entry the nearest proxy appended (the last one), not one the client typed", () => {
    assert.equal(clientIpFromHeaders(withXff("1.1.1.1, 203.0.113.9")), "203.0.113.9");
  });

  it("reads a single entry, trimmed", () => {
    assert.equal(clientIpFromHeaders(withXff("  198.51.100.4 ")), "198.51.100.4");
  });

  it("accepts IPv6 and normalises its case", () => {
    assert.equal(clientIpFromHeaders(withXff("2001:DB8::1")), "2001:db8::1");
  });

  it("falls back to one shared 'unknown' key when the header is missing or not an IP", () => {
    assert.equal(clientIpFromHeaders(new Headers()), UNKNOWN_CLIENT_IP);
    assert.equal(clientIpFromHeaders(withXff("not-an-ip")), UNKNOWN_CLIENT_IP);
    assert.equal(clientIpFromHeaders(withXff("1.1.1.1, ")), UNKNOWN_CLIENT_IP);
  });
});
