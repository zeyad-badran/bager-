/**
 * Change my password: the current one, the new one, and the new one again.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03 (staff authenticate), FR-18 · slice 07b item 4 · WCAG 2.2 AA (paste and password managers work)
 */
"use client";

import { useState } from "react";
import { translate, type Locale, type MessageKey } from "../../../shared";
import { changePasswordAction } from "../password-action";
import { Field, FormMessage } from "./fields";
import { INPUT, PRIMARY_BUTTON } from "./styles";
import { useManageForm } from "./useManageForm";

const FIELDS: readonly { name: string; labelKey: MessageKey; hintKey?: MessageKey; autoComplete: string }[] = [
  { name: "currentPassword", labelKey: "staff.password.current", autoComplete: "current-password" },
  { name: "newPassword", labelKey: "staff.password.new", hintKey: "staff.password.newHint", autoComplete: "new-password" },
  { name: "repeatPassword", labelKey: "staff.password.repeat", autoComplete: "new-password" },
];

export function PasswordForm({ locale, email }: { locale: Locale; email: string }) {
  // A new key after a success empties the fields: no password stays on the screen of a shared tablet.
  const [round, setRound] = useState(0);
  const { formRef, state, isPending, onSubmit } = useManageForm(async (form) => {
    const result = await changePasswordAction(form);
    if (result.status === "success") setRound((value) => value + 1);
    return result;
  });
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex max-w-sm flex-col gap-5" data-testid="password-form">
      {/* Tells a password manager which account this is. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <div key={round} className="flex flex-col gap-5">
        {FIELDS.map(({ name, labelKey, hintKey, autoComplete }) => (
          <Field key={name} locale={locale} name={name} labelKey={labelKey} hintKey={hintKey} state={state}>
            {(control) => <input {...control} type="password" autoComplete={autoComplete} required className={INPUT} />}
          </Field>
        ))}
      </div>
      <FormMessage locale={locale} state={state} />
      <button type="submit" disabled={isPending} className={PRIMARY_BUTTON}>
        {translate(locale, isPending ? "staff.manage.saving" : "staff.password.submit")}
      </button>
    </form>
  );
}
