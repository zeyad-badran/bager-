/**
 * Class names shared by the management screens: the same look as the sign-in form and the board (no redesign in slice 07b).
 *
 * Module:   staff-access (manage)
 * Serves:   FR-02, FR-03 · WCAG 2.2 AA (44 px targets, visible focus) · docs/future-plan.md §6 (the redesign comes last)
 */
const FOCUS = "focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

export const PRIMARY_BUTTON = `inline-flex min-h-12 w-fit items-center justify-center rounded-lg bg-teal-700 px-6 text-lg font-semibold text-white hover:bg-teal-800 disabled:opacity-70 ${FOCUS}`;
export const ACTION_LINK = `inline-flex min-h-11 w-fit items-center rounded-lg border-2 border-slate-300 bg-white px-4 font-semibold text-slate-800 hover:border-slate-500 ${FOCUS}`;
export const DANGER_BUTTON = `inline-flex min-h-11 w-fit items-center rounded-lg border-2 border-red-300 bg-white px-4 font-semibold text-red-800 hover:border-red-700 ${FOCUS}`;
export const INPUT = `min-h-12 w-full rounded-lg border-2 border-slate-400 bg-white px-4 text-lg text-slate-900 focus-visible:border-teal-700 aria-invalid:border-red-700 ${FOCUS}`;
export const PANEL = "rounded-2xl border-2 border-slate-300 bg-white p-5";
export const BADGE = "rounded-md border border-slate-400 px-2 font-semibold text-slate-700";
