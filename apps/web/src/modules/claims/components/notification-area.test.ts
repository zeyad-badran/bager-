/**
 * Tests for the notification area: each state has its own words in both languages, and a button only where one helps.
 *
 * Module:   claims
 * Serves:   FR-12, FR-18, AT-07, AT-08 · ADR-0007 §5, §6 · slice 06b items 6 and 7
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MESSAGES, type Locale } from "../../shared";
import type { NotificationView } from "../notification-view";
import { NotificationArea } from "./NotificationArea";

const noop = async () => undefined;
const render = (view: NotificationView, locale: Locale = "en", isBusy = false) =>
  renderToStaticMarkup(createElement(NotificationArea, { locale, view, isBusy, turnOn: noop, turnOff: noop, retry: noop })).replaceAll("&#x27;", "'");

describe("FR-12 / AT-08 NotificationArea", () => {
  it("renders nothing when hidden", () => {
    expect(render("hidden")).toBe("");
  });

  it.each([
    ["can-ask", "customer.notify.canAsk", "customer.notify.button"],
    ["asking", "customer.notify.asking", "customer.notify.button"],
    ["subscribed", "customer.notify.subscribed", "customer.notify.turnOff"],
    ["error", "customer.notify.error", "customer.notify.retry"],
    ["denied", "customer.notify.denied", null],
    ["unsupported", "customer.notify.unsupported", null],
  ] as const)("%s: its own text, announced politely, in English and Arabic", (view, textKey, buttonKey) => {
    for (const locale of ["en", "ar"] as const) {
      const html = render(view, locale);
      expect(html).toMatch(new RegExp(`<p aria-live="polite"[^>]*>${MESSAGES[locale][textKey].replace(/[.?]/g, "\\$&")}</p>`));
      expect(html.match(/<button/g)?.length ?? 0).toBe(buttonKey === null ? 0 : 1);
      if (buttonKey !== null) expect(html).toContain(`>${MESSAGES[locale][buttonKey]}</button>`);
    }
  });

  it("the button stays focusable while the phone asks", () => {
    expect(render("asking", "en", true)).toContain('aria-disabled="true"');
    expect(render("asking", "en", true)).not.toMatch(/ disabled=/);
  });

  it("uses logical alignment only, so right-to-left needs no second layout", () => {
    expect(render("can-ask", "ar")).not.toMatch(/\b(text-left|text-right|ml-|mr-|pl-|pr-)/);
  });
});
