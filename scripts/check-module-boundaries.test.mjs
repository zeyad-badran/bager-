/**
 * Tests for the module boundary and header checker.
 *
 * Serves:   docs/code-style.md §1 and §3. Proves the checker can FAIL, not only pass:
 *           a checker that never complains would look identical to a working one.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, it } from "vitest";
import { findViolations } from "./check-module-boundaries.mjs";

const HEADER = "/**\n * Fixture.\n *\n * Module:   x\n * Serves:   FR-01\n */\n";
const roots = [];

/** Build a throwaway repo with the given { "relative/path.ts": "source" } files. */
function makeRepo(files) {
  const root = mkdtempSync(path.join(tmpdir(), "bager-boundaries-"));
  roots.push(root);
  for (const [relative, source] of Object.entries(files)) {
    const full = path.join(root, relative);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, source);
  }
  return root;
}

afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

const M = "apps/web/src/modules";

describe("module boundaries", () => {
  it("allows importing another module through its index", () => {
    const root = makeRepo({
      [`${M}/orders/index.ts`]: HEADER + "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + 'import { a } from "../orders";\nexport const b = a;\n',
    });
    assert.deepEqual(findViolations(root), []);
  });

  it("allows files inside one module to import each other freely", () => {
    const root = makeRepo({
      [`${M}/orders/index.ts`]: HEADER + 'export { a } from "./internal";\n',
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
    });
    assert.deepEqual(findViolations(root), []);
  });

  it("rejects a deep import into another module", () => {
    const root = makeRepo({
      [`${M}/orders/index.ts`]: HEADER + 'export { a } from "./internal";\n',
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + 'import { a } from "../orders/internal";\nexport const b = a;\n',
    });
    const violations = findViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, "BOUNDARY");
    assert.match(violations[0].message, /orders/);
  });

  it("rejects a deep re-export too", () => {
    const root = makeRepo({
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + 'export { a } from "../orders/internal";\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "BOUNDARY").length, 1);
  });

  it("rejects code outside the modules folder that reaches into a module", () => {
    const root = makeRepo({
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
      "apps/web/src/app/page.ts": HEADER + 'import { a } from "../modules/orders/internal";\nexport const b = a;\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "BOUNDARY").length, 1);
  });

  it("rejects product code importing from spikes/", () => {
    const root = makeRepo({
      "spikes/web-push/try.ts": "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + 'import { a } from "../../../../../spikes/web-push/try";\nexport const b = a;\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "BOUNDARY").length, 1);
  });

  it("ignores import-looking text inside comments", () => {
    const root = makeRepo({
      [`${M}/orders/internal.ts`]: HEADER + "export const a = 1;\n",
      [`${M}/queue/index.ts`]: HEADER + '// import { a } from "../orders/internal";\nexport {};\n',
    });
    assert.deepEqual(findViolations(root), []);
  });
});

describe("file headers", () => {
  it("rejects a file without a header comment", () => {
    const root = makeRepo({ [`${M}/orders/index.ts`]: "export const a = 1;\n" });
    const violations = findViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, "HEADER");
  });

  it("rejects a header that has no Serves line", () => {
    const root = makeRepo({ [`${M}/orders/index.ts`]: "/**\n * Module: x\n */\nexport const a = 1;\n" });
    const violations = findViolations(root);
    assert.equal(violations.length, 1);
    assert.match(violations[0].message, /Serves:/);
  });
});

describe("service client and service-role key (slice 03, rule SERVICE-KEY)", () => {
  const REPOSITORY = `${M}/claims/supabase-claims-repository.ts`;
  const CLIENT_IMPORT = 'import { createClient } from "@supabase/supabase-js";\nexport const c = createClient;\n';
  const KEY_READ = "export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n";

  it("allows the claims repository to import the Supabase client and read the key", () => {
    const root = makeRepo({ [REPOSITORY]: HEADER + CLIENT_IMPORT + KEY_READ });
    assert.deepEqual(findViolations(root), []);
  });

  it("rejects any other file that imports @supabase/supabase-js", () => {
    const root = makeRepo({ [`${M}/orders/db.ts`]: HEADER + CLIENT_IMPORT });
    const violations = findViolations(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, "SERVICE-KEY");
  });

  it("rejects a sub-path or dynamic import of the client elsewhere", () => {
    const root = makeRepo({
      "apps/web/src/app/x.ts": HEADER + 'export const m = import("@supabase/supabase-js/dist/main");\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "SERVICE-KEY").length, 1);
  });

  it("rejects any other file that names SUPABASE_SERVICE_ROLE_KEY, including a NEXT_PUBLIC_ variant", () => {
    const root = makeRepo({
      [`${M}/claims/runtime.ts`]: HEADER + KEY_READ,
      "apps/web/src/app/page.tsx": HEADER + "export const k = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;\n",
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "SERVICE-KEY").length, 2);
  });

  it("ignores the key name inside a comment", () => {
    const root = makeRepo({ [`${M}/claims/index.ts`]: HEADER + "// SUPABASE_SERVICE_ROLE_KEY stays in the repository\nexport {};\n" });
    assert.deepEqual(findViolations(root), []);
  });
});

describe("Edge Functions (slice 06a item 4: HEADER and SERVICE-KEY cover supabase/functions)", () => {
  const F = "supabase/functions";
  const DENO_KEY_READ = 'export const k = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");\n';
  const NPM_CLIENT = 'import { createClient } from "npm:@supabase/supabase-js@2.45.0";\nexport const c = createClient;\n';

  it("allows exactly the dispatcher repository to read the key and create a client", () => {
    const root = makeRepo({ [`${F}/dispatch-notifications/supabase-repository.ts`]: HEADER + DENO_KEY_READ + NPM_CLIENT });
    assert.deepEqual(findViolations(root), []);
  });

  it("rejects the key or the client (npm:, jsr: or bare) in any other function file", () => {
    const root = makeRepo({
      [`${F}/dispatch-notifications/index.ts`]: HEADER + DENO_KEY_READ,
      [`${F}/_shared/db.ts`]: HEADER + NPM_CLIENT,
      [`${F}/other/index.ts`]: HEADER + 'export const m = import("jsr:@supabase/supabase-js@2");\n',
      [`${F}/other/repository.ts`]: HEADER + 'import "@supabase/supabase-js";\n',
    });
    const violations = findViolations(root);
    assert.equal(violations.length, 4);
    assert.ok(violations.every((v) => v.rule === "SERVICE-KEY"));
  });

  it("a same-named file elsewhere is not the allowed one", () => {
    const root = makeRepo({ [`${F}/other/supabase-repository.ts`]: HEADER + DENO_KEY_READ });
    assert.equal(findViolations(root).filter((v) => v.rule === "SERVICE-KEY").length, 1);
  });

  it("rejects a function file (tests and type shims included) without a header", () => {
    const root = makeRepo({
      [`${F}/_shared/classify.ts`]: "export const x = 1;\n",
      [`${F}/_shared/classify.test.ts`]: "/** no labels */\nexport {};\n",
      [`${F}/_shared/ok.ts`]: HEADER + "export {};\n",
    });
    const violations = findViolations(root);
    assert.equal(violations.filter((v) => v.rule === "HEADER").length, 3); // missing; lacks Module; lacks Serves
    assert.ok(violations.every((v) => !v.file.endsWith("ok.ts")));
  });
});

describe("staff user-session client (slice 04, rule USER-CLIENT)", () => {
  const USER_CLIENT = `${M}/staff-access/supabase-user-client.ts`;
  const SSR_IMPORT = 'import { createServerClient } from "@supabase/ssr";\nexport const c = createServerClient;\n';

  it("allows the staff user-client file to import @supabase/ssr", () => {
    const root = makeRepo({ [USER_CLIENT]: HEADER + SSR_IMPORT });
    assert.deepEqual(findViolations(root), []);
  });

  it("rejects @supabase/ssr anywhere else, including elsewhere in staff-access and in the proxy", () => {
    const root = makeRepo({
      [`${M}/staff-access/staff-context.ts`]: HEADER + SSR_IMPORT,
      "apps/web/src/proxy.ts": HEADER + 'export const m = import("@supabase/ssr");\n',
    });
    const violations = findViolations(root).filter((v) => v.rule === "USER-CLIENT");
    assert.equal(violations.length, 2);
  });

  it("rejects customer code that imports the staff-access module (relative or alias)", () => {
    const root = makeRepo({
      [`${M}/staff-access/index.ts`]: HEADER + "export const s = 1;\n",
      [`${M}/claims/x.ts`]: HEADER + 'import { s } from "../staff-access";\nexport const y = s;\n',
      "apps/web/src/app/api/customer/order/route.ts": HEADER + 'import { s } from "@/modules/staff-access";\nexport const y = s;\n',
      "apps/web/src/app/b/[branchId]/page.tsx": HEADER + 'import { s } from "@/modules/staff-access";\nexport const y = s;\n',
      "apps/web/src/app/order/page.tsx": HEADER + 'import { s } from "@/modules/staff-access";\nexport const y = s;\n',
    });
    assert.equal(findViolations(root).filter((v) => v.rule === "USER-CLIENT").length, 4);
  });

  it("lets staff pages import the staff-access module", () => {
    const root = makeRepo({
      [`${M}/staff-access/index.ts`]: HEADER + "export const s = 1;\n",
      "apps/web/src/app/staff/page.tsx": HEADER + 'import { s } from "@/modules/staff-access";\nexport const y = s;\n',
    });
    assert.deepEqual(findViolations(root), []);
  });

  it("the service-role key stays confined to the claims repository, even inside the staff user client", () => {
    const root = makeRepo({ [USER_CLIENT]: HEADER + SSR_IMPORT + "export const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n" });
    const rules = findViolations(root).map((v) => v.rule);
    assert.deepEqual(rules, ["SERVICE-KEY"]);
  });
});

describe("staff code writes no table directly (slice 05, rule STAFF-WRITE)", () => {
  it("allows reads and the two order functions from staff code", () => {
    const root = makeRepo({
      [`${M}/staff-access/staff-orders-repository.ts`]:
        HEADER + 'export const r = (c) => [c.from("orders").select("id").eq("branch_id", 1), c.rpc("transition_order", {})];\n',
      [`${M}/staff-access/actions.ts`]: HEADER + 'export const s = (cookies) => cookies.delete("x");\n',
    });
    assert.deepEqual(findViolations(root), []);
  });

  it("rejects insert, update, upsert and delete on a table from staff modules, pages and routes", () => {
    const root = makeRepo({
      [`${M}/staff-access/a.ts`]: HEADER + 'export const a = (c) => c.from("orders").update({ status: "ready" });\n',
      [`${M}/staff-access/b.ts`]: HEADER + "export const b = (c) => c\n  .from('orders')\n  .insert({});\n",
      "apps/web/src/app/staff/x/page.tsx": HEADER + 'export const x = (c) => c.from("orders").upsert({});\n',
      "apps/web/src/app/api/staff/y/route.ts": HEADER + "export const y = (c) => c.from(`outbox_events`).delete();\n",
    });
    const violations = findViolations(root).filter((v) => v.rule === "STAFF-WRITE");
    assert.equal(violations.length, 4);
  });

  it("slice 07b: only the management repository writes branches and memberships, and nothing else", () => {
    const write = (table, verb) => HEADER + `export const w = (c) => c.from("${table}").${verb}({});\n`;
    const repository = `${M}/staff-access/manage/manage-repository.ts`;
    const both = HEADER + 'export const a = (c) => c.from("branches").insert({});\nexport const b = (c) => c.from("memberships").delete();\n';
    assert.deepEqual(findViolations(makeRepo({ [repository]: both })), []);
    // An allowed write first must not hide a forbidden one after it.
    const mixed = findViolations(makeRepo({ [repository]: both + 'export const o = (c) => c.from("orders").update({});\n' }));
    assert.deepEqual(mixed.map((v) => v.rule), ["STAFF-WRITE"]);
    assert.match(mixed[0].message, /orders/);
    for (const [file, table] of [["manage/actions.ts", "branches"], ["staff-repository.ts", "memberships"], ["manage/manage-repository.test.ts", "restaurants"]]) {
      const violations = findViolations(makeRepo({ [`${M}/staff-access/${file}`]: write(table, "update") }));
      assert.equal(violations.filter((v) => v.rule === "STAFF-WRITE").length, 1, file);
    }
  });

  it("ignores a write mentioned only in a comment, and code outside staff paths", () => {
    const root = makeRepo({
      [`${M}/staff-access/c.ts`]: HEADER + '// never c.from("orders").update(...)\nexport const c = 1;\n',
      [`${M}/orders/index.ts`]: HEADER + 'export const o = (c) => c.from("orders").update({});\n',
    });
    assert.deepEqual(findViolations(root).filter((v) => v.rule === "STAFF-WRITE"), []);
  });
});
