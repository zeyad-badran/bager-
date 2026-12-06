/**
 * Tests for the InstallPrompt component: absent while notifications are disabled (slice 03 default), and the
 * install steps follow ADR-0007 §6 when shown.
 *
 * Module:   claims
 * Serves:   FR-12, AT-08 · ADR-0007 §5 (wording), §6 (install prompt rules) · slice 03 item 5
 */
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it } from "vitest";
import { MESSAGES } from "../../shared";
import { CUSTOMER_SETTINGS } from "../settings";
import { InstallPrompt, InstallSteps } from "./InstallPrompt";

const noop = () => undefined;

describe("slice 03 item 5: InstallPrompt is off while notificationsEnabled is false", () => {
  it("the setting is false in this slice", () => {
    assert.equal(CUSTOMER_SETTINGS.notificationsEnabled, false);
  });

  it("renders nothing with the default setting", () => {
    assert.equal(renderToStaticMarkup(createElement(InstallPrompt, { locale: "en" })), "");
  });

  it("renders nothing on the server even when enabled (it decides only in the browser, after the claim)", () => {
    assert.equal(renderToStaticMarkup(createElement(InstallPrompt, { locale: "en", enabled: true })), "");
  });
});

describe("ADR-0007 §6 install steps", () => {
  const html = renderToStaticMarkup(createElement(InstallSteps, { locale: "en", onDismiss: noop }));

  it("one benefit sentence, three steps (Share, Add to Home Screen, open the new icon) and the re-entry note", () => {
    for (const key of [
      "customer.install.benefit",
      "customer.install.step1",
      "customer.install.step2",
      "customer.install.step3",
      "customer.install.reenter",
    ] as const) {
      assert.ok(html.includes(MESSAGES.en[key]), key);
    }
    assert.equal((html.match(/<li/g) ?? []).length, 3);
  });

  it("can be dismissed with a real button and never asks for permission itself", () => {
    assert.ok(html.includes(`>${MESSAGES.en["customer.install.dismiss"]}</button>`));
    assert.equal((html.match(/<button/g) ?? []).length, 1);
  });

  it("renders in Arabic too", () => {
    const arabic = renderToStaticMarkup(createElement(InstallSteps, { locale: "ar", onDismiss: noop }));
    assert.ok(arabic.includes(MESSAGES.ar["customer.install.step2"]));
  });
});
