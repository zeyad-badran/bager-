/**
 * The queue board: NEW, PREPARING and READY columns (one column at a time with a tab bar on a phone), the add-order
 * field, the status buttons with their confirmations, ticket search, "Recently closed", read-only and inactive
 * states, live updates by polling, and polite announcements.
 *
 * Module:   staff-access
 * Serves:   FR-11 (staff queue board), FR-10 (columns follow blueprint §5.1), AT-09 (no optimistic UI: the board shows
 *           only server answers), FR-18 (EN/AR, LTR/RTL with logical properties) · ADR-0007 (polling, no Realtime)
 *           · WCAG 2.2 AA (44 px targets, visible focus, never colour alone, aria-live="polite") · slice 05 item 3
 *
 * Writes (slice 05b): every write sends the version the card showed; the board then refreshes from the server, so a
 * card moves only when the server has answered (no optimistic UI). Conflicts show a message, never a retry (AT-09).
 * Inactive branch (owner decision 2026-12-09): the status buttons stay, only the add field is disabled.
 */
"use client";

import { ChefHat, CircleCheck, Clock, Eye, Ban, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { OrderStatus } from "../../orders";
import { formatMessage, translate, type Locale, type MessageKey } from "../../shared";
import type { BoardAccess } from "../board-access";
import type { BoardBody } from "../board-service";
import { STAFF_BOARD_SETTINGS } from "../board-settings";
import { BOARD_COLUMNS, describeBoardChanges, layoutBoard, matchesTicketSearch, type BoardChange, type BoardColumn, type BoardOrder } from "../board-view";
import { STAFF_PATHS } from "../staff-route-rule";
import { AddOrderForm } from "./AddOrderForm";
import { ConfirmDialog } from "./ConfirmDialog";
import { OrderCard, type CardControls } from "./OrderCard";
import { RecentlyClosed } from "./RecentlyClosed";
import { ADD_COMMAND, useBoardCommands, type BoardFeedback } from "./useBoardCommands";
import { useBoardPolling } from "./useBoardPolling";

/** The same hue and icon per status as the customer's phone (claims/status-view.ts), so both read the state alike. */
const COLUMN_LOOK: Record<BoardColumn, { icon: LucideIcon; band: string; title: MessageKey }> = {
  new: { icon: Clock, band: "border-sky-300 bg-sky-50 text-sky-950", title: "staff.board.column.new" },
  preparing: { icon: ChefHat, band: "border-amber-300 bg-amber-50 text-amber-950", title: "staff.board.column.preparing" },
  ready: { icon: CircleCheck, band: "border-green-800 bg-green-700 text-white", title: "staff.board.column.ready" },
};

const STATUS_WORD: Record<BoardChange["status"], MessageKey> = {
  new: "staff.board.column.new",
  preparing: "staff.board.column.preparing",
  ready: "staff.board.column.ready",
  collected: "staff.board.status.collected",
  cancelled: "staff.board.status.cancelled",
};

function announcement(locale: Locale, changes: readonly BoardChange[]): string {
  return changes
    .map((change) =>
      change.kind === "added"
        ? formatMessage(locale, "staff.board.announce.added", { number: change.ticketNumber })
        : formatMessage(locale, "staff.board.announce.moved", { number: change.ticketNumber, status: translate(locale, STATUS_WORD[change.status]) }),
    )
    .join(". ");
}

/** "Now" for elapsed times, refreshed on a timer without a request. Starts at the server's render time (no hydration mismatch); minutes are coarse, so the first tick is soon enough. */
function useNow(renderedAt: string): Date {
  const [now, setNow] = useState(() => new Date(renderedAt));
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), STAFF_BOARD_SETTINGS.elapsedRefreshMs);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Tells screen readers what changed between two server answers (never on the first render). */
function useAnnouncement(locale: Locale, orders: BoardBody["orders"]): string {
  const previous = useRef(orders);
  const [text, setText] = useState("");
  useEffect(() => {
    const changes = describeBoardChanges(previous.current, orders);
    previous.current = orders;
    if (changes.length > 0) setText(announcement(locale, changes));
  }, [locale, orders]);
  return text;
}

/** The confirmation that is open, with the order AS THE CARD SHOWED IT (its version goes with the write, AT-09). */
type PendingConfirmation = { readonly kind: "collect" | "cancel"; readonly order: BoardOrder } | null;

/** Messages after a write stay on screen (fixed at the bottom, so a phone user sees them wherever they scrolled). */
function FeedbackBar({ locale, feedback, onClose }: { locale: Locale; feedback: BoardFeedback | null; onClose: () => void }) {
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-10 flex justify-center p-3" role="alert" data-testid="board-feedback">
      {feedback ? (
        <p key={feedback.serial} className="pointer-events-auto flex max-w-xl items-center gap-3 rounded-xl border-2 border-slate-900 bg-white px-4 py-3 text-lg font-semibold text-slate-950 shadow-lg">
          <span>{translate(locale, feedback.message)}</span>
          <button
            type="button"
            onClick={onClose}
            aria-label={translate(locale, "staff.board.confirm.back")}
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-slate-100 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </p>
      ) : null}
    </div>
  );
}

