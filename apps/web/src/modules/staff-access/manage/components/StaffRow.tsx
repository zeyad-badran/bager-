/**
 * One person in the staff list: name, email, role and place; for an owner also "Change role" and "Remove".
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03, FR-02, FR-18 · slice 07b item 3 ("change, remove with confirmation") · WCAG 2.2 AA (buttons name the
 *           person; the confirmation is the native dialog of ConfirmDialog)
 */
"use client";

import { useState, useTransition } from "react";
import { formatMessage, translate, type Locale, type MessageKey } from "../../../shared";
import { roleLabel } from "../../components/BranchPicker";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { changeStaffAction, removeStaffAction } from "../actions";
import type { FormState } from "../form-result";
import type { StaffMember } from "../manage-service";
import { FormMessage } from "./fields";
import { RoleFields, type BranchOption } from "./RoleFields";
import { ACTION_LINK, BADGE, DANGER_BUTTON, PANEL, PRIMARY_BUTTON } from "./styles";
import { useManageForm } from "./useManageForm";

interface StaffRowProps {
  locale: Locale;
  restaurantId: string;
  restaurantName: string;
  member: StaffMember;
  branches: readonly BranchOption[];
  canManage: boolean;
  isSelf: boolean;
  onChanged: (state: FormState) => void;
}

export function StaffRow({ locale, restaurantId, restaurantName, member, branches, canManage, isSelf, onChanged }: StaffRowProps) {
  const [mode, setMode] = useState<"view" | "change" | "remove">("view");
  const [removeError, setRemoveError] = useState("");
  const [isRemoving, startRemoving] = useTransition();
  const { email } = member;
  const scope =
    member.branchId === null ? translate(locale, "staff.team.scopeAll") : (branches.find((b) => b.id === member.branchId)?.name ?? translate(locale, "staff.team.scopeOther"));
  const actionName = (key: MessageKey) => formatMessage(locale, "staff.team.actionFor", { action: translate(locale, key), email });

  function remove() {
    startRemoving(async () => {
      const result = await removeStaffAction(restaurantId, member.membershipId, email);
      if (result.status === "success") return onChanged(result);
      setRemoveError(result.messageKey === null ? "" : formatMessage(locale, result.messageKey, result.values));
    });
  }

  return (
    <li className={`${PANEL} flex flex-col gap-4`} data-testid="staff-row">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="flex flex-wrap items-center gap-2 text-lg font-bold">
            <bdi className="break-all">{member.displayName ?? email}</bdi>
            {isSelf ? <span className={`${BADGE} text-base`}>{translate(locale, "staff.team.you")}</span> : null}
          </p>
          {member.displayName ? (
            <p className="break-all text-slate-600">
              <bdi>{email}</bdi>
            </p>
          ) : null}
          <p className="text-slate-800">
            {roleLabel(locale, member.role)}
            {translate(locale, "staff.team.comma")} <bdi>{scope}</bdi>
          </p>
        </div>
        {canManage && mode !== "change" ? (
          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={() => setMode("change")} aria-label={actionName("staff.team.change")} className={ACTION_LINK}>
              {translate(locale, "staff.team.change")}
            </button>
            <button type="button" onClick={() => { setRemoveError(""); setMode("remove"); }} aria-label={actionName("staff.team.remove")} className={DANGER_BUTTON}>
              {translate(locale, "staff.team.remove")}
            </button>
          </div>
        ) : null}
      </div>
      {mode === "change" ? (
        <ChangeRoleForm
          locale={locale}
          restaurantId={restaurantId}
          member={member}
          branches={branches}
          onCancel={() => setMode("view")}
          onDone={(state) => { setMode("view"); onChanged(state); }}
        />
      ) : null}
      <ConfirmDialog
        open={mode === "remove"}
        title={formatMessage(locale, "staff.team.removeTitle", { email })}
        confirmLabel={translate(locale, "staff.team.removeConfirm")}
        backLabel={translate(locale, "staff.team.removeKeep")}
        tone="danger"
        isBusy={isRemoving}
        onConfirm={remove}
        onClose={() => setMode("view")}
        testId="remove-staff"
      >
        <p>{formatMessage(locale, "staff.team.removeBody", { role: roleLabel(locale, member.role), scope })}</p>
        {isSelf ? <p className="font-semibold">{formatMessage(locale, "staff.team.removeSelf", { restaurant: restaurantName })}</p> : null}
        <p role="alert" className="font-medium text-red-700">
          {removeError}
        </p>
      </ConfirmDialog>
    </li>
  );
}

interface ChangeRoleFormProps {
  locale: Locale;
  restaurantId: string;
  member: StaffMember;
  branches: readonly BranchOption[];
  onCancel: () => void;
  onDone: (state: FormState) => void;
}

function ChangeRoleForm({ locale, restaurantId, member, branches, onCancel, onDone }: ChangeRoleFormProps) {
  const { formRef, state, isPending, onSubmit } = useManageForm(async (form) => {
    const result = await changeStaffAction(restaurantId, member.membershipId, member.email, form);
    if (result.status === "success") onDone(result);
    return result;
  });
  return (
    <form ref={formRef} onSubmit={onSubmit} noValidate className="flex max-w-prose flex-col gap-5" data-testid="change-role">
      <RoleFields locale={locale} state={state} branches={branches} initial={member} />
      <FormMessage locale={locale} state={state} />
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={isPending} className={PRIMARY_BUTTON}>
          {translate(locale, isPending ? "staff.manage.saving" : "staff.team.save")}
        </button>
        <button type="button" onClick={onCancel} disabled={isPending} className={ACTION_LINK}>
          {translate(locale, "staff.team.cancel")}
        </button>
      </div>
    </form>
  );
}
