/**
 * Role and place of work: used to add a person and to change their role.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-03 (roles), FR-02 (branch-scoped staff) · slice 07b item 3
 * Protects: the place starts empty for a new person: a role for the whole restaurant is always a deliberate choice.
 */
"use client";

import { useState } from "react";
import { STAFF_ROLES, type StaffRole } from "../../../identity";
import { translate, type Locale } from "../../../shared";
import { roleLabel } from "../../components/BranchPicker";
import type { FormState } from "../form-result";
import { WHOLE_RESTAURANT } from "../staff-form";
import { Field } from "./fields";
import { INPUT } from "./styles";

export interface BranchOption {
  readonly id: string;
  readonly name: string;
}

interface RoleFieldsProps {
  locale: Locale;
  state: FormState;
  branches: readonly BranchOption[];
  /** The current role when changing one. */
  initial?: { readonly role: StaffRole; readonly branchId: string | null };
}

export function RoleFields({ locale, state, branches, initial }: RoleFieldsProps) {
  const [role, setRole] = useState<string>(initial?.role ?? "");
  const initialScope = initial ? (initial.branchId ?? WHOLE_RESTAURANT) : "";
  return (
    <>
      <Field locale={locale} name="role" labelKey="staff.team.role" state={state}>
        {(control) => (
          <select {...control} value={role} onChange={(event) => setRole(event.target.value)} required className={INPUT}>
            <option value="" disabled>
              {translate(locale, "staff.team.roleChoose")}
            </option>
            {STAFF_ROLES.map((value) => (
              <option key={value} value={value}>
                {roleLabel(locale, value)}
              </option>
            ))}
          </select>
        )}
      </Field>
      {role === "owner" ? (
        <p className="text-slate-700">{translate(locale, "staff.team.ownerScope")}</p>
      ) : (
        <Field locale={locale} name="scope" labelKey="staff.team.scope" state={state}>
          {(control) => (
            <select {...control} defaultValue={initialScope} required className={INPUT}>
              <option value="" disabled>
                {translate(locale, "staff.team.scopeChoose")}
              </option>
              {branches.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
              <option value={WHOLE_RESTAURANT}>{translate(locale, "staff.team.scopeAll")}</option>
            </select>
          )}
        </Field>
      )}
    </>
  );
}
