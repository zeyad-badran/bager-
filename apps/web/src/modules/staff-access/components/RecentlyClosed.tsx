/**
 * "Recently closed": a collapsed, read-only list of orders collected or cancelled in the last 30 minutes, so a
 * mistaken tap can be understood (there is no undo).
 *
 * Module:   staff-access
 * Serves:   FR-11, FR-10 (terminal states of blueprint §5.1), FR-18 (branch time zone) · slice 05 item 3
 *           "Recently closed" · WCAG 2.2 AA (native <details>: keyboard and screen readers work without script)
 */
import { CircleX, PackageCheck } from "lucide-react";
import { formatMessage, type Locale } from "../../shared";
import { STAFF_BOARD_SETTINGS } from "../board-settings";
import { formatBranchTime, type BoardOrder } from "../board-view";

const MINUTE_MS = 60_000;

export function RecentlyClosed({ orders, locale, timeZone }: { orders: readonly BoardOrder[]; locale: Locale; timeZone: string }) {
  const minutes = String(STAFF_BOARD_SETTINGS.recentlyClosedMs / MINUTE_MS);
  return (
    <details className="group rounded-xl border-2 border-slate-200 bg-white" data-testid="recently-closed">
      <summary className="flex min-h-12 cursor-pointer items-center px-4 text-lg font-semibold text-slate-800 focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-teal-700">
        {formatMessage(locale, "staff.board.recentlyClosed", { count: String(orders.length) })}
      </summary>
      <div className="flex flex-col gap-3 border-t border-slate-200 px-4 py-3">
        <p className="text-slate-600">{formatMessage(locale, "staff.board.recentlyClosedHint", { minutes })}</p>
        {orders.length === 0 ? (
          <p className="text-slate-600">{formatMessage(locale, "staff.board.recentlyClosedEmpty", { minutes })}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-200">
            {orders.map((order) => {
              const isCollected = order.status === "collected";
              const Icon = isCollected ? PackageCheck : CircleX;
              const time = formatBranchTime(order.updatedAt, locale, timeZone);
              return (
                <li key={order.id} className="flex items-center gap-3 py-2">
                  <span dir="ltr" className="min-w-16 text-2xl font-black tabular-nums text-slate-900">
                    {order.ticketNumber}
                  </span>
                  <Icon aria-hidden="true" className={isCollected ? "size-5 text-slate-600" : "size-5 text-red-800"} />
                  <span className="text-slate-700">
                    {formatMessage(locale, isCollected ? "staff.board.closed.collected" : "staff.board.closed.cancelled", { time })}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}
