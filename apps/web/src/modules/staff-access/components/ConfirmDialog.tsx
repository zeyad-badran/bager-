/**
 * A modal confirmation on the native <dialog> element: focus moves into it, Escape closes it, the page behind is inert.
 * Used for "Mark collected" (the receipt check) and "Cancel order".
 *
 * Module:   staff-access
 * Serves:   FR-10 (deliberate second tap for collect and cancel), ADR-0006 (receipt check before handing over)
 *           · WCAG 2.2 AA (keyboard works, focus is kept in the dialog and returns to the page, 44 px targets)
 *           · slice 05 item 3
 *
 * No new dependency: the browser's own dialog does the focus trap and Escape (slice 05: "no new dependency").
 */
"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  confirmLabel: string;
  backLabel: string;
  /** Destructive actions (cancel) get the red confirm button. */
  tone: "primary" | "danger";
  isBusy: boolean;
  onConfirm: () => void;
  onClose: () => void;
  children: ReactNode;
  testId: string;
}

const BUTTON = "inline-flex min-h-14 flex-1 items-center justify-center rounded-xl px-5 text-lg font-bold focus-visible:outline-3 focus-visible:outline-offset-2 disabled:opacity-60";
const TONE = {
  primary: "bg-green-700 text-white hover:bg-green-800 focus-visible:outline-green-800",
  danger: "bg-red-700 text-white hover:bg-red-800 focus-visible:outline-red-800",
} as const;

export function ConfirmDialog({ open, title, confirmLabel, backLabel, tone, isBusy, onConfirm, onClose, children, testId }: ConfirmDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault(); // Escape: close through React state, so `open` stays the truth
        if (!isBusy) onClose();
      }}
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border-2 border-slate-300 bg-white p-0 text-slate-950 shadow-xl backdrop:bg-slate-950/50"
      data-testid={testId}
    >
      {open ? (
        <div className="flex flex-col gap-4 p-5">
          <h2 id={titleId} className="text-xl font-bold">
            {title}
          </h2>
          {children}
          <div className="flex flex-wrap gap-3">
            <button type="button" autoFocus onClick={onClose} disabled={isBusy} className={`${BUTTON} border-2 border-slate-400 bg-white text-slate-900 hover:bg-slate-100 focus-visible:outline-teal-700`}>
              {backLabel}
            </button>
            <button type="button" onClick={onConfirm} disabled={isBusy} aria-busy={isBusy} className={`${BUTTON} ${TONE[tone]}`}>
              {confirmLabel}
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
