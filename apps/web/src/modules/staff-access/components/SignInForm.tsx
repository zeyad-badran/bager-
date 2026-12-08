/**
 * Staff sign-in form: email, password, one button, and one message area announced to screen readers.
 *
 * Module:   staff-access
 * Serves:   FR-03 (staff authenticate), FR-18 · slice 04 items 1 and 4 · WCAG 2.2 AA (labels, error tied to the
 *           fields with aria-describedby, 48 px targets, visible focus)
 * Protects: the form posts to a server action; this component never sees a token. The message is the server's one
 *           generic answer, so the page cannot tell which field was wrong.
 */
"use client";

import { useActionState, useId } from "react";
import { translate, type Locale, type MessageKey } from "../../shared";
import { signInAction, type SignInState } from "../actions";
import { SIGN_IN_LIMITS } from "../sign-in";

const INITIAL_STATE: SignInState = { messageKey: null, email: "" };

const fieldClass =
  "min-h-12 w-full rounded-lg border-2 border-slate-400 bg-white px-4 text-lg text-slate-900 " +
  "focus-visible:border-teal-700 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 " +
  "aria-invalid:border-red-700";

export function SignInForm({ locale }: { locale: Locale }) {
  const [state, formAction, isPending] = useActionState(signInAction, INITIAL_STATE);
  const id = useId();
  const t = (key: MessageKey) => translate(locale, key);
  const hasError = state.messageKey !== null;
  const errorId = `${id}-error`;

  return (
    <form action={formAction} noValidate className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-email`} className="text-base font-semibold text-slate-800">
          {t("staff.signIn.email")}
        </label>
        <input
          id={`${id}-email`}
          name="email"
          type="email"
          defaultValue={state.email}
          autoComplete="username"
          inputMode="email"
          dir="ltr"
          required
          maxLength={SIGN_IN_LIMITS.emailMaxLength}
          aria-invalid={hasError}
          aria-describedby={hasError ? errorId : undefined}
          className={`${fieldClass} text-start`}
        />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`${id}-password`} className="text-base font-semibold text-slate-800">
          {t("staff.signIn.password")}
        </label>
        <input
          id={`${id}-password`}
          name="password"
          type="password"
          autoComplete="current-password"
          required
          maxLength={SIGN_IN_LIMITS.passwordMaxLength}
          aria-invalid={hasError}
          aria-describedby={hasError ? errorId : undefined}
          className={fieldClass}
        />
      </div>
      <p id={errorId} role="alert" className="min-h-6 font-medium text-red-700">
        {hasError && state.messageKey ? t(state.messageKey) : ""}
      </p>
      <button
        type="submit"
        disabled={isPending}
        className="min-h-12 rounded-lg bg-teal-700 px-6 text-lg font-semibold text-white hover:bg-teal-800 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-70"
      >
        {isPending ? t("staff.signIn.submitting") : t("staff.signIn.submit")}
      </button>
    </form>
  );
}
