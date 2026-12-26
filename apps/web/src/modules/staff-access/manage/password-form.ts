/**
 * Change-password form rules, and the message for each Supabase Auth refusal.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03 (staff authenticate) · slice 07b item 4
 * Mirrors:  minimum_password_length = 10 (supabase/config.toml, and the hosted setting in docs/manual-test-onboarding.md).
 */
import type { MessageKey } from "../../shared";
import { classifySignInError, signInMessageKey } from "../sign-in";
import { fieldText, type FieldError, type FormLike } from "./form-result";

export const PASSWORD_MIN_LENGTH = 10;
/** bcrypt, which Supabase Auth uses, ignores everything after 72 bytes. */
export const PASSWORD_MAX_BYTES = 72;

export interface PasswordInput {
  readonly current: string;
  readonly next: string;
}

const error = (field: string, messageKey: MessageKey): FieldError => ({ ok: false, field, messageKey });

/** Passwords are taken exactly as typed: spaces count. */
export function parsePasswordForm(form: FormLike): { ok: true; input: PasswordInput } | FieldError {
  const current = fieldText(form, "currentPassword");
  const next = fieldText(form, "newPassword");
  if (current === "") return error("currentPassword", "staff.password.currentMissing");
  if ([...next].length < PASSWORD_MIN_LENGTH) return error("newPassword", "staff.password.weak");
  if (new TextEncoder().encode(next).length > PASSWORD_MAX_BYTES) return error("newPassword", "staff.password.tooLong");
  if (next === current) return error("newPassword", "staff.password.same");
  if (fieldText(form, "repeatPassword") !== next) return error("repeatPassword", "staff.password.mismatch");
  return { ok: true, input: { current, next } };
}

/** Why Auth refused the NEW password. Status and code only, never Auth's own text. */
export function passwordErrorKey(refusal: { status: number | undefined; code: string | undefined }): MessageKey {
  if (refusal.code === "weak_password") return "staff.password.weak";
  if (refusal.code === "same_password") return "staff.password.same";
  return classifySignInError(refusal) === "rate_limited" ? signInMessageKey("rate_limited") : "common.error";
}
