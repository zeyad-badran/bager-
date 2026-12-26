/**
 * Change-password rules and what each Supabase Auth refusal means.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03 (staff authenticate) · slice 07b item 4 · mirrors minimum_password_length = 10 (supabase/config.toml)
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { passwordErrorKey, parsePasswordForm } from "./password-form";

const form = (current: string, next: string, repeat = next) => new Map(Object.entries({ currentPassword: current, newPassword: next, repeatPassword: repeat }));
const fieldOf = (result: ReturnType<typeof parsePasswordForm>) => (result.ok ? null : result.field);

describe("FR-03 change my password", () => {
  it("accepts 10 or more characters and takes the text exactly as typed", () => {
    assert.deepEqual(parsePasswordForm(form("old", " ten chars ")), { ok: true, input: { current: "old", next: " ten chars " } });
  });

  it("names the field to fix", () => {
    assert.equal(fieldOf(parsePasswordForm(form("", "long enough 1"))), "currentPassword");
    assert.equal(fieldOf(parsePasswordForm(form("old", "nine char"))), "newPassword");
    assert.equal(fieldOf(parsePasswordForm(form("old", "long enough 1", "long enough 2"))), "repeatPassword");
    assert.equal(fieldOf(parsePasswordForm(form("same password", "same password"))), "newPassword");
  });

  it("refuses more than 72 bytes: bcrypt ignores the rest", () => {
    assert.equal(fieldOf(parsePasswordForm(form("old", "x".repeat(73)))), "newPassword");
    assert.equal(fieldOf(parsePasswordForm(form("old", "ك".repeat(37)))), "newPassword", "74 bytes in 37 letters");
    assert.equal(parsePasswordForm(form("old", "x".repeat(72))).ok, true);
  });

  it("maps Auth refusals; anything unknown is the general error, never 'changed'", () => {
    assert.equal(passwordErrorKey({ status: 422, code: "weak_password" }), "staff.password.weak");
    assert.equal(passwordErrorKey({ status: 422, code: "same_password" }), "staff.password.same");
    assert.equal(passwordErrorKey({ status: 429, code: "over_request_rate_limit" }), "staff.signIn.rateLimited");
    assert.equal(passwordErrorKey({ status: 500, code: undefined }), "common.error");
  });
});
