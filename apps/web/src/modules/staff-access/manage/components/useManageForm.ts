/**
 * Send a management form to its server action, keep what was typed, and move focus to the field to correct.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02, FR-03 · slice 07b · WCAG 2.2 AA (3.3.1 error identification; focus goes to the invalid field)
 *
 * The form is sent from onSubmit, not from `action={...}`: React empties a form after an `action`, so one wrong field would
 * throw away the other answers.
 */
"use client";

import { startTransition, useActionState, useEffect, useRef, type FormEvent } from "react";
import { IDLE_FORM, type FormState } from "../form-result";

export function useManageForm(send: (form: FormData) => Promise<FormState>) {
  const formRef = useRef<HTMLFormElement>(null);
  const [state, dispatch, isPending] = useActionState((_previous: FormState, form: FormData) => send(form), IDLE_FORM);

  useEffect(() => {
    if (state.status !== "error" || state.field === null) return;
    const field = formRef.current?.elements.namedItem(state.field);
    if (field instanceof HTMLElement) field.focus();
  }, [state]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isPending) return; // no double submit
    const form = new FormData(event.currentTarget);
    startTransition(() => dispatch(form));
  }

  return { formRef, state, isPending, onSubmit };
}
