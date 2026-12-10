# Manual test: READY notifications (slice 06)

Serves: FR-12, FR-14, AT-05, AT-07, AT-08, AT-11 · ADR-0004 (Supabase-native dispatcher) · slice 06 Acceptance.

Slice 06 ships as two PRs: **06a** (this part) the database, the dispatcher Edge Function and the subscribe routes,
tested locally against a **fake push service**; **06b** the service worker, the customer page and the real-phone run
(section 4, still to write with the owner's observations).
Everything here is local and synthetic. Do not use a hosted project, a real push subscription or any real key.

## 1. What runs where

```
staff marks READY ──► transition_order() writes order.ready to outbox_events (same transaction)
                         │ trigger (pg_net, fire-and-forget)        pg_cron every 10 s ("sweep", calls only when due)
                         ▼                                           ▼
                 Edge Function dispatch-notifications  (checks x-dispatch-secret, then loops:)
                   claim_notification_batch() → web-push (VAPID + aes128gcm) → complete_/fail_notification_delivery()
                         │
                         ▼
                 push service (real: FCM, Mozilla, Apple, Windows · here: scripts/fake-push-service.mjs)
```

The trigger and the sweep do nothing until the database has two Vault secrets, `dispatcher_url` and
`dispatcher_secret`. Without them READY still commits; nothing is sent (AT-07, `at07_dispatch_never_blocks_ready.sql`).
Both call the function **through the API gateway** (`/functions/v1/dispatch-notifications`), with the secret in the
`x-dispatch-secret` header and no user JWT; `supabase/config.toml` sets `verify_jwt = false` for this one function, and the
function checks the secret itself.

The sweep runs every 10 seconds but calls the function only when there is work (migration `20261210100700`): a pending
outbox event, a queued or failed delivery that is due, a `sending` delivery whose lease expired, or, failing all of
those, once per idle interval (default one hour, `PUSH_SETTINGS.idleSweepIntervalSeconds`) so old push data is still
purged. The owner can change the live interval without a migration:
`update private.notification_sweep_state set idle_call_interval = interval '30 minutes'`. Proven by
`at07_sweep_only_when_due.sql`.

## 2. Run the function locally

1. Start the stack and build the schema from scratch:
   ```sh
   pnpm exec supabase start
   pnpm exec supabase db reset
   ```
2. Make a throwaway local key pair. It writes `supabase/functions/.env` (git-ignored: VAPID pair, subject and a random
   `DISPATCH_SECRET`) and `VAPID_PUBLIC_KEY` in `apps/web/.env.local`, and prints only the public key. It refuses if
   either file, or the environment, points `SUPABASE_URL` at a non-local host, and keeps an existing pair unless you pass
   `--force`.
   ```sh
   node scripts/generate-local-vapid.mjs
   ```
3. Serve the function. No extra flag: `supabase/config.toml` already turns the gateway's JWT check off for this function
   (`[functions.dispatch-notifications] verify_jwt = false`), because the database calls it with the shared secret header,
   not a user JWT. The function checks the secret first and answers the same `401` to anything else; that body is the
   function's own (`{"error":"UNAUTHORIZED"}`), not the gateway's "Missing authorization header".
   ```sh
   pnpm exec supabase functions serve --env-file supabase/functions/.env
   curl -i -X POST http://127.0.0.1:54321/functions/v1/dispatch-notifications   # 401 {"error":"UNAUTHORIZED"}
   ```
4. Point the **local** database at it (test data only; never do this by hand on a hosted project, that is the
   database step's job). Replace `<DISPATCH_SECRET>` with the value from `supabase/functions/.env`, and do not paste
   it anywhere else:
   ```sh
   docker exec -i supabase_db_bager psql -U postgres -c "select vault.create_secret('http://supabase_kong_bager:8000/functions/v1/dispatch-notifications', 'dispatcher_url')"
   docker exec -i supabase_db_bager psql -U postgres -c "select vault.create_secret('<DISPATCH_SECRET>', 'dispatcher_secret')"
   ```
   That URL goes through the gateway, the same path a hosted project uses
   (`https://<project>.supabase.co/functions/v1/dispatch-notifications`). Within 10 seconds the sweep makes its first
   (idle-interval) call: `select status_code from net._http_response order by id desc limit 1` shows `200`, and the
   function's log shows one line of counts, for example `{"event":"dispatch_purge",...}` and
   `{"event":"dispatch_batch","sweep":true,"claimed":0,...}`. After that, an idle system makes **no** further calls until
   there is work or the idle interval has passed. It never logs an endpoint, a key, the payload or a ticket number.

## 3. End-to-end against the fake push service (06a acceptance)

The server accepts only `https://` endpoints on the four push-service hosts (FR-12 allowlist), so the fake must answer
as `fcm.googleapis.com` over TLS inside the Docker network, with a throwaway CA that only the test runtime trusts.

1. A throwaway CA and a certificate for the push hosts (in a scratch folder outside the repo):
   ```sh
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 -subj "/CN=bager test CA" -keyout ca.key -out ca.pem
   openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=fcm.googleapis.com" -keyout leaf.key -out leaf.csr
   printf 'subjectAltName=DNS:fcm.googleapis.com,DNS:wns2-par02p.notify.windows.com\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\n' > ext.cnf
   openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile ext.cnf -out leaf.pem
   cat leaf.pem ca.pem > chain.pem
   ```
2. Run the fake on the stack's network under the push host's name (copy `scripts/fake-push-service.mjs` into the same
   scratch folder first):
   ```sh
   docker run -d --name bager-fake-push --network supabase_network_bager --network-alias fcm.googleapis.com \
     -v "$PWD:/s" node:20-alpine node /s/fake-push-service.mjs 442 /s/leaf.key /s/chain.pem
   ```
3. Make the Edge runtime trust the test CA **without changing the request path** (database → gateway → runtime). The
   runtime picks its root store at start, so replace the Edge container with an identical copy whose only difference is
   the trust store: same image (committed from the running one, so the CLI's main service is kept), same name and network
   alias (the gateway routes to it by name), same env (function secrets and the CLI's functions config, which carries
   `verify_jwt = false`) and mounts. Keep `dispatcher_url` on the gateway URL from section 2. Test-only; the product has no
   hook for this.
   ```sh
   E=supabase_edge_runtime_bager
   docker commit $E bager-edge-test-ca
   docker inspect $E --format '{{range .Config.Env}}{{println .}}{{end}}' | grep -v '^PATH=' > edge.env   # local values only; delete afterwards
   printf 'DENO_TLS_CA_STORE=system\nSSL_CERT_FILE=/tmp/bundle.pem\n' >> edge.env
   docker run --rm --entrypoint cat bager-edge-test-ca /etc/ssl/certs/ca-certificates.crt > bundle.pem && cat ca.pem >> bundle.pem
   docker inspect $E --format '{{json .HostConfig.Binds}} {{.Config.WorkingDir}}'      # note the two mounts and the workdir
   # stop `supabase functions serve` (Ctrl+C); remove the container if it is still there: docker rm -f $E
   docker run -d --name $E --network supabase_network_bager --network-alias edge_runtime --env-file edge.env \
     -v <the two mounts from inspect> -v "$PWD/bundle.pem:/tmp/bundle.pem:ro" -w <workdir> \
     --entrypoint sh bager-edge-test-ca -c 'exec edge-runtime start --main-service=/root --port=8081 --policy=per_worker'
   rm edge.env
   ```
4. Add an order, claim it, and save a subscription with the fake's keys (`docker exec bager-fake-push wget -qO-
   http://127.0.0.1:442/_sub`), as the routes would. Use endpoint paths `fcm/send/a` (normal), `flaky503/2/b`
   (503 twice, then accepted) and `status/410/c` (gone). Then mark each order PREPARING and READY as a kitchen user.
   The SQL for one order (cashier creates, `claim_order()` and `save_push_subscription()` as the server would):
   ```sql
   begin;
   select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
   set local role authenticated;
   select public.create_manual_order('20000000-0000-4000-8000-000000000001', '901');
   commit;
   select outcome from public.claim_order('20000000-0000-4000-8000-000000000001', '901', sha256('e2e-901'), sha256('dev'),
     sha256('ip'), 10, 10, 300, interval '10 minutes', interval '6 hours', 5, null);
   select public.save_push_subscription(sha256('e2e-901'), 'https://fcm.googleapis.com/fcm/send/a', '<p256dh>', '<auth>', 'en',
     array['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com','*.notify.windows.com']);
   -- then, as 00000000-0000-4000-8000-000000000004 (kitchen): transition_order(<id>, 1, 'preparing'), transition_order(<id>, 2, 'ready')
   ```
5. Read what the fake saw: `docker exec bager-fake-push wget -qO- http://127.0.0.1:442/_log`, and the outcome in
   `notification_deliveries`, `push_subscriptions` and `outbox_events`.

### Observed by Claude Code on 2026-12-10 (scratch stack, edge-runtime 1.79.1 / Deno 2.1.4, `npm:web-push@3.6.7`)

**Run 2, through the gateway** (`dispatcher_url` = `http://supabase_kong_<project>:8000/functions/v1/dispatch-notifications`,
`verify_jwt = false` from `config.toml`, no `--no-verify-jwt` flag, sweep only when due):

| Case | Fake push service saw | Database afterwards |
|---|---|---|
| Normal (`901`) | **exactly one** push, **0.71 s** after the READY commit (polled every ~0.1 s); `aes128gcm`, `TTL: 600`, `Urgency: high`, `Topic` set, 238-byte body decrypted to `{tag,title,body,url,orderRef}`, title "Your order is ready"; VAPID ES256 signature valid, audience matched | delivery `accepted`, 1 attempt, HTTP 201; event `done`; exactly one gateway call (the READY trigger, HTTP 200) |
| Forced 503 (`902`) | 503 at +0 s, 503 at +10.7 s, 201 at +20.6 s: retried by the sweep, accepted **once** | delivery `accepted`, 3 attempts; event `done` |
| Forced 410 (`903`) | one push, answered 410 | delivery `dead`, `http_410`; subscription disabled, reason `gone`, audited; event `done` |
| Idle sweep | before the secrets were set: no call, nothing recorded; right after: one idle-interval call (HTTP 200, purge ran); then **0** calls over 45 s; after the 503/410 cases settled, **0** calls over 40 s | 902 + 903 together made 4 gateway calls: 2 READY triggers, 2 sweeps for due retries |

**Run 1, direct to the runtime** (before the gateway change): normal push 0.73 s after READY; 503 at +0 s, +3.3 s, 201 at
+13.4 s; 410 disabled the subscription. Same checks passed.

Function log lines held counts only. The private VAPID key, the dispatch secret, the service-role key and any
endpoint appeared in none of the function, gateway, serve or database logs (checked by searching for each value).

## 4. Real phones (slice 06b)

To be written in 06b with the owner's observations (Android Chrome, iPhone Home Screen app, denied permission, two
phones, provider down, device removed, Arabic). Real phones need HTTPS for the customer page (a free `cloudflared`
quick tunnel, as in the spike guide) and real push-service hosts, so steps 1 to 3 of section 3 are not used there.