interface QueueBoardProps {
  locale: Locale;
  branchId: string;
  timeZone: string;
  initial: BoardBody;
  initialEtag: string;
  renderedAt: string;
  access: BoardAccess;
}

export function QueueBoard({ locale, branchId, timeZone, initial, initialEtag, renderedAt, access }: QueueBoardProps) {
  const { board, isReconnecting, stopped, refresh } = useBoardPolling(branchId, initial, initialEtag);
  const commands = useBoardCommands(branchId, refresh);
  const [pending, setPending] = useState<PendingConfirmation>(null);
  const now = useNow(renderedAt);
  const spoken = useAnnouncement(locale, board.orders);
  const [query, setQuery] = useState("");
  const [shownColumn, setShownColumn] = useState<BoardColumn>("new");
  const searchId = useId();

  const layout = useMemo(() => layoutBoard(board.orders), [board.orders]);
  const visible = (column: BoardColumn) => layout.columns[column].filter((order) => matchesTicketSearch(order.ticketNumber, query));
  const hasSearchResult = BOARD_COLUMNS.some((column) => visible(column).length > 0);

  const { moveOrder, isBusy } = commands;
  const onStep = useCallback(
    (order: BoardOrder, to: OrderStatus) => {
      // ADR-0006: handing over is a deliberate second tap after checking the receipt, never one tap on the card.
      if (to === "collected") setPending({ kind: "collect", order });
      else void moveOrder(order.id, order.version, to);
    },
    [moveOrder],
  );
  const onCancel = useCallback((order: BoardOrder) => setPending({ kind: "cancel", order }), []);
  const controlsFor = (order: BoardOrder): CardControls | undefined =>
    access.canChangeStatus ? { isBusy: isBusy(order.id), onStep, onCancel } : undefined;

  async function confirmPending() {
    if (pending === null) return;
    await moveOrder(pending.order.id, pending.order.version, pending.kind === "collect" ? "collected" : "cancelled");
    setPending(null);
  }

  if (stopped !== null) {
    const signedOut = stopped === "signed-out";
    return (
      <section role="alert" className="flex max-w-prose flex-col gap-3 rounded-xl border-2 border-slate-300 bg-white p-5" data-testid="board-stopped">
        <p className="text-lg">{translate(locale, signedOut ? "staff.board.signedOut" : "staff.board.noAccess")}</p>
        <Link
          href={signedOut ? STAFF_PATHS.signIn : STAFF_PATHS.home}
          className="inline-flex min-h-12 w-fit items-center rounded-lg bg-teal-700 px-5 font-semibold text-white hover:bg-teal-800 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        >
          {translate(locale, signedOut ? "staff.board.signInAgain" : "staff.notFound.back")}
        </Link>
      </section>
    );
  }

  return (
    <div className="flex flex-col gap-4 pb-24" data-testid="queue-board">
      {access.isInactive ? (
        <p role="status" className="flex items-center gap-2 rounded-xl border-2 border-slate-400 bg-slate-100 px-4 py-3 text-lg font-semibold text-slate-900" data-testid="inactive-banner">
          <Ban aria-hidden="true" className="size-5 shrink-0" />
          {translate(locale, "staff.board.inactive")}
        </p>
      ) : null}
      {access.isReadOnly ? (
        <p className="flex flex-wrap items-center gap-2 text-slate-700" data-testid="read-only">
          <span className="inline-flex items-center gap-1 rounded-md border border-slate-400 bg-white px-2 py-0.5 font-semibold text-slate-900">
            <Eye aria-hidden="true" className="size-4" />
            {translate(locale, "staff.board.readOnly")}
          </span>
          {translate(locale, "staff.board.readOnlyHint")}
        </p>
      ) : null}

      {/* Roles that may change orders see the field; in an inactive branch it is shown disabled with its reason. */}
      {!access.isReadOnly ? (
        <AddOrderForm locale={locale} isEnabled={access.canAddOrders} isBusy={isBusy(ADD_COMMAND)} orders={board.orders} onAdd={commands.addOrder} />
      ) : null}

      <div className="flex flex-col gap-1">
        <label htmlFor={searchId} className="font-semibold text-slate-800">
          {translate(locale, "staff.board.search")}
        </label>
        <input
          id={searchId}
          type="search"
          inputMode="text"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-h-12 w-full max-w-sm rounded-lg border-2 border-slate-300 bg-white px-3 text-xl tabular-nums focus-visible:border-teal-700 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
        />
      </div>

      {/* Polite, calm, and only about connection: the board itself keeps the last REAL answer. */}
      <p aria-live="polite" className="min-h-6 text-slate-700" data-testid="reconnecting">
        {isReconnecting ? translate(locale, "staff.board.reconnecting") : ""}
      </p>
      <p aria-live="polite" className="sr-only" data-testid="board-announcer">
        {spoken}
      </p>

      {/* Phone width: one column at a time. Tablet and laptop: all three side by side. */}
      <div role="group" aria-label={translate(locale, "staff.board.columnsLabel")} className="grid grid-cols-3 gap-2 md:hidden">
        {BOARD_COLUMNS.map((column) => {
          const Icon = COLUMN_LOOK[column].icon;
          return (
            <button
              key={column}
              type="button"
              aria-pressed={shownColumn === column}
              onClick={() => setShownColumn(column)}
              className="flex min-h-12 items-center justify-center gap-1.5 rounded-lg border-2 border-slate-300 bg-white px-2 font-semibold text-slate-800 aria-pressed:border-slate-900 aria-pressed:bg-slate-900 aria-pressed:text-white focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700"
            >
              <Icon aria-hidden="true" className="size-4 shrink-0" />
              <span>{translate(locale, COLUMN_LOOK[column].title)}</span>
              <span className="tabular-nums">{layout.columns[column].length}</span>
            </button>
          );
        })}
      </div>

      {query.trim() !== "" && !hasSearchResult ? (
        <p className="text-lg text-slate-700">{formatMessage(locale, "staff.board.searchEmpty", { query: query.trim() })}</p>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        {BOARD_COLUMNS.map((column) => {
          const look = COLUMN_LOOK[column];
          const Icon = look.icon;
          const orders = visible(column);
          const headingId = `${searchId}-${column}`;
          return (
            <section
              key={column}
              aria-labelledby={headingId}
              className={`${shownColumn === column ? "flex" : "hidden"} min-w-0 flex-col gap-3 md:flex`}
              data-testid={`column-${column}`}
            >
              <h2 id={headingId} className={`flex min-h-12 items-center gap-2 rounded-xl border-2 px-4 text-xl font-bold ${look.band}`}>
                <Icon aria-hidden="true" className="size-5 shrink-0" />
                <span>{translate(locale, look.title)}</span>
                <span className="ms-auto tabular-nums" aria-label={formatMessage(locale, "staff.board.count", { count: String(layout.columns[column].length) })}>
                  {layout.columns[column].length}
                </span>
              </h2>
              {orders.length === 0 ? (
                <p className="rounded-xl border-2 border-dashed border-slate-300 px-4 py-6 text-center text-slate-600">
                  {translate(locale, "staff.board.empty")}
                </p>
              ) : (
                <ul className="flex flex-col gap-3">
                  {orders.map((order) => (
                    <OrderCard key={order.id} order={order} locale={locale} timeZone={timeZone} now={now} controls={controlsFor(order)} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      <RecentlyClosed orders={layout.recentlyClosed} locale={locale} timeZone={timeZone} />

      <ConfirmDialog
        open={pending?.kind === "collect"}
        title={translate(locale, "staff.board.collect.title")}
        confirmLabel={translate(locale, "staff.board.collect.confirm")}
        backLabel={translate(locale, "staff.board.confirm.back")}
        tone="primary"
        isBusy={pending !== null && isBusy(pending.order.id)}
        onConfirm={() => void confirmPending()}
        onClose={() => setPending(null)}
        testId="collect-dialog"
      >
        {/* The receipt check (ADR-0006): the number as large as the screen allows, then the instruction. */}
        <p dir="ltr" className="text-center text-8xl leading-none font-black tracking-tight break-all tabular-nums sm:text-9xl" data-testid="collect-number">
          {pending?.order.ticketNumber}
        </p>
        <p className="text-center text-xl font-semibold">{translate(locale, "staff.board.collect.check")}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={pending?.kind === "cancel"}
        title={formatMessage(locale, "staff.board.cancel.title", { number: pending?.order.ticketNumber ?? "" })}
        confirmLabel={translate(locale, "staff.board.cancel.confirm")}
        backLabel={translate(locale, "staff.board.cancel.keep")}
        tone="danger"
        isBusy={pending !== null && isBusy(pending.order.id)}
        onConfirm={() => void confirmPending()}
        onClose={() => setPending(null)}
        testId="cancel-dialog"
      >
        <p className="text-lg">{translate(locale, "staff.board.cancel.body")}</p>
      </ConfirmDialog>

      <FeedbackBar locale={locale} feedback={commands.feedback} onClose={commands.clearFeedback} />
    </div>
  );
}
