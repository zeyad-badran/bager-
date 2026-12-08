/**
 * The queue board: NEW, PREPARING and READY columns (one column at a time with a tab bar on a phone), ticket
 * search, "Recently closed", read-only and inactive states, live updates by polling, and polite announcements.
 *
 * Module:   staff-access
 * Serves:   FR-11 (staff queue board), FR-10 (columns follow blueprint §5.1), AT-09 (no optimistic UI: the board shows
 *           only server answers), FR-18 (EN/AR, LTR/RTL with logical properties) · ADR-0007 (polling, no Realtime)
 *           · WCAG 2.2 AA (44 px targets, visible focus, never colour alone, aria-live="polite") · slice 05 item 3
 *
 * Read-only in this PR (slice 05 cut approved by the owner): the add field, the action buttons and their
 * confirmations arrive with the write routes in the next PR.
 */
"use client";

import { ChefHat, CircleCheck, Clock, Eye, Ban, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { formatMessage, translate, type Locale, type MessageKey } from "../../shared";
import type { BoardAccess } from "../board-access";
import type { BoardBody } from "../board-service";
import { STAFF_BOARD_SETTINGS } from "../board-settings";
import { BOARD_COLUMNS, describeBoardChanges, layoutBoard, matchesTicketSearch, type BoardChange, type BoardColumn } from "../board-view";
import { STAFF_PATHS } from "../staff-route-rule";
import { OrderCard } from "./OrderCard";
import { RecentlyClosed } from "./RecentlyClosed";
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
  const { board, isReconnecting, stopped } = useBoardPolling(branchId, initial, initialEtag);
  const now = useNow(renderedAt);
  const spoken = useAnnouncement(locale, board.orders);
  const [query, setQuery] = useState("");
  const [shownColumn, setShownColumn] = useState<BoardColumn>("new");
  const searchId = useId();

  const layout = useMemo(() => layoutBoard(board.orders), [board.orders]);
  const visible = (column: BoardColumn) => layout.columns[column].filter((order) => matchesTicketSearch(order.ticketNumber, query));
  const hasSearchResult = BOARD_COLUMNS.some((column) => visible(column).length > 0);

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
    <div className="flex flex-col gap-4" data-testid="queue-board">
      {access.readOnlyReason === "inactive" ? (
        <p role="status" className="flex items-center gap-2 rounded-xl border-2 border-slate-400 bg-slate-100 px-4 py-3 text-lg font-semibold text-slate-900" data-testid="inactive-banner">
          <Ban aria-hidden="true" className="size-5 shrink-0" />
          {translate(locale, "staff.board.inactive")}
        </p>
      ) : null}
      {access.readOnlyReason === "role" ? (
        <p className="flex flex-wrap items-center gap-2 text-slate-700" data-testid="read-only">
          <span className="inline-flex items-center gap-1 rounded-md border border-slate-400 bg-white px-2 py-0.5 font-semibold text-slate-900">
            <Eye aria-hidden="true" className="size-4" />
            {translate(locale, "staff.board.readOnly")}
          </span>
          {translate(locale, "staff.board.readOnlyHint")}
        </p>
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
                    <OrderCard key={order.id} order={order} locale={locale} timeZone={timeZone} now={now} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      <RecentlyClosed orders={layout.recentlyClosed} locale={locale} timeZone={timeZone} />
    </div>
  );
}
