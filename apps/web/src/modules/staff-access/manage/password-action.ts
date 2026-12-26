/**
 * Server action: change my own password.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03 (staff authenticate) · slice 07b item 4 ("for any signed-in staff member, their own session")
 * Protects: SECURITY: the current password is checked first, so someone who finds an unlocked counter tablet cannot take over
 *           the account. The change runs in the person's own session, never with the service-role key. Passwords are
 *           never logged and never sent back to the page.
 */
"use server";

import { redirect } from "next/navigation";
import { classifySignInError, signInMessageKey } from "../sign-in";
import { logFailure } from "../staff-http";
import { STAFF_PATHS } from "../staff-route-rule";
import { createStaffServerClient } from "../supabase-user-client";
import { formError, formSuccess, type FormState } from "./form-result";
import { parsePasswordForm, passwordErrorKey, type PasswordInput } from "./password-form";

/** null = nobody is signed in. */
async function changePassword({ current, next }: PasswordInput): Promise<FormState | null> {
  const client = await createStaffServerClient();
  const { data } = await client.auth.getUser();
  if (!data.user?.email) return null;

  // Signing in again is how Supabase Auth checks a password. It replaces this browser's session with a fresh one.
  const check = await client.auth.signInWithPassword({ email: data.user.email, password: current });
  if (check.error) {
    const reason = classifySignInError(check.error);
    return reason === "invalid" ? formError("staff.password.currentWrong", "currentPassword") : formError(signInMessageKey(reason));
  }
  const change = await client.auth.updateUser({ password: next });
  if (change.error) {
    const messageKey = passwordErrorKey(change.error);
    return formError(messageKey, messageKey.startsWith("staff.password.") ? "newPassword" : null);
  }
  return formSuccess("staff.password.done");
}

export async function changePasswordAction(form: FormData): Promise<FormState> {
  const parsed = parsePasswordForm(form);
  if (!parsed.ok) return formError(parsed.messageKey, parsed.field);
  let state: FormState | null;
  try {
    state = await changePassword(parsed.input);
  } catch (error) {
    logFailure("change_password", error);
    return formError("common.error");
  }
  if (state === null) redirect(STAFF_PATHS.signIn);
  return state;
}
