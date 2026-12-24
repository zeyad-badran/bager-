/**
 * Notification area of the status page: one sentence for the current state and, where the customer can act, one button.
 * On an iPhone Safari tab the install card (InstallPrompt) takes its place.
 *
 * Module:   claims
 * Serves:   FR-12, FR-18, AT-07, AT-08 · ADR-0007 §5 (wording), §6 (explain first, ask after a tap) · WCAG 2.2 AA (44 px
 *           targets, polite announcements, never colour alone) · slice 06b item 6
 * Protects: renders nothing for "hidden", which is always the state while the server cannot send notifications.
 */
"use client";

import { Bell, BellOff, CircleCheck, type LucideIcon } from "lucide-react";
import { translate, type Locale, type MessageKey } from "../../shared";
import type { NotificationView } from "../notification-view";
import { InstallPrompt } from "./InstallPrompt";

type TextView = Exclude<NotificationView, "hidden" | "iphone-needs-home-screen">;
type Action = "turnOn" | "turnOff" | "retry";

/** Each state in words; the icon only repeats what the words say. */
const VIEWS: Record<TextView, { textKey: MessageKey; icon: LucideIcon; action?: { run: Action; labelKey: MessageKey } }> = {
  unsupported: { textKey: "customer.notify.unsupported", icon: BellOff },
  "can-ask": { textKey: "customer.notify.canAsk", icon: Bell, action: { run: "turnOn", labelKey: "customer.notify.button" } },
  asking: { textKey: "customer.notify.asking", icon: Bell, action: { run: "turnOn", labelKey: "customer.notify.button" } },
  subscribed: { textKey: "customer.notify.subscribed", icon: CircleCheck, action: { run: "turnOff", labelKey: "customer.notify.turnOff" } },
  denied: { textKey: "customer.notify.denied", icon: BellOff },
  error: { textKey: "customer.notify.error", icon: BellOff, action: { run: "retry", labelKey: "customer.notify.retry" } },
};

export interface NotificationAreaProps {
  readonly locale: Locale;
  readonly view: NotificationView;
  readonly isBusy: boolean;
  readonly turnOn: () => Promise<void>;
  readonly turnOff: () => Promise<void>;
  readonly retry: () => Promise<void>;
}

export function NotificationArea({ locale, view, isBusy, ...actions }: NotificationAreaProps) {
  if (view === "hidden") return null;
  if (view === "iphone-needs-home-screen") return <InstallPrompt locale={locale} enabled />;
  const { textKey, icon: Icon, action } = VIEWS[view];
  return (
    <section
      data-testid="notification-area"
      data-view={view}
      aria-labelledby="notifications-heading"
      className={view === "unsupported" ? "text-start" : "border-border rounded-xl border p-4 text-start"}
    >
      {/* "unsupported" is one plain sentence: there is nothing to do there, so no card and no visible heading. */}
      <h2 id="notifications-heading" className={view === "unsupported" ? "sr-only" : "flex items-center gap-2 text-lg font-semibold"}>
        <Icon aria-hidden="true" className="size-5 shrink-0" />
        {translate(locale, "customer.notify.heading")}
      </h2>
      <p aria-live="polite" className={view === "unsupported" ? "font-medium" : "mt-2"}>
        {translate(locale, textKey)}
      </p>
      {action === undefined ? null : (
        // aria-disabled, not disabled: the button keeps the keyboard focus while the phone asks.
        <button
          type="button"
          aria-disabled={isBusy}
          onClick={() => {
            if (!isBusy) void actions[action.run]();
          }}
          className="border-border mt-3 min-h-11 w-full rounded-lg border px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 aria-disabled:opacity-70"
        >
          {translate(locale, action.labelKey)}
        </button>
      )}
    </section>
  );
}
