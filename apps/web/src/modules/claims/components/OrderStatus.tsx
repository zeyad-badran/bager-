/**
 * Customer status page body: the order number (large), the status in words + icon + colour, the branch,
 * "Ready since", a full READY alert, the devices panel, and polling driven by polling.ts.
 *
 * Module:   claims
 * Serves:   FR-13 (status page), FR-12 (in-page READY alert half), FR-09 (devices panel), AT-04, AT-08
 *           (open-page half: "Keep this page open. It updates by itself.") · ADR-0006 (receipt check hint),
 *           ADR-0007 §1 (polling), §5 (wording) · WCAG 2.2 AA · slice 03 items 4 and 5,
 *           slice 06b item 6 (notification area, only when `push.configured`)
 * Protects: a polling error shows a calm "reconnecting" line and keeps the last REAL status (never a guessed
 *           one); colour is never the only signal; no sound without a user gesture; motion respects
 *           prefers-reduced-motion (Tailwind `motion-safe:`).
 */
"use client";

import { ChefHat, CircleCheck, CircleX, Clock, PackageCheck, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatMessage, translate, type Locale, type MessageKey } from "../../shared";
import { saysKeepPageOpen } from "../notification-view";
import type { CustomerOrderPageBody } from "../order-with-push";
import { initialPollState, nextPollStep, type PollEvent, type PollResult, type PollState } from "../polling";
import { STATUS_PRESENTATION, documentTitle, formatClockTime, type StatusIcon, type StatusTone } from "../status-view";
import { DevicesPanel } from "./DevicesPanel";
import { EntryLink } from "./EntryLink";
import { NotificationArea } from "./NotificationArea";
import { useNotifications } from "./use-notifications";

/** Short-pause-short. Works only while the page is open, on phones that support it (ADR-0007 §4: Android yes, iPhone no). */
const READY_VIBRATION_PATTERN_MS = [200, 100, 200];

const ICONS: Record<StatusIcon, LucideIcon> = {
  clock: Clock,
  "chef-hat": ChefHat,
  "circle-check": CircleCheck,
  "package-check": PackageCheck,
  "circle-x": CircleX,
};

/** Light backgrounds with dark text: all pairs meet WCAG AA contrast (4.5:1 or better). */
const TONE_CLASSES: Record<StatusTone, string> = {
  received: "border-sky-300 bg-sky-50 text-sky-950",
  progress: "border-amber-300 bg-amber-50 text-amber-950",
  ready: "border-green-800 bg-green-700 text-white",
  done: "border-neutral-300 bg-neutral-100 text-neutral-950",
  cancelled: "border-red-300 bg-red-50 text-red-950",
};

type SessionEnd = "left" | "gone";

/** Poll /api/customer/order with the ETag; turn the HTTP answer into a PollResult. */
async function pollOrder(etag: string | null): Promise<{ result: PollResult; body?: CustomerOrderPageBody; etag?: string | null }> {
  try {
    const response = await fetch("/api/customer/order", { headers: etag ? { "if-none-match": etag } : {}, cache: "no-store" });
    if (response.status === 200) {
      const body = (await response.json()) as CustomerOrderPageBody;
      return { result: { kind: "ok", pollAfterMs: body.pollAfterMs, ended: body.ended }, body, etag: response.headers.get("etag") };
    }
    if (response.status === 304) return { result: { kind: "not-modified" } };
    if (response.status === 401) return { result: { kind: "unauthorized" } };
    return { result: { kind: "error" } };
  } catch {
    return { result: { kind: "error" } };
  }
}

