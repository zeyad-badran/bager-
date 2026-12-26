/**
 * Add or edit a branch: names, time zone, default language, active or not. There is no delete (slice 07b item 2).
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02 (branch management), FR-18 · slice 07b item 2
 *
 * The time zone list comes from the server as a prop: the browser's own list can differ, and the two must match.
 */
"use client";

import { LOCALES, translate, type Locale, type MessageKey } from "../../../shared";
import { createBranchAction, updateBranchAction } from "../actions";
import { NAME_MAX_LENGTH, type BranchInput } from "../branch-form";
import { Field, FormMessage } from "./fields";
import { INPUT, PRIMARY_BUTTON } from "./styles";
import { useManageForm } from "./useManageForm";

const LOCALE_KEYS: Readonly<Record<Locale, MessageKey>> = { en: "staff.branch.locale.en", ar: "staff.branch.locale.ar" };

interface BranchFormProps {
  locale: Locale;
  restaurantId: string;
  /** null = a new branch. */
  branchId: string | null;
  initial: BranchInput;
  timeZones: readonly { readonly region: string; readonly zones: readonly string[] }[];
}

export function BranchForm({ locale, restaurantId, branchId, initial, timeZones }: BranchFormProps) {
  const { formRef, state, isPending, onSubmit } = useManageForm((form) =>
    branchId === null ? createBranchAction(restaurantId, form) : updateBranchAction(restaurantId, branchId, form),
  );
  // A regional tag saved earlier (ar-JO) stays selectable, so saving the form does not change it by itself.
  const isRegional = !(LOCALES as readonly string[]).includes(initial.locale);
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex max-w-prose flex-col gap-5" data-testid="branch-form">
      <Field locale={locale} name="name" labelKey="staff.branch.name" hintKey="staff.branch.nameHint" state={state}>
        {(control) => <input {...control} type="text" dir="auto" autoComplete="off" required maxLength={NAME_MAX_LENGTH} defaultValue={initial.name} className={INPUT} />}
      </Field>
      <Field locale={locale} name="displayName" labelKey="staff.branch.displayName" hintKey="staff.branch.displayNameHint" state={state}>
        {(control) => <input {...control} type="text" dir="auto" autoComplete="off" maxLength={NAME_MAX_LENGTH} defaultValue={initial.displayName ?? ""} className={INPUT} />}
      </Field>
      <Field locale={locale} name="timeZone" labelKey="staff.branch.timeZone" state={state}>
        {(control) => (
          <select {...control} defaultValue={initial.timeZone} dir="ltr" className={`${INPUT} text-start`}>
            {timeZones.map(({ region, zones }) => (
              <optgroup key={region} label={region}>
                {zones.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone.replaceAll("_", " ")}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
      </Field>
      <Field locale={locale} name="locale" labelKey="staff.branch.locale" state={state}>
        {(control) => (
          <select {...control} defaultValue={initial.locale} className={INPUT}>
            {isRegional ? <option value={initial.locale}>{initial.locale}</option> : null}
            {LOCALES.map((code) => (
              <option key={code} value={code}>
                {translate(locale, LOCALE_KEYS[code])}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="flex items-start gap-3">
        <input id="branch-is-active" name="isActive" type="checkbox" defaultChecked={initial.isActive} aria-describedby="branch-is-active-hint" className="mt-1 size-6 shrink-0 accent-teal-700 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700" />
        <div className="flex flex-col gap-1">
          <label htmlFor="branch-is-active" className="text-lg font-semibold text-slate-800">
            {translate(locale, "staff.branch.isActive")}
          </label>
          <p id="branch-is-active-hint" className="text-slate-600">
            {translate(locale, "staff.branch.isActiveHint")}
          </p>
        </div>
      </div>
      <FormMessage locale={locale} state={state} />
      <button type="submit" disabled={isPending} className={PRIMARY_BUTTON}>
        {translate(locale, isPending ? "staff.manage.saving" : branchId === null ? "staff.branch.add" : "staff.branch.save")}
      </button>
    </form>
  );
}
