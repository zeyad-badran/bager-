/**
 * The way back from /order to this branch's number page. The iPhone Home Screen app has no address bar and no buttons of
 * its own, so without this link the customer could not type another number there.
 *
 * Module:   claims
 * Serves:   FR-13, FR-07, FR-18 · ADR-0007 §6 (Home Screen app) · WCAG 2.2 AA (44 px target) · found on a real iPhone
 *           (docs/manual-test-notifications.md section 4.4)
 */
import { translate, type Locale, type MessageKey } from "../../shared";

export interface EntryLinkProps {
  readonly locale: Locale;
  /** From branchEntryPath(): null when this browser has not claimed at any branch, and then nothing is shown. */
  readonly href: string | null;
  readonly labelKey: MessageKey;
  readonly hintKey?: MessageKey;
}

export function EntryLink({ locale, href, labelKey, hintKey }: EntryLinkProps) {
  if (href === null) return null;
  return (
    <div className="flex flex-col gap-2 text-start">
      {/* A plain link on purpose: a full page load, so nothing of the old order's page is kept. */}
      <a
        href={href}
        className="border-border flex min-h-11 w-full items-center justify-center rounded-lg border px-4 text-center font-medium focus-visible:outline-2 focus-visible:outline-offset-2"
      >
        {translate(locale, labelKey)}
      </a>
      {hintKey === undefined ? null : <p className="text-muted-foreground text-sm">{translate(locale, hintKey)}</p>}
    </div>
  );
}
