/**
 * "Create your restaurant": one field, for an invited person without a restaurant.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01 (invitation only: one invitation, one restaurant), FR-18 · slice 07b item 1
 */
"use client";

import { translate, type Locale } from "../../../shared";
import { createRestaurantAction } from "../actions";
import { NAME_MAX_LENGTH } from "../branch-form";
import { Field, FormMessage } from "./fields";
import { INPUT, PRIMARY_BUTTON } from "./styles";
import { useManageForm } from "./useManageForm";

export function CreateRestaurantForm({ locale }: { locale: Locale }) {
  const { formRef, state, isPending, onSubmit } = useManageForm(createRestaurantAction);
  return (
    <section className="flex max-w-prose flex-col gap-5" data-testid="create-restaurant">
      <div className="flex flex-col gap-1">
        <h1 className="text-3xl font-bold tracking-tight">{translate(locale, "staff.setup.title")}</h1>
        <p className="text-lg text-slate-600">{translate(locale, "staff.setup.hint")}</p>
      </div>
      <form ref={formRef} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <Field locale={locale} name="name" labelKey="staff.setup.name" hintKey="staff.setup.nameHint" state={state}>
          {(control) => <input {...control} type="text" dir="auto" autoComplete="organization" required maxLength={NAME_MAX_LENGTH} className={INPUT} />}
        </Field>
        <FormMessage locale={locale} state={state} />
        <button type="submit" disabled={isPending} className={PRIMARY_BUTTON}>
          {translate(locale, isPending ? "staff.manage.saving" : "staff.setup.submit")}
        </button>
      </form>
    </section>
  );
}
