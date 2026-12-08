/**
 * Smoke tests for staff sign-in, the branch picker, the placeholder branch page and sign-out, in English and Arabic.
 * Auth and the staff tables are the in-memory fake (e2e/support/fake-staff-auth.mjs).
 *
 * Module:   staff-access (apps/web/e2e)
 * Serves:   FR-02 (branch-scoped access in the UI), FR-03 (staff authenticate; server-side checks), AT-11 (a branch you
 *           may not access looks like one that does not exist; 401 without a session), FR-18 (EN/AR, LTR/RTL,
 *           saved preferred locale) · slice 04 Acceptance
 *
 * Expected text comes from the catalogue, so a copy change cannot break the tests.
 */
import { expect, test, type Page } from "@playwright/test";
import { MESSAGES, formatMessage } from "../src/modules/shared";
import STAFF from "./support/fake-staff-data.json";

const en = MESSAGES.en;
const ar = MESSAGES.ar;
/** The id of a branch in the fake data, by name (fails loudly if the data changes). */
function branchId(name: string): string {
  const branch = STAFF.branches.find((b) => b.name === name);
  if (!branch) throw new Error(`fake-staff-data.json has no branch "${name}"`);
  return branch.id;
}
const DOWNTOWN = branchId("Alpha Downtown");
const AIRPORT = branchId("Alpha Airport");
const BETA_MALL = branchId("Beta Mall");
const MADE_UP_BRANCH = "20000000-0000-4000-8000-0000000000ff";

async function signIn(page: Page, email: string, password = STAFF.password, locale: "en" | "ar" = "en"): Promise<void> {
  await page.goto("/staff/sign-in");
  await page.getByLabel(MESSAGES[locale]["staff.signIn.email"]).fill(email);
  await page.getByLabel(MESSAGES[locale]["staff.signIn.password"]).fill(password);
  await page.getByRole("button", { name: MESSAGES[locale]["staff.signIn.submit"] }).click();
}

test.describe("FR-03 unauthenticated access", () => {
  test.describe("English browser", () => {
    test.use({ locale: "en-US" });

    test("/staff redirects to the sign-in page, left-to-right, with no sign-up or reset link", async ({ page }) => {
      await page.goto("/staff");
      await expect(page).toHaveURL(/\/staff\/sign-in$/);
      await expect(page.locator("html")).toHaveAttribute("lang", "en");
      await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(en["staff.signIn.title"]);
      await expect(page.getByText(en["staff.signIn.askOwner"])).toBeVisible();
      await expect(page.getByRole("link")).toHaveCount(0);
    });

    test("a branch page redirects to sign-in too", async ({ page }) => {
      await page.goto(`/staff/${DOWNTOWN}`);
      await expect(page).toHaveURL(/\/staff\/sign-in$/);
    });

    test("/api/staff/session answers 401 with the same body every time", async ({ request }) => {
      for (const path of ["/api/staff/session", "/api/staff/anything"]) {
        const response = await request.get(path);
        expect(response.status()).toBe(401);
        expect(await response.text()).toBe('{"error":"UNAUTHORIZED"}');
      }
    });
  });

  test.describe("Arabic browser", () => {
    test.use({ locale: "ar-JO" });

    test("/staff redirects to the sign-in page, right-to-left, in Arabic", async ({ page }) => {
      await page.goto("/staff");
      await expect(page).toHaveURL(/\/staff\/sign-in$/);
      await expect(page.locator("html")).toHaveAttribute("lang", "ar");
      await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(ar["staff.signIn.title"]);
    });
  });
});

test.describe("FR-03 sign-in failures", () => {
  test.use({ locale: "en-US" });

  test("a wrong password and an unknown email show the same generic message", async ({ page }) => {
    await signIn(page, "alpha.owner@example.test", "wrong-password");
    const alert = page.locator("form [role=alert]");
    await expect(alert).toHaveText(en["staff.signIn.failed"]);
    await expect(page.getByLabel(en["staff.signIn.password"])).toHaveAttribute("aria-invalid", "true");
    // The typed email stays (no retyping at the counter); the password never comes back.
    await expect(page.getByLabel(en["staff.signIn.email"])).toHaveValue("alpha.owner@example.test");
    await expect(page.getByLabel(en["staff.signIn.password"])).toHaveValue("");

    await signIn(page, "nobody@example.test");
    await expect(page.locator("form [role=alert]")).toHaveText(en["staff.signIn.failed"]);
    await expect(page).toHaveURL(/\/staff\/sign-in$/);
  });

  test("an empty form asks for both fields", async ({ page }) => {
    await page.goto("/staff/sign-in");
    await page.getByRole("button", { name: en["staff.signIn.submit"] }).click();
    await expect(page.locator("form [role=alert]")).toHaveText(en["staff.signIn.missing"]);
  });
});

