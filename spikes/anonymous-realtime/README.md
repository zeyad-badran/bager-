# Spike: anonymous customer live updates (THROWAWAY)

<!-- Module: spikes/anonymous-realtime · Serves: FR-09, FR-13, AT-03, AT-04, AT-08 (evidence only) · never imported by product code -->

Compares three ways for an account-less customer page to get live order updates, against a **local** Supabase stack with
synthetic data. Report: [`docs/spikes/anonymous-realtime.md`](../../docs/spikes/anonymous-realtime.md).

| Option | What it is | Code |
|---|---|---|
| A | The phone polls `GET /api/order` with its session token (ETag / 304) | `server.ts`, `clients.ts` |
| B | The phone holds `GET /api/order/stream` (Server-Sent Events); the server listens to Realtime with the service role | `server.ts`, `order-hub.ts`, `clients.ts` |
| C | The phone joins a **private** Realtime Broadcast topic `order:<id>` with a server-minted JWT; a policy on `realtime.messages` checks the session | `realtime-client.ts`, `sql/setup.sql` |

All three use the same session token (`jwt.ts`: HS256, role `anon`, claims `sid`, `oid`, `exp`) and the same change trigger
(`spike_realtime.bump()` in `sql/setup.sql`: one transaction updates the order and calls `realtime.send`).

**Nothing here touches `supabase/migrations/` or the repo's `supabase/config.toml`.** `sql/setup.sql` is applied by hand to a
throwaway local stack started from a **copy** of the `supabase/` folder.

## Run it (Git Bash on Windows, or any bash; from the repo root)

Needs Docker running and `pnpm install` done. No account, no hosted project.

```bash
# Git Bash only: stop it from rewriting the container paths in `docker exec`.
export MSYS_NO_PATHCONV=1

# 1. A scratch copy of the local stack config, outside the repo (the repo's config stays untouched).
SCRATCH="$HOME/bager-realtime-scratch"
mkdir -p "$SCRATCH" && cp -r supabase "$SCRATCH/"

# 2. Only if ports 54321-54327 are used by another local Supabase project: move them to 553xx and rename the project.
sed -i -E 's/\b543([0-9]{2})\b/553\1/g; s/^project_id = "bager"/project_id = "bager-scratch"/' "$SCRATCH/supabase/config.toml"
DB=supabase_db_bager-scratch        # without step 2 it is supabase_db_bager

# 3. Start the local stack (slow the first time: it pulls images).
SKIP=studio,storage-api,imgproxy,edge-runtime,logflare,vector,mailpit,supavisor
pnpm exec supabase start --workdir "$SCRATCH" -x "$SKIP"

# 4. Spike-only SQL (LOCAL; not a migration).
docker exec -i "$DB" psql -U postgres -v ON_ERROR_STOP=1 < spikes/anonymous-realtime/sql/setup.sql

# 5. Expose the spike schema to the local REST API, then restart (PostgREST refuses a schema that does not exist yet,
#    so this has to come after step 4). Data survives the restart.
sed -i 's/^schemas = \["public"\]/schemas = ["public", "spike_realtime"]/' "$SCRATCH/supabase/config.toml"
pnpm exec supabase stop --workdir "$SCRATCH" && pnpm exec supabase start --workdir "$SCRATCH" -x "$SKIP"

# 6. Local connection values into the git-ignored env file (local demo values only).
pnpm exec supabase status --workdir "$SCRATCH" -o env \
  | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY|JWT_SECRET)=' > spikes/anonymous-realtime/.env.local

# 7. Tests: unit tests + security checks per option (about 50 s; one test is a documented `todo` finding).
pnpm exec tsx --test --test-concurrency=1 "spikes/anonymous-realtime/**/*.test.ts"
pnpm exec tsc -p spikes/anonymous-realtime

# 8. Measurements: 20 customers, one minute per option, JSON per option (about 4 minutes).
pnpm exec tsx spikes/anonymous-realtime/measure.ts all
pnpm exec tsx spikes/anonymous-realtime/measure.ts A --poll-ms 5000

# 9. Clean up.
docker exec -i "$DB" psql -U postgres < spikes/anonymous-realtime/sql/teardown.sql
pnpm exec supabase stop --workdir "$SCRATCH" --no-backup
rm spikes/anonymous-realtime/.env.local
```

Without `.env.local` the security tests are **skipped** (the unit tests still run): `env.ts` also refuses any `API_URL` that
is not `http://127.0.0.1:<port>` or `localhost`, so the harness cannot reach a hosted project.

## Files

| File | Purpose |
|---|---|
| `sql/setup.sql`, `sql/teardown.sql` | Local-only schema `spike_realtime` (orders, sessions, `bump`, `order_for_session`, `can_receive`) and the policy on `realtime.messages` |
| `jwt.ts` | HS256 sign/verify with `node:crypto`; customer token |
| `db.ts` | PostgREST calls with the service role (server side only) |
| `server.ts` | Options A and B: the two customer routes |
| `order-hub.ts` | Option B's server-side Realtime listener |
| `realtime-client.ts` | Hand-written Phoenix/Realtime client (Node's built-in WebSocket; no new dependency) |
| `clients.ts`, `sse-parse.ts` | Simulated phones for A and B |
| `measure.ts`, `stats.ts` | The one-minute measurement and percentiles |
| `unit.test.ts`, `security.test.ts` | Tests (`node:test`) |
