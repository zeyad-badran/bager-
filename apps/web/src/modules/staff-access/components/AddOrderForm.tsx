/**
 * The add-order field at the top of the board: type the receipt number, press Enter or Add. Warns before adding a
 * number that is already open in the branch; after adding, the field clears and keeps focus for the next order.
 *
 * Module:   staff-access
 * Serves:   FR-06 (manual order entry; duplicate open number warning with "Add anyway"), FR-11, FR-18 (EN/AR,
 *           LTR/RTL) · owner decision 2026-12-09: disabled, with the banner, in an inactive branch · WCAG 2.2 AA (label,
 *           hint, keyboard, warning announced) · slice 05 item 3 "Add order"
 * Protects: the duplicate check here only decides whether to warn first; the server repeats it and refuses without
 *           confirmDuplicate. Ticket numbers are validated by the database (23514); its answer is shown in plain words.
 */
"use client";

import { Plus, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { formatMessage, translate, type Locale } from "../../shared";
import type { CommandOutcome } from "../board-commands";
import { isDuplicateOpenTicket, type BoardOrder } from "../board-view";

interface AddOrderFormProps {
  locale: Locale;
  /** False in an inactive branch: the field shows, disabled, with its reason. */
  isEnabled: boolean;
  isBusy: boolean;
  orders: readonly BoardOrder[];
  onAdd: (ticketNumber: string, confirmDuplicate: boolean) => Promise<CommandOutcome | null>;
}

export function AddOrderForm({ locale, isEnabled, isBusy, orders, onAdd }: AddOrderFormProps) {
  const [value, setValue] = useState("");
  const [duplicate, setDuplicate] = useState<string | null>(null);
  const [added, setAdded] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const inputId = useId();
  const hintId = useId();

  useEffect(() => {
    if (duplicate !== null) cancelRef.current?.focus();
  }, [duplicate]);

  async function send(ticketNumber: string, confirmDuplicate: boolean) {
    const outcome = await onAdd(ticketNumber, confirmDuplicate);
    if (outcome === "duplicate") {
      setDuplicate(ticketNumber); // the server saw an open duplicate this board had not shown yet
      return;
    }
    if (outcome === "done") {
      setValue("");
      setAdded(formatMessage(locale, "staff.board.add.added", { number: ticketNumber.trim() }));
    }
    setDuplicate(null);
    inputRef.current?.focus();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (isBusy || duplicate !== null) return;
    const ticketNumber = value;
    if (ticketNumber.trim() === "") return inputRef.current?.focus();
    setAdded("");
    if (isDuplicateOpenTicket(orders, ticketNumber)) return setDuplicate(ticketNumber);
    void send(ticketNumber, false);
  }

  function cancelDuplicate() {
    setDuplicate(null);
    inputRef.current?.focus();
    inputRef.current?.select();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2 rounded-2xl border-2 border-slate-300 bg-white p-4" data-testid="add-order">
      <label htmlFor={inputId} className="text-lg font-bold text-slate-900">
        {translate(locale, "staff.board.add.label")}
      </label>
      <div className="flex flex-wrap gap-3">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          dir="auto"
          inputMode="text"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={value}
          disabled={!isEnabled}
          aria-describedby={hintId}
          onChange={(event) => {
            setValue(event.target.value);
            setDuplicate(null);
          }}
          className="min-h-14 min-w-0 flex-1 basis-48 rounded-xl border-2 border-slate-400 bg-white px-4 text-3xl font-bold tabular-nums focus-visible:border-teal-700 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:bg-slate-100"
        />
        <button
          type="submit"
          disabled={!isEnabled || isBusy}
          aria-busy={isBusy}
          className="inline-flex min-h-14 items-center gap-2 rounded-xl bg-teal-700 px-6 text-xl font-bold text-white hover:bg-teal-800 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Plus aria-hidden="true" className="size-6" />
          {translate(locale, "staff.board.add.submit")}
        </button>
      </div>
      <p id={hintId} className="text-slate-700">
        {translate(locale, isEnabled ? "staff.board.add.hint" : "staff.board.add.inactive")}
      </p>
      <p aria-live="polite" className="sr-only" data-testid="add-announcer">
        {added}
      </p>

      {duplicate !== null ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border-2 border-amber-500 bg-amber-50 p-4 text-amber-950" data-testid="duplicate-warning">
          <p className="flex items-start gap-2 text-lg font-semibold">
            <TriangleAlert aria-hidden="true" className="mt-1 size-5 shrink-0" />
            {translate(locale, "staff.board.add.duplicate")}
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              ref={cancelRef}
              type="button"
              onClick={cancelDuplicate}
              className="inline-flex min-h-12 items-center rounded-lg border-2 border-slate-500 bg-white px-5 font-semibold text-slate-900 hover:bg-slate-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              {translate(locale, "staff.board.add.duplicateCancel")}
            </button>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void send(duplicate, true)}
              className="inline-flex min-h-12 items-center rounded-lg bg-amber-800 px-5 font-semibold text-white hover:bg-amber-900 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-amber-900 disabled:opacity-60"
            >
              {translate(locale, "staff.board.add.duplicateConfirm")}
            </button>
          </div>
        </div>
      ) : null}
    </form>
  );
}
