/**
 * Devices panel on /order: how many phones follow the order, "This phone" / "Other phone N", a remove
 * button for each other phone, and "Stop following on this phone".
 *
 * Module:   claims
 * Serves:   FR-09 (multiple devices, revocation), AT-04 · ADR-0006 (no order numbers or other customers'
 *           data appear) · WCAG 2.2 AA (named buttons, 44 px targets) · slice 03 item 4, slice 06b item 6
 *
 * The list arrives with each status poll (order-with-push.ts), so a phone that joins or leaves shows while the page stays open.
 */
"use client";

import { useState } from "react";
import { formatMessage, translate, type Locale, type MessageKey } from "../../shared";
import type { CustomerDeviceView } from "../claim-service";
import { deviceLabels } from "../status-view";

type SessionEnd = "left" | "gone";
const JSON_HEADERS = { "content-type": "application/json" };

interface DevicesPanelProps {
  readonly locale: Locale;
  /** From the latest status answer; null when it could not be read. */
  readonly devices: readonly CustomerDeviceView[] | null;
  readonly onSessionEnded: (reason: SessionEnd) => void;
  /** Runs before this phone stops following, while its session still works (turns notifications off). Never throws. */
  readonly beforeLeave: () => Promise<void>;
}

export function DevicesPanel({ locale, devices, onSessionEnded, beforeLeave }: DevicesPanelProps) {
  /** Phones removed here, hidden at once instead of at the next poll. */
  const [removedIds, setRemovedIds] = useState<readonly string[]>([]);
  const [hasError, setHasError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const t = (key: MessageKey) => translate(locale, key);

  async function remove(id: string) {
    setBusyId(id);
    try {
      const response = await fetch(`/api/customer/devices/${encodeURIComponent(id)}/revoke`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: "{}",
      });
      const isRemoved = response.ok || response.status === 404; // 404: it had already stopped following
      setHasError(!isRemoved);
      if (isRemoved) setRemovedIds((ids) => [...ids, id]);
    } catch {
      setHasError(true);
    } finally {
      setBusyId(null);
    }
  }

  async function leave() {
    setBusyId("self");
    try {
      await beforeLeave();
      const response = await fetch("/api/customer/leave", { method: "POST", headers: JSON_HEADERS, body: "{}" });
      if (response.ok) return onSessionEnded("left");
      setHasError(true);
    } catch {
      setHasError(true);
    } finally {
      setBusyId(null);
    }
  }

  const following = devices?.filter((device) => !removedIds.includes(device.id)) ?? null;
  const labelled = following === null ? [] : deviceLabels(following, locale);
  const buttonClass =
    "min-h-11 rounded-lg border border-border px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-70";

  return (
    <section aria-labelledby="devices-heading" className="border-border rounded-xl border p-4 text-start">
      <h2 id="devices-heading" className="text-lg font-semibold">
        {formatMessage(locale, "customer.devices.heading", { count: following === null ? "…" : following.length })}
      </h2>
      <ul className="mt-3 flex flex-col gap-2">
        {labelled.map((device) => (
          <li key={device.id} className="flex min-h-11 items-center justify-between gap-3">
            <span className={device.isThisDevice ? "font-semibold" : undefined}>{device.label}</span>
            {device.isThisDevice ? null : (
              <button
                type="button"
                onClick={() => void remove(device.id)}
                disabled={busyId !== null}
                aria-label={formatMessage(locale, "customer.devices.removeLabel", { name: device.label })}
                className={buttonClass}
              >
                {t("customer.devices.remove")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <p role="alert" className="text-destructive mt-2 min-h-6 font-medium">
        {hasError ? t("customer.devices.error") : ""}
      </p>
      <button type="button" onClick={() => void leave()} disabled={busyId !== null} className={`${buttonClass} mt-1 w-full`}>
        {t("customer.devices.leave")}
      </button>
    </section>
  );
}
