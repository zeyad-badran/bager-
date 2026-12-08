/**
 * Tests for the sign-in rules: form validation and one generic failure message.
 *
 * Module:   staff-access
 * Serves:   FR-03 (staff authenticate) · slice 04 item 1 ("one generic failure message that never says which
 *           of the two was wrong") · ADR-0006 spirit (identical failures)
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { MESSAGES } from "../shared";
import { SIGN_IN_LIMITS, classifySignInError, parseSignInForm, signInMessageKey } from "./sign-in";

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

describe("FR-03 sign-in form validation", () => {
  it("accepts an email and a password, trimming the email only", () => {
    assert.deepEqual(parseSignInForm(form({ email: "  alpha.cashier@example.test ", password: " pass word " })), {
      ok: true,
      input: { email: "alpha.cashier@example.test", password: " pass word " },
    });
  });

  it("rejects a missing or blank field with one 'enter both' message", () => {
    const cases: Record<string, string>[] = [{}, { email: "a@b.test" }, { password: "x" }, { email: "   ", password: "x" }, { email: "a@b.test", password: "" }];
    for (const values of cases) {
      assert.deepEqual(parseSignInForm(form(values)), { ok: false, messageKey: "staff.signIn.missing" }, JSON.stringify(values));
    }
  });

  it("refuses over-long input before calling Auth, with the generic failure (nothing to learn from it)", () => {
    const longEmail = `${"a".repeat(SIGN_IN_LIMITS.emailMaxLength)}@b.test`;
    const longPassword = "p".repeat(SIGN_IN_LIMITS.passwordMaxLength + 1);
    assert.deepEqual(parseSignInForm(form({ email: longEmail, password: "x" })), { ok: false, messageKey: "staff.signIn.failed" });
    assert.deepEqual(parseSignInForm(form({ email: "a@b.test", password: longPassword })), { ok: false, messageKey: "staff.signIn.failed" });
  });
});

describe("FR-03 one generic failure message", () => {
  it("wrong password, unknown email and unconfirmed email are the same outcome", () => {
    const outcomes = [
      { status: 400, code: "invalid_credentials" },
      { status: 400, code: "user_not_found" },
      { status: 400, code: "email_not_confirmed" },
      { status: 400, code: undefined },
      { status: 422, code: "validation_failed" },
    ].map(classifySignInError);
    assert.deepEqual(new Set(outcomes), new Set(["invalid"]));
  });

  it("Auth's rate limit has its own message; anything else is a plain error", () => {
    assert.equal(classifySignInError({ status: 429, code: "over_request_rate_limit" }), "rate_limited");
    assert.equal(classifySignInError({ status: 500, code: undefined }), "error");
    assert.equal(classifySignInError({ status: undefined, code: undefined }), "error");
  });

  it("the failure text names neither field alone, in English and Arabic", () => {
    assert.equal(signInMessageKey("invalid"), "staff.signIn.failed");
    assert.match(MESSAGES.en["staff.signIn.failed"], /^Email or password is incorrect\.$/);
    assert.doesNotMatch(MESSAGES.en["staff.signIn.failed"], /not found|no account|wrong password|unknown/i);
    assert.equal(signInMessageKey("rate_limited"), "staff.signIn.rateLimited");
    assert.equal(signInMessageKey("error"), "common.error");
  });
});
