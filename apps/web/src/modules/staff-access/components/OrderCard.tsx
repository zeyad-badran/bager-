/**
 * One order on the board: the ticket number in very large type, elapsed time, source, "Delayed" and "Ready since".
 *
 * Module:   staff-access
 * Serves:   FR-11 (staff queue board cards), ADR-0006 (the large number is what staff compare with the receipt),
 *           FR-18 (branch time zone, EN/AR, LTR/RTL) · WCAG 2.2 AA (never colour alone: "Delayed" has an icon and a
 *           word) · slice 05 item 3
 *
 * Read-only in this PR: the action buttons arrive with the write routes in the next PR (slice 05 cut).
 */
import { TriangleAlert } from "lucide-react";
import { formatMessage, translate, type Locale } from "../../shared";
import { elapsedMinutes, formatBranchTime, isDelayed, type BoardOrder } from "../board-view";

function elapsedLabel(locale: Locale, createdAt: string, now: Date): string {
  const minutes = elapsedMinutes(createdAt, now);
  return minutes === 0 ? translate(locale, "staff.board.elapsedNow") : formatMessage(locale, "staff.board.elapsed", { minutes: String(minutes) });
}

function sourceLabel(locale: Locale, source: string): string {
  return source === "manual" ? translate(locale, "staff.board.source.manual") : source;
}

export function OrderCard({ order, locale, timeZone, now }: { order: BoardOrder; locale: Locale; timeZone: string; now: Date }) {
  const delayed = isDelayed(order, now);
  return (
    <li
      className="rounded-xl border-2 border-slate-300 bg-white shadow-[0_1px_0_0_rgb(15_23_42/0.08)]"
      data-testid="order-card"
      data-status={order.status}
    >
      <article aria-label={formatMessage(locale, "staff.board.ticket", { number: order.ticketNumber })}>
        {/* The number staff read aloud and match against the receipt: the one loud element on the board. */}
        <p
          dir="ltr"
          className="px-4 pt-3 pb-2 text-center text-6xl leading-none font-black tracking-tight break-all tabular-nums text-slate-950 lg:text-7xl"
          data-testid="ticket-number"
        >
          {order.ticketNumber}
        </p>
        <div className="mx-3 border-t-2 border-dashed border-slate-300" aria-hidden="true" />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-base text-slate-700">
          <span className="font-semibold tabular-nums text-slate-900">{elapsedLabel(locale, order.createdAt, now)}</span>
          <span>{sourceLabel(locale, order.source)}</span>
          {delayed ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2 py-0.5 font-semibold text-red-900">
              <TriangleAlert aria-hidden="true" className="size-4" />
              {translate(locale, "staff.board.delayed")}
            </span>
          ) : null}
          {order.status === "ready" && order.readyAt !== null ? (
            <span className="w-full text-green-900">
              {formatMessage(locale, "staff.board.readySince", { time: formatBranchTime(order.readyAt, locale, timeZone) })}
            </span>
          ) : null}
        </div>
      </article>
    </li>
  );
}
