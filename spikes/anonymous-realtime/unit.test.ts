/**
 * Unit tests that need no database: token signing and checking, percentiles, the Server-Sent Events parser.
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY)
 * Serves:   FR-13, AT-03 · ADR-0006 (signed, expiring customer session token)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mintCustomerToken, signJwt, verifyJwt } from "./jwt";
import { SseParser } from "./sse-parse";
import { percentile, summarize } from "./stats";

const SECRET = "unit-test-secret-at-least-32-characters-long";
const NOW_MS = Date.UTC(2026, 11, 6, 12, 0, 0);

describe("AT-03 customer session token (HS256 JWT)", () => {
  it("round-trips: a minted token verifies and carries role anon, sid, oid and exp", () => {
    const token = mintCustomerToken({ sessionId: "s1", orderId: "o1", ttlSeconds: 60 }, SECRET, NOW_MS);
    const result = verifyJwt(token, SECRET, NOW_MS);
    assert.ok(result.ok);
    assert.equal(result.claims.role, "anon");
    assert.equal(result.claims.sid, "s1");
    assert.equal(result.claims.oid, "o1");
    assert.equal(result.claims.exp, NOW_MS / 1000 + 60);
  });

  it("rejects a changed claim (e.g. another session id) because the signature no longer matches", () => {
    const token = mintCustomerToken({ sessionId: "s1", orderId: "o1", ttlSeconds: 60 }, SECRET, NOW_MS);
    const [header, , signature] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ role: "anon", sid: "s2", oid: "o2", exp: NOW_MS / 1000 + 60 })).toString("base64url");
    assert.equal(verifyJwt(`${header}.${forged}.${signature}`, SECRET, NOW_MS).ok, false);
  });

  it("rejects a token signed with another key, alg 'none', garbage and an empty string", () => {
    const other = mintCustomerToken({ sessionId: "s1", orderId: "o1", ttlSeconds: 60 }, "another-secret-another-secret-123", NOW_MS);
    assert.equal(verifyJwt(other, SECRET, NOW_MS).ok, false);
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${Buffer.from('{"sid":"s1","exp":9999999999}').toString("base64url")}.`;
    assert.equal(verifyJwt(none, SECRET, NOW_MS).ok, false);
    assert.equal(verifyJwt("not.a.token", SECRET, NOW_MS).ok, false);
    assert.equal(verifyJwt("", SECRET, NOW_MS).ok, false);
  });

  it("expires at exp: valid one second before, invalid at exp", () => {
    const token = mintCustomerToken({ sessionId: "s1", orderId: "o1", ttlSeconds: 60 }, SECRET, NOW_MS);
    assert.equal(verifyJwt(token, SECRET, NOW_MS + 59_000).ok, true);
    assert.equal(verifyJwt(token, SECRET, NOW_MS + 60_000).ok, false);
  });

  it("a token without exp is rejected (every customer token must expire)", () => {
    assert.equal(verifyJwt(signJwt({ role: "anon", sid: "s1" }, SECRET), SECRET, NOW_MS).ok, false);
  });
});

describe("FR-13 measurement statistics", () => {
  it("nearest-rank percentiles", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    assert.equal(percentile(values, 50), 50);
    assert.equal(percentile(values, 95), 95);
    assert.equal(percentile([7], 95), 7);
  });

  it("summarize gives count, p50, p95, max; empty input gives nulls", () => {
    assert.deepEqual(summarize([30, 10, 20]), { count: 3, p50: 20, p95: 30, max: 30 });
    assert.deepEqual(summarize([]), { count: 0, p50: null, p95: null, max: null });
  });
});

describe("FR-13 Server-Sent Events parser", () => {
  it("parses events split across chunks, with id and event name", () => {
    const parser = new SseParser();
    assert.deepEqual(parser.push("id: 3\nevent: order\ndata: {\"v\""), []);
    assert.deepEqual(parser.push(":3}\n\n"), [{ id: "3", event: "order", data: '{"v":3}' }]);
  });

  it("ignores keep-alive comments and joins multi-line data", () => {
    const parser = new SseParser();
    assert.deepEqual(parser.push(": keep-alive\n\ndata: a\ndata: b\n\n"), [{ id: null, event: "message", data: "a\nb" }]);
  });

  it("accepts CRLF line endings", () => {
    assert.deepEqual(new SseParser().push("event: bye\r\ndata: x\r\n\r\n"), [{ id: null, event: "bye", data: "x" }]);
  });
});
