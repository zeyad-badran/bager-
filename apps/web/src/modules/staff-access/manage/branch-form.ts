/**
 * Restaurant name and branch form rules, and the time zone list.
 *
 * Module:   staff-access (manage)
 * Serves:   FR-01 (restaurant name), FR-02 (branch management), FR-18 (default language) · slice 07b items 1 and 2
 * Mirrors:  restaurants_name_length, branches_name_length, branches_display_name_length, branches_locale_format and the time
 *           zone trigger (migration 20261120100100). The database decides; these checks give a message by the field first.
 */
import { isLocaleTag, isLocale, type MessageKey } from "../../shared";
import { isValidTimeZone } from "../../tenancy";
import { fieldText, type FieldError, type FormLike } from "./form-result";

export const NAME_MAX_LENGTH = 120;
/** Suggested for a new branch (slice 07b item 2). */
export const DEFAULT_TIME_ZONE = "Asia/Amman";
/** Not in every runtime's list, but Postgres knows it and it is the column's default. */
const UTC = "UTC";

export interface BranchInput {
  readonly name: string;
  /** Name customers see; null = the branch name. */
  readonly displayName: string | null;
  readonly timeZone: string;
  readonly locale: string;
  readonly isActive: boolean;
}

/** char_length() counts code points, not UTF-16 units. */
const isTooLong = (value: string) => [...value].length > NAME_MAX_LENGTH;
const error = (field: string, messageKey: MessageKey): FieldError => ({ ok: false, field, messageKey });

export function parseRestaurantName(form: FormLike): { ok: true; name: string } | FieldError {
  const name = fieldText(form, "name").trim();
  return name === "" || isTooLong(name) ? error("name", "staff.manage.error.name") : { ok: true, name };
}

export function parseBranchForm(form: FormLike): { ok: true; input: BranchInput } | FieldError {
  const name = fieldText(form, "name").trim();
  const displayName = fieldText(form, "displayName").trim();
  const timeZone = fieldText(form, "timeZone");
  const locale = fieldText(form, "locale");
  if (name === "" || isTooLong(name)) return error("name", "staff.manage.error.name");
  if (isTooLong(displayName)) return error("displayName", "staff.manage.error.name");
  if (!isValidTimeZone(timeZone)) return error("timeZone", "staff.manage.error.timeZone");
  if (!isLocaleTag(locale) || !isLocale(locale.split("-")[0])) return error("locale", "staff.manage.error.locale");
  return { ok: true, input: { name, displayName: displayName || null, timeZone, locale, isActive: form.get("isActive") === "on" } };
}

/**
 * The time zones to choose from, grouped by region ("Asia"), always containing `current` so that opening and saving a
 * branch never changes its zone by itself.
 */
export function timeZoneGroups(current: string): { readonly region: string; readonly zones: readonly string[] }[] {
  const all = [...new Set([...Intl.supportedValuesOf("timeZone"), UTC, current])].sort();
  const groups = new Map<string, string[]>();
  for (const zone of all) {
    const region = zone.includes("/") ? (zone.split("/")[0] ?? UTC) : UTC;
    groups.set(region, [...(groups.get(region) ?? []), zone]);
  }
  return [...groups].map(([region, zones]) => ({ region, zones }));
}