test.describe("FR-02 sign-in, branch picker, placeholder, sign-out", () => {
  test.use({ locale: "en-US" });

  test("owner: picker with both Alpha branches, then the placeholder, then sign-out returns to sign-in", async ({ page, context }) => {
    await signIn(page, "alpha.owner@example.test");
    await expect(page).toHaveURL(/\/staff$/);
    const picker = page.getByTestId("branch-picker");
    await expect(picker.getByRole("link")).toHaveCount(2);
    await expect(picker).not.toContainText("Beta");

    // SECURITY: the session cookie is HttpOnly (the @supabase/ssr default is not).
    const sessionCookies = (await context.cookies()).filter((c) => /^sb-.+-auth-token/.test(c.name));
    expect(sessionCookies.length).toBeGreaterThan(0);
    expect(sessionCookies.every((c) => c.httpOnly && c.sameSite === "Lax")).toBe(true);

    await picker.getByRole("link", { name: /Alpha Airport/ }).click();
    await expect(page).toHaveURL(new RegExp(`/staff/${AIRPORT}$`));
    // Slice 05 replaced the placeholder with the board; its header names the branch, restaurant and role.
    const header = page.getByTestId("board-header");
    await expect(header.getByRole("heading", { level: 1 })).toHaveText("Alpha Airport");
    await expect(header).toContainText("Alpha Burgers");
    await expect(header).toContainText(formatMessage("en", "staff.board.role", { role: en["staff.role.owner"] }));
    await expect(page.getByTestId("signed-in-as")).toContainText("Alpha Owner");

    const session = await page.request.get("/api/staff/session");
    expect(session.status()).toBe(200);
    expect((await session.json()).branches.map((b: { id: string }) => b.id).sort()).toEqual([DOWNTOWN, AIRPORT].sort());

    await page.getByRole("button", { name: en["staff.signOut"] }).click();
    await expect(page).toHaveURL(/\/staff\/sign-in$/);
    await page.goto("/staff");
    await expect(page).toHaveURL(/\/staff\/sign-in$/);
    expect((await page.request.get("/api/staff/session")).status()).toBe(401);
  });

  test("AT-11 cashier: straight to Downtown; Airport, a Beta branch and a made-up id show the same 'not found'", async ({ page }) => {
    await signIn(page, "alpha.cashier@example.test");
    await expect(page).toHaveURL(new RegExp(`/staff/${DOWNTOWN}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Alpha Downtown");

    const notFoundText: string[] = [];
    for (const id of [AIRPORT, BETA_MALL, MADE_UP_BRANCH, "not-a-uuid"]) {
      await page.goto(`/staff/${id}`);
      notFoundText.push(await page.getByTestId("staff-message").innerText());
    }
    expect(notFoundText[0]).toContain(en["staff.notFound.title"]);
    expect(new Set(notFoundText).size).toBe(1);
  });

  test("stranger (no membership): a plain 'no access' page", async ({ page }) => {
    await signIn(page, "stranger@example.test");
    await expect(page.getByTestId("staff-message")).toContainText(en["staff.noAccess.title"]);
    await expect(page.getByTestId("branch-picker")).toHaveCount(0);
  });

  test("FR-18 a saved preferred locale (Arabic) wins over an English browser on staff pages only", async ({ page }) => {
    await signIn(page, "alpha.kitchen@example.test");
    await expect(page).toHaveURL(new RegExp(`/staff/${DOWNTOWN}$`));
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await expect(page.locator("html")).toHaveAttribute("lang", "ar");
    await expect(page.getByRole("button", { name: ar["staff.signOut"] })).toBeVisible();

    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
  });
});
