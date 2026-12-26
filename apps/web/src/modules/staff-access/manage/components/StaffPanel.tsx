/**
 * The staff page's content: add a person (owner), and the list of people with access. Read-only for managers.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03 (roles), FR-02, FR-18 · slice 07b item 3 · WCAG 2.2 AA (results announced; focus is not lost when a
 *           person disappears from the list)
 * Protects: hiding the buttons from managers is a hint only; the service and RLS refuse their changes.
 */
"use client";

import { useRef, useState } from "react";
import { formatMessage, translate, type Locale } from "../../../shared";
import { addStaffAction } from "../actions";
import type { FormState } from "../form-result";
import type { StaffMember } from "../manage-service";
import { Field, FormMessage } from "./fields";
import { RoleFields, type BranchOption } from "./RoleFields";
import { StaffRow } from "./StaffRow";
import { INPUT, PANEL, PRIMARY_BUTTON } from "./styles";
import { useManageForm } from "./useManageForm";

interface StaffPanelProps {
  locale: Locale;
  restaurantId: string;
  restaurantName: string;
  members: readonly StaffMember[];
  branches: readonly BranchOption[];
  canManage: boolean;
  /** The signed-in person's email, to mark their own row. */
  ownEmail: string | null;
}

export function StaffPanel(props: StaffPanelProps) {
  const { locale, restaurantId, restaurantName, members, branches, canManage, ownEmail } = props;
  const [notice, setNotice] = useState("");
  const noticeRef = useRef<HTMLParagraphElement>(null);

  /** A row was changed or removed: its own button may be gone, so say it here and take the focus. */
  function onChanged({ messageKey, values }: FormState) {
    setNotice(messageKey === null ? "" : formatMessage(locale, messageKey, values));
    noticeRef.current?.focus();
  }

  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold tracking-tight">{translate(locale, "staff.manage.staff")}</h1>
      {canManage ? <AddStaffForm locale={locale} restaurantId={restaurantId} branches={branches} /> : <p className="text-lg text-slate-700">{translate(locale, "staff.team.readOnly")}</p>}
      <section aria-labelledby="staff-list-title" className="flex flex-col gap-4">
        <h2 id="staff-list-title" className="text-xl font-bold">
          {translate(locale, "staff.team.listTitle")}
        </h2>
        <p ref={noticeRef} role="status" tabIndex={-1} className="font-medium text-green-800 focus:outline-none" data-testid="staff-notice">
          {notice}
        </p>
        <ul className="flex flex-col gap-4" data-testid="staff-list">
          {members.map((member) => (
            <StaffRow
              key={member.membershipId}
              locale={locale}
              restaurantId={restaurantId}
              restaurantName={restaurantName}
              member={member}
              branches={branches}
              canManage={canManage}
              isSelf={ownEmail !== null && member.email.toLowerCase() === ownEmail.toLowerCase()}
              onChanged={onChanged}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

function AddStaffForm({ locale, restaurantId, branches }: { locale: Locale; restaurantId: string; branches: readonly BranchOption[] }) {
  // A new key after each success gives an empty form for the next person.
  const [round, setRound] = useState(0);
  const { formRef, state, isPending, onSubmit } = useManageForm(async (form) => {
    const result = await addStaffAction(restaurantId, form);
    if (result.status === "success") setRound((value) => value + 1);
    return result;
  });
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className={`${PANEL} flex flex-col gap-5`} data-testid="add-staff">
      <h2 className="text-xl font-bold">{translate(locale, "staff.team.addTitle")}</h2>
      <div key={round} className="flex max-w-prose flex-col gap-5">
        <Field locale={locale} name="email" labelKey="staff.team.email" hintKey="staff.team.emailHint" state={state}>
          {(control) => <input {...control} type="email" dir="ltr" inputMode="email" autoComplete="off" required className={`${INPUT} text-start`} />}
        </Field>
        <RoleFields locale={locale} state={state} branches={branches} />
      </div>
      <FormMessage locale={locale} state={state} />
      <button type="submit" disabled={isPending} className={PRIMARY_BUTTON}>
        {translate(locale, isPending ? "staff.manage.saving" : "staff.team.add")}
      </button>
    </form>
  );
}
