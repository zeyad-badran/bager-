/**
 * Shapes shared by the management forms: a parsed form, and what a form shows after it was sent.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01, FR-02, FR-03, FR-18 · slice 07b · WCAG 2.2 AA (an error names its field, so focus can move there)
 */
import type { MessageKey } from "../../shared";

/** Anything with FormData's `get`. */
export interface FormLike {
  get(name: string): unknown;
}

/** A field's text, or "" when it is missing or not text. */
export function fieldText(form: FormLike, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
}

export interface FieldError {
  readonly ok: false;
  /** `name` of the input to correct. */
  readonly field: string;
  readonly messageKey: MessageKey;
}

/** The answer of a management server action. `values` fill the message's placeholders. */
export interface FormState {
  readonly status: "idle" | "success" | "error";
  readonly messageKey: MessageKey | null;
  readonly field: string | null;
  readonly values: Readonly<Record<string, string>>;
}

export const IDLE_FORM: FormState = { status: "idle", messageKey: null, field: null, values: {} };

export function formError(messageKey: MessageKey, field: string | null = null, values: Record<string, string> = {}): FormState {
  return { status: "error", messageKey, field, values };
}

export function formSuccess(messageKey: MessageKey, values: Record<string, string> = {}): FormState {
  return { status: "success", messageKey, field: null, values };
}
