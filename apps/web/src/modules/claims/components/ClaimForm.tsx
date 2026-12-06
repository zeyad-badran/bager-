/**
 * Branch entry form: one field for the order number; on success the browser goes to /order.
 *
 * Module:   claims
 * Serves:   FR-07 (branch QR entry), FR-08 (claim), AT-03 (one generic failure message), AT-04 (device cap
 *           message) · ADR-0006 · WCAG 2.2 AA (label, hint and error tied to the field, 44 px targets)
 *           · slice 03 item 4
 * Protects: shows exactly the answers the API gives: one "not found" text for every failure reason, so the
 *           page cannot reveal more than the API does.
 */
"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { formatMessage, translate, type Locale, type MessageKey } from "../../shared";
import { CUSTOMER_SETTINGS } from "../settings";

const SECONDS_PER_MINUTE = 60;

type FormState =
  | { readonly kind: "idle" }
  | { readonly kind: "submitting" }
  | { readonly kind: "error"; readonly message: string };

/** Map the claim API's answer to the text shown under the field (customer-routes.ts status codes). */
async function messageForFailure(response: Response, locale: Locale): Promise<string> {
  const byStatus: Partial<Record<number, MessageKey>> = { 400: "customer.entry.failed", 409: "customer.entry.deviceLimit" };
  if (response.status === 429) {
    const seconds = Number(response.headers.get("retry-after")) || SECONDS_PER_MINUTE;
    return formatMessage(locale, "customer.entry.rateLimited", { minutes: Math.max(1, Math.ceil(seconds / SECONDS_PER_MINUTE)) });
  }
  return translate(locale, byStatus[response.status] ?? "common.error");
}

export function ClaimForm({ branchId, locale }: { branchId: string; locale: Locale }) {
  const router = useRouter();
  const [ticketNumber, setTicketNumber] = useState("");
  const [state, setState] = useState<FormState>({ kind: "idle" });
  const fieldId = useId();
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const t = (key: MessageKey) => translate(locale, key);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.kind === "submitting") return;
    setState({ kind: "submitting" });
    try {
      const response = await fetch("/api/customer/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ branchId, ticketNumber }),
        cache: "no-store",
      });
      if (response.ok) {
        router.replace("/order");
        return;
      }
      setState({ kind: "error", message: await messageForFailure(response, locale) });
    } catch {
      setState({ kind: "error", message: t("common.error") });
    }
  }

  const hasError = state.kind === "error";
  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3 text-start">
      <label htmlFor={fieldId} className="text-lg font-semibold">
        {t("customer.entry.label")}
      </label>
      <p id={hintId} className="text-muted-foreground">
        {t("customer.entry.hint")}
      </p>
      <input
        id={fieldId}
        name="ticketNumber"
        value={ticketNumber}
        onChange={(event) => setTicketNumber(event.target.value)}
        required
        maxLength={CUSTOMER_SETTINGS.ticketNumberMaxLength}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        enterKeyHint="go"
        aria-describedby={hasError ? `${hintId} ${errorId}` : hintId}
        aria-invalid={hasError}
        // dir="auto": an order number like "A-12" reads correctly inside an Arabic page.
        dir="auto"
        className="border-foreground/40 min-h-12 rounded-lg border-2 bg-transparent px-4 text-2xl tracking-wide focus-visible:outline-2 focus-visible:outline-offset-2"
      />
      <p id={errorId} role="alert" className="text-destructive min-h-6 font-medium">
        {hasError ? state.message : ""}
      </p>
      <button
        type="submit"
        disabled={state.kind === "submitting"}
        className="bg-primary text-primary-foreground min-h-12 rounded-lg px-6 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-70"
      >
        {state.kind === "submitting" ? t("customer.entry.submitting") : t("customer.entry.submit")}
      </button>
    </form>
  );
}
