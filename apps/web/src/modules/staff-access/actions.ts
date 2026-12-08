/**
 * Server actions: sign in with email and password, and sign out.
 *
 * Module:   staff-access
 * Serves:   FR-03 (staff authenticate), FR-18 (saved staff locale) · slice 04 items 1 and 4
 * Protects: SECURITY: the password goes from the form straight to Supabase Auth on the server; the page never holds a
 *           token (session cookies are HttpOnly). Every failure becomes one of three messages (sign-in.ts). Next.js
 *           checks the Origin of server action posts, so another site cannot post this form.
 */
"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { STAFF_LOCALE_COOKIE, type MessageKey } from "../shared";
import { SIGN_IN_LIMITS, classifySignInError, parseSignInForm, signInMessageKey } from "./sign-in";
import { loadStaffContext } from "./staff-context";
import { createStaffRepository } from "./staff-repository";
import { STAFF_PATHS } from "./staff-route-rule";
import { createStaffServerClient } from "./supabase-user-client";

/**
 * What the sign-in form shows after a failed attempt: the message (null before the first attempt) and the email
 * typed, so the person does not have to type it again (React resets the form after an action). Never the password.
 */
export type SignInState = { readonly messageKey: MessageKey | null; readonly email: string };

/** Session cookie names written by @supabase/ssr (storage key "sb-<project ref>-auth-token", chunked as ".0", ".1"). */
const AUTH_COOKIE_PATTERN = /^sb-.+-auth-token(\.\d+)?$/;

/** One year: the locale cookie only remembers a display preference. */
const LOCALE_COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** Remember profiles.preferred_locale for staff pages (cookie scoped to /staff), or forget an old one. */
async function rememberPreferredLocale(client: Awaited<ReturnType<typeof createStaffServerClient>>): Promise<void> {
  const cookieStore = await cookies();
  try {
    const context = await loadStaffContext(createStaffRepository(client));
    if (context?.preferredLocale) {
      cookieStore.set(STAFF_LOCALE_COOKIE.name, context.preferredLocale, {
        path: STAFF_LOCALE_COOKIE.path,
        sameSite: "lax",
        httpOnly: true,
        maxAge: LOCALE_COOKIE_MAX_AGE_SECONDS,
      });
      return;
    }
  } catch {
    // The preference is a nicety: a failed read must not block a successful sign-in. Accept-Language decides.
  }
  cookieStore.delete({ name: STAFF_LOCALE_COOKIE.name, path: STAFF_LOCALE_COOKIE.path });
}

/** useActionState handler for the sign-in form. Redirects to /staff on success. */
export async function signInAction(_previous: SignInState, form: FormData): Promise<SignInState> {
  const parsed = parseSignInForm(form);
  const rawEmail = form.get("email");
  const typedEmail = typeof rawEmail === "string" ? rawEmail.slice(0, SIGN_IN_LIMITS.emailMaxLength) : "";
  if (!parsed.ok) return { messageKey: parsed.messageKey, email: typedEmail };
  let client: Awaited<ReturnType<typeof createStaffServerClient>>;
  try {
    client = await createStaffServerClient();
    const { error } = await client.auth.signInWithPassword(parsed.input);
    if (error) return { messageKey: signInMessageKey(classifySignInError({ status: error.status, code: error.code })), email: typedEmail };
  } catch {
    return { messageKey: signInMessageKey("error"), email: typedEmail };
  }
  await rememberPreferredLocale(client);
  redirect(STAFF_PATHS.home);
}

/** Sign out on this device and return to the sign-in page. */
export async function signOutAction(): Promise<void> {
  try {
    const client = await createStaffServerClient();
    // scope "local": end this browser's session only, not the person's sessions on other devices.
    await client.auth.signOut({ scope: "local" });
  } catch {
    // Even if Auth is unreachable, the cookies below are cleared and the person lands on sign-in.
  }
  const cookieStore = await cookies();
  // SECURITY: signOut keeps the session cookies when Auth cannot be reached; clear them anyway so this browser is
  // signed out whatever happened (@supabase/ssr names them sb-<project>-auth-token, possibly split into .0, .1 ...).
  for (const { name } of cookieStore.getAll()) {
    if (AUTH_COOKIE_PATTERN.test(name)) cookieStore.delete({ name, path: "/" });
  }
  cookieStore.delete({ name: STAFF_LOCALE_COOKIE.name, path: STAFF_LOCALE_COOKIE.path });
  redirect(STAFF_PATHS.signIn);
}
