/**
 * Tests for the staff route rule applied to every /staff and /api/staff request (proxy.ts).
 *
 * Module:   staff-access
 * Serves:   FR-03 (permissions enforced server-side), AT-11 (no data without a session) · slice 04 item 1
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { STAFF_PATHS, STAFF_UNAUTHORIZED_BODY, decideStaffRoute } from "./staff-route-rule";

describe("FR-03 unauthenticated access to staff pages and routes", () => {
  it("any /staff page redirects to sign-in when nobody is signed in", () => {
    for (const path of ["/staff", "/staff/", "/staff/20000000-0000-4000-8000-000000000001", "/staff/x/y"]) {
      assert.deepEqual(decideStaffRoute(path, false), { kind: "redirect", location: STAFF_PATHS.signIn }, path);
    }
  });

  it("the sign-in page itself is open", () => {
    assert.deepEqual(decideStaffRoute(STAFF_PATHS.signIn, false), { kind: "continue" });
  });

  it("any /api/staff route answers 401 with the same body", () => {
    for (const path of ["/api/staff", "/api/staff/session", "/api/staff/anything/else"]) {
      assert.deepEqual(decideStaffRoute(path, false), { kind: "unauthorized" }, path);
    }
    assert.equal(STAFF_UNAUTHORIZED_BODY, '{"error":"UNAUTHORIZED"}');
  });

  it("a signed-in person continues, and the sign-in page sends them on to /staff", () => {
    assert.deepEqual(decideStaffRoute("/staff", true), { kind: "continue" });
    assert.deepEqual(decideStaffRoute("/api/staff/session", true), { kind: "continue" });
    assert.deepEqual(decideStaffRoute(STAFF_PATHS.signIn, true), { kind: "redirect", location: STAFF_PATHS.home });
  });

  it("paths that only look similar are not staff paths", () => {
    for (const path of ["/staffing", "/api/staffroom", "/b/x", "/order"]) assert.deepEqual(decideStaffRoute(path, false), { kind: "continue" }, path);
  });
});
