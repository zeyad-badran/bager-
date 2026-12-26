/**
 * Restaurant setup end to end: the invited owner creates the restaurant and a branch, adds a cashier, prints the QR; who may
 * not do this; the last owner; changing a password. Auth and the staff tables are the in-memory fake.
 *
 * Module:   staff-access (apps/web/e2e)
 * Serves:   FR-01, FR-02, FR-03, FR-07, FR-18, AT-02, AT-11 · slice 07b Acceptance
 *
 * Expected text comes from the catalogue, so a copy change cannot break the tests.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { MESSAGES, formatMessage, type Locale, type MessageKey } from "../src/modules/shared";
import CUSTOMER from "./support/fake-data.json";
import STAFF from "./support/fake-staff-data.json";

const en = MESSAGES.en;
const ALPHA = "10000000-0000-4000-8000-000000000001";
const BETA = "10000000-0000-4000-8000-000000000002";
const DOWNTOWN = "20000000-0000-4000-8000-000000000001";
const AIRPORT = "20000000-0000-4000-8000-000000000002";
const MADE_UP = "10000000-0000-4000-8000-0000000000ff";
const RESTAURANT = "Falafel House";
const CASHIER = "new.cashier@example.test";
const PARTNER = "new.partner@example.test";

async function signIn(page: Page, email: string, password = STAFF.password, locale: Locale = "en", origin = ""): Promise<void> {
  await page.context().clearCookies();
  await page.goto(`${origin}/staff/sign-in`);
  await page.getByLabel(MESSAGES[locale]["staff.signIn.email"]).fill(email);
  await page.getByLabel(MESSAGES[locale]["staff.signIn.password"]).fill(password);
  await page.getByRole("button", { name: MESSAGES[locale]["staff.signIn.submit"] }).click();
  await page.waitForURL((url) => !url.pathname.endsWith("/sign-in"));
}

const button = (scope: Page | Locator, key: MessageKey, locale: Locale = "en") => scope.getByRole("button", { name: MESSAGES[locale][key], exact: true });
const staffAction = (key: MessageKey, email: string) => formatMessage("en", "staff.team.actionFor", { action: en[key], email });
const row = (page: Page, email: string) => page.getByTestId("staff-row").filter({ hasText: email });

async function createRestaurant(page: Page): Promise<void> {
  await page.getByLabel(en["staff.setup.name"]).fill(RESTAURANT);
  await button(page, "staff.setup.submit").click();
  await expect(page).toHaveURL(/\/branches\/new$/);
}

async function addBranch(page: Page, name: string, customerName = ""): Promise<void> {
  await page.getByLabel(en["staff.branch.name"], { exact: true }).fill(name);
  await page.getByLabel(en["staff.branch.displayName"]).fill(customerName);
  await button(page, "staff.branch.add").click();
}

async function addPerson(page: Page, email: string, role: string, place: string | null): Promise<void> {
  const form = page.getByTestId("add-staff");
  await form.getByLabel(en["staff.team.email"]).fill(email);
  await form.getByLabel(en["staff.team.role"]).selectOption(role);
  if (place !== null) await form.getByLabel(en["staff.team.scope"]).selectOption({ label: place });
  await button(form, "staff.team.add").click();
}

test.beforeEach(async ({ request }) => {
  await request.post(`http://127.0.0.1:${STAFF.port}/__test__/reset-onboarding`);
});

test.describe("FR-01 restaurant setup, English", () => {
  test.use({ locale: "en-US" });

  test("invited owner: restaurant, branch, cashier; the cashier sees only that branch; the QR link opens its number page", async ({ page }) => {
    await signIn(page, "new.owner@example.test");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(en["staff.setup.title"]);

    // A blank name is refused by the field, which gets the focus; the invitation is still open afterwards.
    await button(page, "staff.setup.submit").click();
    await expect(page.getByTestId("error-name")).toHaveText(en["staff.manage.error.name"]);
    await expect(page.getByLabel(en["staff.setup.name"])).toBeFocused();
    await createRestaurant(page);

    // First branch, with the default time zone and a customer name.
    await expect(page.getByLabel(en["staff.branch.timeZone"])).toHaveValue("Asia/Amman");
    await addBranch(page, "Rainbow Street", "Falafel House Rainbow");
    const next = page.getByTestId("next-steps");
    await expect(next.getByRole("link")).toHaveText([en["staff.next.staff"], en["staff.next.qr"], en["staff.next.order"]]);

    // A second branch does not bring the next steps back.
    await page.getByRole("link", { name: en["staff.branch.add"], exact: true }).click();
    await addBranch(page, "Harbour");
    await expect(page.getByTestId("branch-list").getByRole("listitem")).toHaveCount(2);
    await expect(next).toHaveCount(0);

    // Staff: no account yet, then the cashier at one branch, then the same again.
    await page.getByRole("link", { name: en["staff.manage.staff"], exact: true }).click();
    await addPerson(page, "nobody@example.test", "cashier", "Rainbow Street");
    await expect(page.getByTestId("error-email")).toHaveText(formatMessage("en", "staff.team.noAccount", { email: "nobody@example.test" }));
    await expect(page.getByTestId("add-staff").getByLabel(en["staff.team.role"])).toHaveValue("cashier"); // nothing typed is lost
    await addPerson(page, CASHIER, "cashier", "Rainbow Street");
    await expect(page.getByTestId("add-staff").getByRole("status")).toHaveText(formatMessage("en", "staff.team.added", { email: CASHIER }));
    await expect(row(page, CASHIER)).toContainText("Rainbow Street");
    await expect(page.getByTestId("add-staff").getByLabel(en["staff.team.email"])).toHaveValue("");
    await addPerson(page, CASHIER, "kitchen", "Rainbow Street");
    await expect(page.getByTestId("error-email")).toHaveText(formatMessage("en", "staff.team.alreadyMember", { email: CASHIER }));

    // The QR page of the first branch.
    await page.getByRole("link", { name: en["staff.manage.branches"], exact: true }).click();
    await page.getByRole("link", { name: formatMessage("en", "staff.branch.actionFor", { action: en["staff.branch.qr"], branch: "Rainbow Street" }) }).click();
    const sheet = page.getByTestId("qr-sheet");
    await expect(sheet).toContainText(RESTAURANT);
    await expect(sheet).toContainText("Falafel House Rainbow");
    await expect(sheet).toContainText(en["staff.qr.sheet.title"]);
    await expect(sheet).toContainText(MESSAGES.ar["staff.qr.sheet.title"]);
    await expect(page.getByTestId("qr-warnings")).toContainText(en["staff.qr.warning"]);
    const link = (await page.getByTestId("qr-link").innerText()).trim();
    const branchId = /\/manage\/[^/]+\/branches\/([^/]+)\/qr$/.exec(page.url())?.[1];
    expect(link).toBe(`${new URL(page.url()).origin}/b/${branchId}`);
    await expect(sheet.getByRole("img")).toHaveAccessibleName(formatMessage("en", "staff.qr.imageLabel", { link }));

    // On paper only the sheet remains.
    await page.emulateMedia({ media: "print" });
    await expect(sheet).toBeVisible();
    for (const hidden of [page.getByTestId("signed-in-as"), page.getByTestId("manage-header"), page.getByTestId("qr-warnings"), button(page, "staff.qr.print")]) await expect(hidden).toBeHidden();
    await page.emulateMedia({ media: "screen" });

    // The printed link opens that branch's number page.
    await page.goto(link);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(RESTAURANT);
    await expect(page.getByText("Falafel House Rainbow")).toBeVisible();
    await expect(page.getByLabel(en["customer.entry.label"])).toBeVisible();

    // The cashier goes straight to the one branch and has no way to manage anything.
    await signIn(page, CASHIER);
    await expect(page).toHaveURL(new RegExp(`/staff/${branchId}$`));
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Rainbow Street");
    await expect(page.getByRole("link", { name: en["staff.manage.linkShort"] })).toHaveCount(0);
    expect((await (await page.request.get("/api/staff/session")).json()).branches).toHaveLength(1);
  });

  test("the invitation works once: the owner's next sign-in offers no second restaurant", async ({ page }) => {
    await signIn(page, "new.owner@example.test");
    await createRestaurant(page);
    await signIn(page, "new.owner@example.test");
    await expect(page).toHaveURL(/\/staff\/manage\/[^/]+$/);
    await expect(page.getByText(en["staff.branch.none"])).toBeVisible();
    await expect(page.getByTestId("create-restaurant")).toHaveCount(0);
  });

  test("not invited: a clear message with the account's email, and no form", async ({ page }) => {
    await signIn(page, "stranger@example.test");
    await expect(page.getByTestId("staff-message")).toContainText(formatMessage("en", "staff.noAccess.body", { account: "stranger@example.test" }));
    await expect(page.getByTestId("create-restaurant")).toHaveCount(0);
  });

  test("FR-02 edit a branch: inactive is written in the list and warned about on the QR page", async ({ page }) => {
    await signIn(page, "new.owner@example.test");
    await createRestaurant(page);
    await addBranch(page, "Rainbow Street");
    await page.getByRole("link", { name: formatMessage("en", "staff.branch.actionFor", { action: en["staff.branch.edit"], branch: "Rainbow Street" }) }).click();
    await page.getByLabel(en["staff.branch.name"], { exact: true }).fill("Rainbow Corner");
    await page.getByLabel(en["staff.branch.timeZone"]).selectOption("Europe/London");
    await page.getByLabel(en["staff.branch.locale"]).selectOption("ar");
    await page.getByLabel(en["staff.branch.isActive"], { exact: true }).uncheck();
    await button(page, "staff.branch.save").click();
    await expect(page.getByTestId("branch-form").getByRole("status")).toHaveText(en["staff.branch.saved"]);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(formatMessage("en", "staff.branch.editTitle", { branch: "Rainbow Corner" }));

    await page.reload();
    await expect(page.getByLabel(en["staff.branch.timeZone"])).toHaveValue("Europe/London");
    await expect(page.getByLabel(en["staff.branch.locale"])).toHaveValue("ar");
    await expect(page.getByLabel(en["staff.branch.isActive"], { exact: true })).not.toBeChecked();
    await page.getByRole("link", { name: en["staff.branch.qr"], exact: true }).click();
    await expect(page.getByTestId("qr-warnings")).toContainText(en["staff.qr.inactive"]);
    await page.getByRole("link", { name: en["staff.manage.branches"], exact: true }).click();
    await expect(page.getByTestId("branch-list")).toContainText(en["staff.picker.inactive"]);
  });

  test("FR-03 staff: change a role, the last owner stays, remove with confirmation, and leave after handing over", async ({ page }) => {
    await signIn(page, "new.owner@example.test");
    await createRestaurant(page);
    await addBranch(page, "Rainbow Street");
    await page.getByRole("link", { name: en["staff.manage.staff"], exact: true }).click();
    await addPerson(page, PARTNER, "manager", en["staff.team.scopeAll"]);
    await expect(page.getByTestId("staff-row")).toHaveCount(2); // the answer empties the form: wait before typing again
    await addPerson(page, CASHIER, "cashier", "Rainbow Street");
    await expect(page.getByTestId("staff-row")).toHaveCount(3);

    // The only owner can neither leave nor step down.
    const remove = page.getByTestId("remove-staff").filter({ visible: true }); // every row has its own closed dialog
    await page.getByRole("button", { name: staffAction("staff.team.remove", "new.owner@example.test") }).click();
    await expect(remove).toContainText(formatMessage("en", "staff.team.removeSelf", { restaurant: RESTAURANT }));
    await button(remove, "staff.team.removeConfirm").click();
    await expect(remove.getByRole("alert")).toHaveText(en["staff.manage.error.lastOwner"]);
    await button(remove, "staff.team.removeKeep").click();
    await expect(page.getByTestId("staff-row")).toHaveCount(3);

    // Hand over: the partner becomes an owner (always the whole restaurant, so the place question goes away).
    await page.getByRole("button", { name: staffAction("staff.team.change", PARTNER) }).click();
    const change = page.getByTestId("change-role").filter({ visible: true });
    await change.getByLabel(en["staff.team.role"]).selectOption("owner");
    await expect(change.getByLabel(en["staff.team.scope"])).toHaveCount(0);
    await button(change, "staff.team.save").click();
    await expect(page.getByTestId("staff-notice")).toHaveText(formatMessage("en", "staff.team.changed", { email: PARTNER }));
    await expect(page.getByTestId("staff-notice")).toBeFocused();
    await expect(row(page, PARTNER)).toContainText(en["staff.role.owner"]);

    await page.getByRole("button", { name: staffAction("staff.team.remove", CASHIER) }).click();
    await button(remove, "staff.team.removeConfirm").click();
    await expect(page.getByTestId("staff-notice")).toHaveText(formatMessage("en", "staff.team.removed", { email: CASHIER }));
    await expect(row(page, CASHIER)).toHaveCount(0);

    // With a second owner the first may leave, and lands on a page that makes sense for them.
    await page.getByRole("button", { name: staffAction("staff.team.remove", "new.owner@example.test") }).click();
    await button(remove, "staff.team.removeConfirm").click();
    await expect(page).toHaveURL(/\/staff$/);
    await expect(page.getByTestId("staff-message")).toContainText(en["staff.noAccess.title"]);

    // The removed cashier has no access on the next request.
    await signIn(page, CASHIER);
    await expect(page.getByTestId("staff-message")).toContainText(en["staff.noAccess.title"]);
  });
});

test.describe("AT-11 who may not manage", () => {
  test.use({ locale: "en-US" });

  test("cashier: another tenant's restaurant, their own and a made-up id give one 'not found'", async ({ page }) => {
    await signIn(page, "alpha.cashier@example.test");
    const texts: string[] = [];
    for (const path of [ALPHA, BETA, MADE_UP, "nope", `${ALPHA}/staff`, `${ALPHA}/branches/new`, `${ALPHA}/branches/${DOWNTOWN}`, `${ALPHA}/branches/${DOWNTOWN}/qr`]) {
      await page.goto(`/staff/manage/${path}`);
      texts.push(await page.getByTestId("staff-message").innerText());
    }
    expect(texts[0]).toContain(en["staff.manage.notFound.title"]);
    expect(new Set(texts).size).toBe(1);
  });

  test("manager: edits branches from the picker's link, reads the staff list, and gets no staff buttons", async ({ page }) => {
    await signIn(page, "alpha.manager@example.test");
    await page.getByTestId("manage-links").getByRole("link", { name: formatMessage("en", "staff.manage.link", { restaurant: "Alpha Burgers" }) }).click();
    await expect(page.getByTestId("branch-list").getByRole("listitem")).toHaveCount(2);
    await page.getByRole("link", { name: en["staff.manage.staff"], exact: true }).click();
    await expect(page.getByText(en["staff.team.readOnly"])).toBeVisible();
    await expect(page.getByTestId("staff-row")).toHaveCount(6);
    await expect(page.getByTestId("add-staff")).toHaveCount(0);
    await expect(page.getByTestId("staff-list").getByRole("button")).toHaveCount(0);
  });

  test("branch manager: link on the board, only their branch and its people; the other branch is 'not found'", async ({ page }) => {
    await signIn(page, "alpha.branch.manager@example.test");
    await expect(page).toHaveURL(new RegExp(`/staff/${DOWNTOWN}$`));
    await page.getByRole("link", { name: en["staff.manage.linkShort"] }).click();
    await expect(page.getByTestId("branch-list").getByRole("listitem")).toHaveCount(1);
    await expect(page.getByRole("link", { name: en["staff.branch.add"], exact: true })).toHaveCount(0);
    await page.goto(`/staff/manage/${ALPHA}/branches/${AIRPORT}`);
    await expect(page.getByTestId("staff-message")).toContainText(en["staff.manage.notFound.title"]);
    await page.goto(`/staff/manage/${ALPHA}/staff`);
    await expect(page.getByTestId("staff-row")).toHaveCount(3);
  });
});

test.describe("FR-07 QR page without a public address", () => {
  test.use({ locale: "en-US" });

  test("says why and prints nothing", async ({ page }) => {
    const origin = `http://127.0.0.1:${CUSTOMER.pushAppPort}`; // the second server has an empty PUBLIC_BASE_URL
    await signIn(page, "alpha.owner@example.test", STAFF.password, "en", origin);
    await page.goto(`${origin}/staff/manage/${ALPHA}/branches/${DOWNTOWN}/qr`);
    await expect(page.getByTestId("staff-message")).toContainText(en["staff.qr.blocked.missing"]);
    await expect(page.getByTestId("qr-sheet")).toHaveCount(0);
    await expect(button(page, "staff.qr.print")).toHaveCount(0);
  });
});

test.describe("FR-03 change my password", () => {
  test.use({ locale: "en-US" });

  test("wrong current password, too short, then changed: only the new one signs in", async ({ page }) => {
    const email = "password.tester@example.test";
    const next = "a much better one";
    await signIn(page, email); // no restaurant yet: everyone signed in can do this
    await page.getByRole("link", { name: en["staff.password.title"] }).click();
    const fill = async (current: string, value: string) => {
      await page.getByLabel(en["staff.password.current"]).fill(current);
      await page.getByLabel(en["staff.password.new"], { exact: true }).fill(value);
      await page.getByLabel(en["staff.password.repeat"]).fill(value);
      await button(page, "staff.password.submit").click();
    };
    await fill("not my password", next);
    await expect(page.getByTestId("error-currentPassword")).toHaveText(en["staff.password.currentWrong"]);
    await expect(page.getByLabel(en["staff.password.current"])).toBeFocused();
    await fill(STAFF.password, "too short");
    await expect(page.getByTestId("error-newPassword")).toHaveText(en["staff.password.weak"]);
    await fill(STAFF.password, next);
    await expect(page.getByTestId("password-form").getByRole("status")).toHaveText(en["staff.password.done"]);
    await expect(page.getByLabel(en["staff.password.current"])).toHaveValue("");

    // Still signed in here; elsewhere the old password is refused and the new one works.
    await page.goto("/staff");
    await expect(page.getByTestId("staff-message")).toBeVisible();
    await page.context().clearCookies();
    await page.goto("/staff/sign-in");
    await page.getByLabel(en["staff.signIn.email"]).fill(email);
    await page.getByLabel(en["staff.signIn.password"]).fill(STAFF.password);
    await button(page, "staff.signIn.submit").click();
    await expect(page.locator("form [role=alert]")).toHaveText(en["staff.signIn.failed"]);
    await signIn(page, email, next);
  });
});

test.describe("FR-18 setup in Arabic", () => {
  test.use({ locale: "ar-JO", viewport: { width: 390, height: 844 } });

  test("right-to-left on a phone, from the restaurant to the QR page, with no sideways scrolling", async ({ page }) => {
    const ar = MESSAGES.ar;
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await signIn(page, "new.owner@example.test", STAFF.password, "ar");
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    await page.getByLabel(ar["staff.setup.name"]).fill("بيت الفلافل");
    await fits();
    await button(page, "staff.setup.submit", "ar").click();
    await expect(page.getByLabel(ar["staff.branch.locale"])).toHaveValue("ar");
    await page.getByLabel(ar["staff.branch.name"], { exact: true }).fill("شارع الرينبو");
    await fits();
    await button(page, "staff.branch.add", "ar").click();
    await expect(page.getByTestId("next-steps")).toBeVisible();
    await fits();
    await page.getByRole("link", { name: ar["staff.next.staff"], exact: true }).click();
    await expect(page.getByTestId("staff-row")).toHaveCount(1);
    await fits();
    await page.getByRole("link", { name: ar["staff.manage.branches"], exact: true }).click();
    await page.getByRole("link", { name: formatMessage("ar", "staff.branch.actionFor", { action: ar["staff.branch.qr"], branch: "شارع الرينبو" }) }).click();
    // The branch's own language comes first on the sheet.
    await expect(page.getByTestId("qr-sheet").locator("[lang]").first()).toHaveAttribute("lang", "ar");
    await fits();
  });
});
