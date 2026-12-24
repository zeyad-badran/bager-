/**
 * Devices panel on /order: how many phones follow the order, "This phone" / "Other phone N", a remove
 * button for each other phone, and "Stop following on this phone".
 *
 * Module:   claims
 * Serves:   FR-09 (multiple devices, revocation), AT-04 · ADR-0006 (no order numbers or other customers'
 *           data appear) · WCAG 2.2 AA (named buttons, 44 px targets) · slice 03 item 4, slice 06b item 6
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { formatMessage, translate, type Locale, type MessageKey } from "../../shared";
import type { CustomerDeviceView } from "../claim-service";
import { deviceLabels } from "../status-view";

type SessionEnd = "left" | "gone";
const JSON_HEADERS = { "content-type": "application/json" };

type DevicesLoad = { kind: "ok"; devices: CustomerDeviceView[] } | { kind: "gone" } | { kind: "error" };

/** GET /api/customer/devices as a plain result (401 means this phone no longer follows the order). */
async function loadDevices(): Promise<DevicesLoad> {
  try {
    const response = await fetch("/api/customer/devices", { cache: "no-store" });
    if (response.status === 401) return { kind: "gone" };
    if (!response.ok) return { kind: "error" };
    const body = (await response.json()) as { devices: CustomerDeviceView[] };
    return { kind: "ok", devices: body.devices };
  } catch {
    return { kind: "error" };
  }
}

interface DevicesPanelProps {
  readonly locale: Locale;
  readonly onSessionEnded: (reason: SessionEnd) => void;
  /** Runs before this phone stops following, while its session still works (turns notifications off). Never throws. */
  readonly beforeLeave: () => Promise<void>;
}

export function DevicesPanel({ locale, onSessionEnded, beforeLeave }: DevicesPanelProps) {
  const [devices, setDevices] = useState<CustomerDeviceView[] | null>(null);
  const [hasError, setHasError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const t = (key: MessageKey) => translate(locale, key);

  /** Applies a load result. Called only from promise callbacks, never synchronously inside an effect. */
  const apply = useCallback(
    (result: DevicesLoad) => {
      if (result.kind === "gone") return onSessionEnded("gone");
      setHasError(result.kind === "error");
      if (result.kind === "ok") setDevices(result.devices);
    },
    [onSessionEnded],
  );
  const refresh = useCallback(() => loadDevices().then(apply), [apply]);

  useEffect(() => {
    // Load once, and again whenever the page comes back to the foreground (another phone may have joined).
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refresh]);

  async function remove(id: string) {
    setBusyId(id);
    try {
      const response = await fetch(`/api/customer/devices/${encodeURIComponent(id)}/revoke`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: "{}",
      });
      setHasError(!response.ok);
    } catch {
      setHasError(true);
    } finally {
      setBusyId(null);
      await refresh();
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

  const labelled = devices === null ? [] : deviceLabels(devices, locale);
  const buttonClass =
    "min-h-11 rounded-lg border border-border px-4 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-70";

  return (
    <section aria-labelledby="devices-heading" className="border-border rounded-xl border p-4 text-start">
      <h2 id="devices-heading" className="text-lg font-semibold">
        {formatMessage(locale, "customer.devices.heading", { count: devices === null ? "…" : devices.length })}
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