/** Runs the polling state machine with real timers and page events. Returns the latest order and flags. */
function useOrderPolling(initial: CustomerOrderPageBody, initialEtag: string) {
  const [order, setOrder] = useState(initial);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [sessionEnd, setSessionEnd] = useState<SessionEnd | null>(null);

  useEffect(() => {
    if (initial.ended) return; // nothing will change any more
    let isActive = true;
    let etag: string | null = initialEtag;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let state: PollState = initialPollState({
      visible: document.visibilityState === "visible",
      online: navigator.onLine,
      pollAfterMs: initial.pollAfterMs,
    });
    const clearTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const dispatch = (event: PollEvent) => {
      if (!isActive) return;
      const step = nextPollStep(state, event);
      state = step.state;
      setIsReconnecting(state.isReconnecting);
      clearTimer();
      if (step.action.kind === "wait") timer = setTimeout(() => dispatch({ type: "timer" }), step.action.ms);
      if (step.action.kind === "stop" && step.action.reason === "unauthorized") setSessionEnd("gone");
      if (step.action.kind === "poll-now") {
        void pollOrder(etag).then((answer) => {
          if (!isActive) return;
          if (answer.body) {
            etag = answer.etag ?? null;
            setOrder(answer.body);
          }
          dispatch({ type: "result", result: answer.result });
        });
      }
    };

    const onVisibility = () => dispatch({ type: "visibility", visible: document.visibilityState === "visible" });
    const onFocus = () => dispatch({ type: "focus" });
    const onOnline = () => dispatch({ type: "online" });
    const onOffline = () => dispatch({ type: "offline" });
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    dispatch({ type: "start" });

    return () => {
      isActive = false;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, [initial, initialEtag]);

  return { order, isReconnecting, sessionEnd, setSessionEnd };
}

/** The page body when this phone no longer follows an order. `entryPath` leads back to the branch's number page. */
export function NoOrder({ locale, entryPath, reason = "gone" }: { locale: Locale; entryPath: string | null; reason?: SessionEnd }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-3 p-4 text-start">
      <h1 className="text-2xl font-bold">
        {translate(locale, reason === "left" ? "customer.devices.left" : "customer.order.gone.title")}
      </h1>
      <p>{translate(locale, "customer.order.gone.body")}</p>
      <EntryLink locale={locale} href={entryPath} labelKey="customer.order.enterNumber" />
    </main>
  );
}

export interface OrderStatusProps {
  readonly locale: Locale;
  readonly initial: CustomerOrderPageBody;
  readonly initialEtag: string;
  /** This branch's number page, or null when unknown. */
  readonly entryPath: string | null;
}

export function OrderStatus({ locale, initial, initialEtag, entryPath }: OrderStatusProps) {
  const { order, isReconnecting, sessionEnd, setSessionEnd } = useOrderPolling(initial, initialEtag);
  const { stopBeforeLeaving, ...notifications } = useNotifications(order, locale);
  const previousStatus = useRef(initial.status);
  const onSessionEnded = useCallback((reason: SessionEnd) => setSessionEnd(reason), [setSessionEnd]);
  const t = (key: MessageKey) => translate(locale, key);

  // FR-12 in-page alert: the tab title always names the order; READY also vibrates once where the phone can.
  useEffect(() => {
    document.title = documentTitle(locale, order.status, order.ticketNumber);
    if (order.status === "ready" && previousStatus.current !== "ready" && "vibrate" in navigator) {
      navigator.vibrate(READY_VIBRATION_PATTERN_MS);
    }
    previousStatus.current = order.status;
  }, [locale, order.status, order.ticketNumber]);

  if (sessionEnd !== null) return <NoOrder locale={locale} entryPath={entryPath} reason={sessionEnd} />;

  const view = STATUS_PRESENTATION[order.status];
  const Icon = ICONS[view.icon];
  const isReady = order.status === "ready";
  const readySince =
    order.readyAt === null ? null : formatMessage(locale, "customer.order.readySince", { time: formatClockTime(order.readyAt, locale, order.timeZone) });
  const orderNumber = (
    <>
      <p className="text-lg">{t("customer.order.numberLabel")}</p>
      <p className="text-7xl leading-tight font-bold break-all tabular-nums" dir="auto" data-testid="order-number">
        {order.ticketNumber}
      </p>
      <p className="text-lg">{t("customer.order.receiptHint")}</p>
    </>
  );

  return (
    <main className="mx-auto flex w-full max-w-md flex-col gap-4 p-4">
      {/* Announces each change of status to screen readers, politely. */}
      <p aria-live="polite" className="sr-only">
        {t(view.titleKey)}
      </p>

      {isReady ? (
        <section
          data-testid="ready-alert"
          className={`flex min-h-[60vh] flex-col items-center justify-center gap-3 rounded-2xl border-2 p-6 text-center ${TONE_CLASSES.ready}`}
        >
          <Icon aria-hidden="true" className="size-24 motion-safe:animate-pulse" />
          <h1 className="text-4xl font-bold">{t(view.titleKey)}</h1>
          <p className="text-xl">{t(view.detailKey)}</p>
          {orderNumber}
          {readySince === null ? null : (
            <p className="text-lg" suppressHydrationWarning>
              {readySince}
            </p>
          )}
        </section>
      ) : (
        <>
          <section className="border-border rounded-2xl border p-6 text-center">{orderNumber}</section>
          <section data-testid="status-card" className={`flex items-start gap-3 rounded-2xl border-2 p-5 text-start ${TONE_CLASSES[view.tone]}`}>
            <Icon aria-hidden="true" className="mt-1 size-10 shrink-0" />
            <div className="flex flex-col gap-1">
              <h1 className="text-2xl font-bold">{t(view.titleKey)}</h1>
              <p className="text-lg">{t(view.detailKey)}</p>
              {readySince === null ? null : <p suppressHydrationWarning>{readySince}</p>}
            </div>
          </section>
        </>
      )}

      <p className="text-muted-foreground text-start">
        {order.branchName} · {order.restaurantName}
      </p>

      {isReconnecting ? (
        <p role="status" className="text-start font-medium">
          {t("customer.order.reconnecting")}
        </p>
      ) : null}

      {/* AT-08 open-page half: the page itself is the alert, whatever happens with notifications. */}
      {!order.ended && !saysKeepPageOpen(notifications.view) ? (
        <p data-testid="keep-open" className="text-start font-medium">
          {t("customer.order.keepOpen")}
        </p>
      ) : null}

      <NotificationArea locale={locale} {...notifications} />

      {order.ended ? null : (
        <DevicesPanel locale={locale} devices={order.devices} onSessionEnded={onSessionEnded} beforeLeave={stopBeforeLeaving} />
      )}

      <EntryLink
        locale={locale}
        href={entryPath}
        labelKey="customer.order.enterAnother"
        hintKey={order.ended ? undefined : "customer.order.enterAnotherHint"}
      />
    </main>
  );
}
