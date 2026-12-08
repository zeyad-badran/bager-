/**
 * One order on the board: the ticket number in very large type, elapsed time, source, "Delayed" and "Ready since".
 *
 * Module:   staff-access
 * Serves:   FR-11 (staff queue board cards), ADR-0006 (the large number is what staff compare with the receipt),
 *           FR-18 (branch time zone, EN/AR, LTR/RTL) · WCAG 2.2 AA (never colour alone: "Delayed" has an icon and a
 *           word) · slice 05 item 3
 *
 * Buttons (slice 05b): one primary button for the next step and, on NEW and PREPARING, a secondary "Cancel order".
 * Which ones appear comes from board-commands.ts (a mirror of orders/transitions.ts); the database decides for real.
 * "Mark collected" and "Cancel order" only OPEN a confirmation; they never change the order with one tap.
 */
import { TriangleAlert } from "lucide-react";
import type { OrderStatus } from "../../orders";
import { formatMessage, translate, type Locale, type MessageKey } from "../../shared";
import { cardActions } from "../board-commands";
import { elapsedMinutes, formatBranchTime, isDelayed, type BoardOrder } from "../board-view";

function elapsedLabel(locale: Locale, createdAt: string, now: Date): string {
  const minutes = elapsedMinutes(createdAt, now);
  return minutes === 0 ? translate(locale, "staff.board.elapsedNow") : formatMessage(locale, "staff.board.elapsed", { minutes: String(minutes) });
}

const STEP_LABEL: Partial<Record<OrderStatus, MessageKey>> = {
  preparing: "staff.board.action.startPreparing",
  ready: "staff.board.action.markReady",
  collected: "staff.board.action.markCollected",
};

/** What the card's buttons ask for; the board opens confirmations or sends the write. */
export interface CardControls {
  readonly isBusy: boolean;
  readonly onStep: (order: BoardOrder, to: OrderStatus) => void;
  readonly onCancel: (order: BoardOrder) => void;
}

function sourceLabel(locale: Locale, source: string): string {
  return source === "manual" ? translate(locale, "staff.board.source.manual") : source;
}

interface OrderCardProps {
  order: BoardOrder;
  locale: Locale;
  timeZone: string;
  now: Date;
  /** Absent for read-only roles: no buttons at all. */
  controls?: CardControls;
}

function CardButtons({ order, locale, controls }: { order: BoardOrder; locale: Locale; controls: CardControls }) {
  const actions = cardActions(order.status);
  const forOrder = (label: MessageKey) => formatMessage(locale, "staff.board.action.forOrder", { action: translate(locale, label), number: order.ticketNumber });
  const nextLabel = actions.next === null ? undefined : STEP_LABEL[actions.next];
  return (
    <div className="flex flex-wrap gap-2 px-3 pb-3">
      {actions.next !== null && nextLabel !== undefined ? (
        <button
          type="button"
          disabled={controls.isBusy}
          aria-busy={controls.isBusy}
          aria-label={forOrder(nextLabel)}
          onClick={() => actions.next !== null && controls.onStep(order, actions.next)}
          className={`inline-flex min-h-14 flex-1 basis-40 items-center justify-center rounded-xl px-4 text-lg font-bold text-white focus-visible:outline-3 focus-visible:outline-offset-2 disabled:cursor-wait disabled:opacity-60 ${
            actions.next === "collected" ? "bg-green-700 hover:bg-green-800 focus-visible:outline-green-800" : "bg-slate-900 hover:bg-slate-700 focus-visible:outline-teal-700"
          }`}
          data-testid="step-button"
        >
          {translate(locale, nextLabel)}
        </button>
      ) : null}
      {actions.canCancel ? (
        <button
          type="button"
          disabled={controls.isBusy}
          aria-label={forOrder("staff.board.action.cancel")}
          onClick={() => controls.onCancel(order)}
          className="inline-flex min-h-14 items-center justify-center rounded-xl border-2 border-slate-300 bg-white px-4 font-semibold text-red-800 hover:border-red-300 hover:bg-red-50 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-red-800 disabled:opacity-60"
          data-testid="cancel-button"
        >
          {translate(locale, "staff.board.action.cancel")}
        </button>
      ) : null}
    </div>
  );
}

export function OrderCard({ order, locale, timeZone, now, controls }: OrderCardProps) {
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
        {controls ? <CardButtons order={order} locale={locale} controls={controls} /> : null}
      </article>
    </li>
  );
}
