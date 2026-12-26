/**
 * The printed QR's address: only an https (or localhost) PUBLIC_BASE_URL is accepted.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-07 (the branch QR) · slice 07b item 5
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { branchEntryUrl, readPublicBaseUrl } from "./public-base-url";

describe("FR-07 PUBLIC_BASE_URL", () => {
  it("accepts https and drops a trailing slash", () => {
    assert.deepEqual(readPublicBaseUrl("https://pager.example.com/"), { ok: true, origin: "https://pager.example.com", isLocal: false });
    assert.deepEqual(readPublicBaseUrl("  https://pager.example.com:8443 "), { ok: true, origin: "https://pager.example.com:8443", isLocal: false });
  });

  it("accepts http on this computer only", () => {
    for (const url of ["http://localhost:3000", "http://127.0.0.1:3100", "http://[::1]:3000"]) {
      assert.deepEqual(readPublicBaseUrl(url), { ok: true, origin: url, isLocal: true });
    }
    for (const url of ["http://pager.example.com", "http://192.168.1.20:3000", "http://localhost.example.com", "ftp://localhost"]) {
      assert.deepEqual(readPublicBaseUrl(url), { ok: false, reason: "insecure" }, url);
    }
  });

  it("missing or unusable values say so", () => {
    assert.deepEqual(readPublicBaseUrl(undefined), { ok: false, reason: "missing" });
    assert.deepEqual(readPublicBaseUrl("   "), { ok: false, reason: "missing" });
    for (const url of ["pager.example.com", "https://", "https://pager.example.com/app", "https://user:pw@pager.example.com", "https://pager.example.com/?a=1", "https://pager.example.com/#x"]) {
      assert.deepEqual(readPublicBaseUrl(url), { ok: false, reason: "invalid" }, url);
    }
  });

  it("the link is <PUBLIC_BASE_URL>/b/<branchId>", () => {
    assert.equal(branchEntryUrl("https://pager.example.com", "20000000-0000-4000-8000-000000000001"), "https://pager.example.com/b/20000000-0000-4000-8000-000000000001");
  });
});
