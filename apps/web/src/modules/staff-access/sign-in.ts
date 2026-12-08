/**
 * Sign-in rules: validate the form, and turn any Supabase Auth failure into one of three outcomes.
 *
 * Module:   staff-access
 * Serves:   FR-03 (staff authenticate) · slice 04 item 1 ("one generic failure message that never says which of
 *           the two was wrong")
 * Protects: SECURITY: a wrong password, an unknown email and an unconfirmed account are the SAME outcome, so the
 *           page cannot be used to find out which emails have accounts.
 */
import type { MessageKey } from "../shared";

/** Input limits checked before Auth is called. 254 is the longest valid email address (RFC 5321); 128 is generous. */
export const SIGN_IN_LIMITS = { emailMaxLength: 254, passwordMaxLength: 128 } as const;

export interface SignInInput {
  readonly email: string;
  readonly password: string;
}

export type SignInOutcome = "ok" | "invalid" | "rate_limited" | "error";

/** Anything with FormData's `get`. */
interface FormLike {
  get(name: string): unknown;
}

const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_SERVER_ERROR_MIN = 500;

/**
 * Read and check the sign-in form. The email is trimmed; the password is taken exactly as typed.
 * Too-long values get the generic failure: telling the visitor "too long" would add nothing useful.
 */
export function parseSignInForm(form: FormLike): { ok: true; input: SignInInput } | { ok: false; messageKey: MessageKey } {
  const rawEmail = form.get("email");
  const password = form.get("password");
  const email = typeof rawEmail === "string" ? rawEmail.trim() : "";
  if (email === "" || typeof password !== "string" || password === "") return { ok: false, messageKey: "staff.signIn.missing" };
  if (email.length > SIGN_IN_LIMITS.emailMaxLength || password.length > SIGN_IN_LIMITS.passwordMaxLength) {
    return { ok: false, messageKey: "staff.signIn.failed" };
  }
  return { ok: true, input: { email, password } };
}

/** Map a Supabase Auth error (status and code only; never the message) to an outcome. */
export function classifySignInError(error: { status: number | undefined; code: string | undefined }): Exclude<SignInOutcome, "ok"> {
  if (error.status === HTTP_TOO_MANY_REQUESTS || error.code === "over_request_rate_limit") return "rate_limited";
  if (error.status !== undefined && error.status >= HTTP_CLIENT_ERROR_MIN && error.status < HTTP_SERVER_ERROR_MIN) return "invalid";
  return "error";
}

/** The text shown under the form for a failed outcome. */
export function signInMessageKey(outcome: Exclude<SignInOutcome, "ok">): MessageKey {
  const keys: Record<Exclude<SignInOutcome, "ok">, MessageKey> = {
    invalid: "staff.signIn.failed",
    rate_limited: "staff.signIn.rateLimited",
    error: "common.error",
  };
  return keys[outcome];
}
