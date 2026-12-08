/**
 * Staff wording rules: every staff string exists in English and Arabic, is really translated, and keeps the same
 * placeholders; the sign-in page offers no sign-up or password reset.
 *
 * Module:   shared (i18n)
 * Serves:   FR-18 (staff text in English and Arabic), FR-03 · slice 04 items 1 and 4, Acceptance ("i18n completeness
 *           (English and Arabic) for every new key") · slice 05 (queue board texts, FR-11)
 */
import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { MESSAGES, type MessageKey } from "./messages";

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const staffKeys = (Object.keys(MESSAGES.en) as MessageKey[]).filter((key) => key.startsWith("staff."));
/** Keys whose whole text is a placeholder, so English and Arabic are rightly identical (none today). */
const PLACEHOLDER_ONLY = new Set<MessageKey>([]);

describe("FR-18 staff i18n completeness", () => {
  it("there are staff keys, including every role and the sign-in texts", () => {
    for (const key of ["staff.signIn.failed", "staff.signIn.askOwner", "staff.noAccess.body", "staff.notFound.body", "staff.role.auditor"] as const) {
      assert.ok(staffKeys.includes(key), key);
    }
  });

  it("FR-11 the queue board texts exist: columns, delayed, read-only, inactive, reconnecting, recently closed", () => {
    for (const key of [
      "staff.board.column.new",
      "staff.board.column.preparing",
      "staff.board.column.ready",
      "staff.board.delayed",
      "staff.board.readySince",
      "staff.board.readOnly",
      "staff.board.inactive",
      "staff.board.reconnecting",
      "staff.board.recentlyClosed",
      "staff.board.search",
    ] as const) {
      assert.ok(staffKeys.includes(key), key);
    }
    assert.ok(!staffKeys.some((key) => key.startsWith("staff.placeholder.")), "the slice 04 placeholder texts are gone");
  });

  it("every staff key has a non-empty Arabic text that differs from the English one", () => {
    const untranslated = staffKeys.filter((key) => !PLACEHOLDER_ONLY.has(key) && (!MESSAGES.ar[key]?.trim() || MESSAGES.ar[key] === MESSAGES.en[key]));
    assert.deepEqual(untranslated, []);
  });

  it("English and Arabic use the same placeholders", () => {
    const mismatched = staffKeys.filter((key) => placeholders(MESSAGES.en[key]).join() !== placeholders(MESSAGES.ar[key]).join());
    assert.deepEqual(mismatched, []);
  });

  it("the sign-in page points to the owner and offers no sign-up or password reset", () => {
    assert.equal(MESSAGES.en["staff.signIn.askOwner"], "Ask the restaurant owner for access.");
    const signInTexts = staffKeys.filter((key) => key.startsWith("staff.signIn.")).map((key) => MESSAGES.en[key]);
    assert.ok(signInTexts.every((text) => !/sign up|create an account|forgot|reset/i.test(text)));
  });
});
