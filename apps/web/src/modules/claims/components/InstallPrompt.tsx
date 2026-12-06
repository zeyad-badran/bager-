/**
 * iPhone install prompt: after a successful claim, shows the three Home Screen steps on an iPhone/iPad
 * Safari tab, so a later slice can send a notification there. Dismissible; the dismissal is remembered.
 *
 * Module:   claims
 * Serves:   FR-12 (notification readiness), AT-08 · ADR-0007 §4, §5 ("notification" wording), §6 (rules)
 *           · slice 03 item 5
 * Protects: renders NOTHING while CUSTOMER_SETTINGS.notificationsEnabled is false (the slice 03 default:
 *           nothing sends a notification yet). It never asks for permission and adds no button that does
 *           nothing: the permission button arrives with the notification slice.
 */
"use client";

import { Share, SquarePlus, Smartphone } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { translate, type Locale } from "../../shared";
import { decideInstallPrompt, readInstallFacts } from "../install-prompt";
import { CUSTOMER_SETTINGS } from "../settings";

/** localStorage key for "Not now" on this phone (ADR-0007 §6: a dismissal is remembered). */
const DISMISSED_STORAGE_KEY = "bager.installPrompt.dismissed";

function wasDismissed(): boolean {
  try {
    return window.localStorage.getItem(DISMISSED_STORAGE_KEY) === "1";
  } catch {
    return false; // storage blocked (private mode): show it, dismissal lasts for this page only
  }
}

function rememberDismissal(): void {
  try {
    window.localStorage.setItem(DISMISSED_STORAGE_KEY, "1");
  } catch {
    // storage blocked: nothing to remember
  }
}

/** The card itself (presentational, so it can be tested without a browser). */
export function InstallSteps({ locale, onDismiss }: { locale: Locale; onDismiss: () => void }) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  return (
    <section
      data-testid="install-prompt"
      aria-labelledby="install-prompt-heading"
      className="border-border bg-muted rounded-xl border p-4 text-start"
    >
      <h2 id="install-prompt-heading" className="flex items-center gap-2 text-lg font-semibold">
        <Smartphone aria-hidden="true" className="size-5 shrink-0" />
        {t("customer.install.heading")}
      </h2>
      <p className="mt-2">{t("customer.install.benefit")}</p>
      <ol className="mt-3 flex list-decimal flex-col gap-2 ps-6">
        <li>
          <span className="inline-flex items-center gap-2">
            {t("customer.install.step1")} <Share aria-hidden="true" className="size-5" />
          </span>
        </li>
        <li>
          <span className="inline-flex items-center gap-2">
            {t("customer.install.step2")} <SquarePlus aria-hidden="true" className="size-5" />
          </span>
        </li>
        <li>{t("customer.install.step3")}</li>
      </ol>
      <p className="text-muted-foreground mt-3 text-sm">{t("customer.install.reenter")}</p>
      <button
        type="button"
        onClick={onDismiss}
        className="border-border mt-3 min-h-11 rounded-lg border px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {t("customer.install.dismiss")}
      </button>
    </section>
  );
}

/**
 * Shows InstallSteps only when notifications are enabled, the browser is an iPhone/iPad Safari tab
 * (decided by feature in install-prompt.ts) and the customer has not dismissed it on this phone.
 */
export function InstallPrompt({ locale, enabled = CUSTOMER_SETTINGS.notificationsEnabled }: { locale: Locale; enabled?: boolean }) {
  // Browser facts exist only in the browser: the server snapshot is always "hidden", so the server renders nothing.
  const wantsSteps = useSyncExternalStore(subscribeNever, shouldShowInBrowser, hiddenOnServer);
  const [isDismissed, setIsDismissed] = useState(false);

  if (!enabled || !wantsSteps || isDismissed) return null;
  return (
    <InstallSteps
      locale={locale}
      onDismiss={() => {
        rememberDismissal();
        setIsDismissed(true);
      }}
    />
  );
}

/** The install facts do not change while the page is open, so there is nothing to subscribe to. */
function subscribeNever(): () => void {
  return () => undefined;
}

function shouldShowInBrowser(): boolean {
  return !wasDismissed() && decideInstallPrompt(readInstallFacts(window)) === "show-install-steps";
}

function hiddenOnServer(): boolean {
  return false;
}
