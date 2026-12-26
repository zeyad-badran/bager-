/**
 * Form building blocks: a labelled field with hint and error, and the message line under a form.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02, FR-03, FR-18 · slice 07b · WCAG 2.2 AA (label, hint and error tied to the field; results announced)
 */
"use client";

import { useId, type ReactNode } from "react";
import { formatMessage, translate, type Locale, type MessageKey } from "../../../shared";
import type { FormState } from "../form-result";

/** What the input itself needs; spread it on the <input> or <select>. */
export interface ControlProps {
  id: string;
  name: string;
  "aria-invalid": boolean;
  "aria-describedby": string | undefined;
}

interface FieldProps {
  locale: Locale;
  name: string;
  labelKey: MessageKey;
  hintKey?: MessageKey;
  state: FormState;
  children: (control: ControlProps) => ReactNode;
}

export function Field({ locale, name, labelKey, hintKey, state, children }: FieldProps) {
  const id = useId();
  const error = state.status === "error" && state.field === name && state.messageKey !== null ? formatMessage(locale, state.messageKey, state.values) : null;
  const describedBy = [hintKey ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ");
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-base font-semibold text-slate-800">
        {translate(locale, labelKey)}
      </label>
      {children({ id, name, "aria-invalid": error !== null, "aria-describedby": describedBy || undefined })}
      {hintKey ? (
        <p id={`${id}-hint`} className="text-slate-600">
          {translate(locale, hintKey)}
        </p>
      ) : null}
      {error ? (
        <p id={`${id}-error`} className="font-medium text-red-700" data-testid={`error-${name}`}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** The result of the whole form. Errors that belong to a field are shown by that field, which also gets the focus. */
export function FormMessage({ locale, state }: { locale: Locale; state: FormState }) {
  const text = state.messageKey !== null && state.field === null ? formatMessage(locale, state.messageKey, state.values) : "";
  return (
    <div>
      <p role="alert" className="font-medium text-red-700">
        {state.status === "error" ? text : ""}
      </p>
      <p role="status" className="font-medium text-green-800">
        {state.status === "success" ? text : ""}
      </p>
    </div>
  );
}
