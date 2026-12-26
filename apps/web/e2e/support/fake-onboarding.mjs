/**
 * Onboarding half of the staff fake: the slice 07a functions, direct writes to branches and memberships with the RLS rules
 * and constraints the app relies on, and password changes.
 *
 * Module:   e2e support (apps/web/e2e)
 * Serves:   FR-01, FR-02, FR-03, AT-11 · slice 07b Acceptance
 * Protects: TEST ONLY. The real functions, policies and triggers are proved by supabase/tests (fr01_owner_invites,
 *           fr03_staff_functions, fr03_last_owner, fr03_roles_and_no_membership); this models only what the pages need, with
 *           the same SQLSTATEs.
 */
import { randomUUID } from "node:crypto";

const REFUSED = { status: 403, body: { code: "42501", message: "not permitted" } };
const failure = (status, code) => ({ status, body: { code, message: code } });

export function createOnboardingFake(DATA) {
  const complete = () => {
    for (const branch of DATA.branches) Object.assign(branch, { display_name: branch.display_name ?? null, locale: branch.locale ?? "en" });
    for (const membership of DATA.memberships) membership.id ??= randomUUID();
  };
  complete();
  const seed = structuredClone({ restaurants: DATA.restaurants, branches: DATA.branches, memberships: DATA.memberships });
  let openInvites = new Set(DATA.invitedEmails);
  let passwords = new Map();

  const userById = (id) => DATA.users.find((u) => u.id === id);
  const holds = (user, restaurantId, roles, branchId = null) =>
    DATA.memberships.some((m) => m.user_id === user?.id && m.restaurant_id === restaurantId && roles.includes(m.role) && (m.branch_id === null || (branchId !== null && m.branch_id === branchId)));
  const hasOwner = (restaurantId, rows) => rows.some((m) => m.restaurant_id === restaurantId && m.role === "owner");
  const samePlace = (a, b) => a.restaurant_id === b.restaurant_id && a.user_id === b.user_id && a.branch_id === b.branch_id;

  const functions = {
    can_create_restaurant: (_args, user) => ({ status: 200, body: openInvites.has(user?.email) }),

    create_restaurant({ p_name }, user) {
      if (!openInvites.has(user?.email)) return REFUSED;
      if (String(p_name ?? "").trim() === "") return failure(400, "23514");
      openInvites.delete(user.email);
      const id = randomUUID();
      DATA.restaurants.push({ id, name: p_name });
      DATA.memberships.push({ id: randomUUID(), user_id: user.id, restaurant_id: id, branch_id: null, role: "owner" });
      return { status: 200, body: id };
    },

    add_staff_member({ p_restaurant_id, p_email, p_role, p_branch_id }, user) {
      if (!holds(user, p_restaurant_id, ["owner"])) return REFUSED;
      if (p_branch_id !== null && !DATA.branches.some((b) => b.id === p_branch_id && b.restaurant_id === p_restaurant_id)) return REFUSED;
      const account = DATA.users.find((u) => u.email === String(p_email).trim().toLowerCase());
      if (!account) return { status: 200, body: "no_account" };
      const row = { id: randomUUID(), user_id: account.id, restaurant_id: p_restaurant_id, branch_id: p_branch_id, role: p_role };
      if (DATA.memberships.some((m) => samePlace(m, row))) return { status: 200, body: "already_member" };
      DATA.memberships.push(row);
      return { status: 200, body: "added" };
    },

    list_staff({ p_restaurant_id }, user) {
      const seesAll = holds(user, p_restaurant_id, ["owner", "manager"]);
      const managed = DATA.memberships.filter((m) => m.user_id === user?.id && m.restaurant_id === p_restaurant_id && m.role === "manager").map((m) => m.branch_id);
      if (!seesAll && managed.length === 0) return REFUSED;
      const visible = DATA.memberships.filter((m) => m.restaurant_id === p_restaurant_id && (seesAll || managed.includes(m.branch_id)));
      return {
        status: 200,
        body: visible.map((m) => ({ membership_id: m.id, email: userById(m.user_id).email, display_name: userById(m.user_id).displayName, role: m.role, branch_id: m.branch_id })),
      };
    },
  };

  /** POST, PATCH and DELETE on a table. A row RLS hides is simply not changed, as in PostgREST. */
  function writeTable(method, table, body, params, user) {
    const matches = (row) => [...params].every(([key, value]) => !value.startsWith("eq.") || String(row[key]) === value.slice(3));
    if (table === "branches" && method === "POST") {
      if (!holds(user, body.restaurant_id, ["owner", "manager"])) return REFUSED;
      const row = { id: randomUUID(), ...body };
      DATA.branches.push(row);
      return { status: 201, body: [{ id: row.id }] };
    }
    if (table === "branches" && method === "PATCH") {
      const rows = DATA.branches.filter((b) => matches(b) && holds(user, b.restaurant_id, ["owner", "manager"], b.id));
      for (const row of rows) Object.assign(row, body);
      return { status: 200, body: rows.map(({ id }) => ({ id })) };
    }
    if (table === "memberships" && (method === "PATCH" || method === "DELETE")) {
      const rows = DATA.memberships.filter((m) => matches(m) && holds(user, m.restaurant_id, ["owner"]));
      const others = DATA.memberships.filter((m) => !rows.includes(m));
      const changed = method === "PATCH" ? rows.map((m) => ({ ...m, ...body })) : [];
      if (changed.some((m) => others.some((o) => samePlace(o, m)))) return failure(409, "23505");
      if (rows.some((m) => m.role === "owner" && !hasOwner(m.restaurant_id, [...others, ...changed]))) return failure(422, "PT422");
      DATA.memberships = [...others, ...changed];
      return { status: 200, body: rows.map(({ id }) => ({ id })) };
    }
    return failure(404, "PGRST205");
  }

  return {
    functions,
    writeTable,
    passwordOf: (user) => passwords.get(user.id) ?? DATA.password,
    /** Supabase Auth's PUT /user with the project's rules (minimum 10, not the same). */
    changePassword(user, password) {
      const refuse = (code) => ({ status: 422, body: { code, error_code: code, msg: code } });
      if (String(password).length < 10) return refuse("weak_password");
      if (password === (passwords.get(user.id) ?? DATA.password)) return refuse("same_password");
      passwords.set(user.id, password);
      return null;
    },
    /** Names for the customer fake, so a branch made in a test has a working number page. */
    branchIdentity(id) {
      const branch = DATA.branches.find((b) => b.id === id && b.is_active);
      const restaurant = branch && DATA.restaurants.find((r) => r.id === branch.restaurant_id);
      return branch ? [{ restaurant_name: restaurant.name, branch_name: branch.display_name ?? branch.name, time_zone: branch.time_zone, locale: branch.locale }] : [];
    },
    /** Back to the start: invitations open, no test restaurants, default passwords (a retry must not find a used invitation). */
    reset() {
      Object.assign(DATA, structuredClone(seed));
      openInvites = new Set(DATA.invitedEmails);
      passwords = new Map();
    },
  };
}
