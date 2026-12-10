# Manual test: READY notifications (slice 06)

Serves: FR-12, FR-14, AT-05, AT-07, AT-08, AT-11 · ADR-0004 (Supabase-native dispatcher) · slice 06 Acceptance.

Slice 06 ships as two PRs: **06a** (this part) the database, the dispatcher Edge Function and the subscribe routes,
tested locally against a **fake push service**; **06b** the service worker, the customer page and the real-phone run
(section 4, still to write with the owner's observations).
Everything here is local and synthetic. Do not use a hosted project, a real push subscription or any real key.

## 1. What runs where

```
staff marks READY ──► transition_order() writes order.ready to outbox_events (same transaction)
                         │ trigger (pg_net, fire-and-forget)        pg_cron every 10 s ("sweep")
                         ▼                                           ▼
                 Edge Function dispatch-notifications  (checks x-dispatch-secret, then loops:)
                   claim_notification_batch() → web-push (VAPID + aes128gcm) → complete_/fail_notification_delivery()
                         │
                         ▼
                 push service (real: FCM, Mozilla, Apple, Windows · here: scripts/fake-push-service.mjs)
```

The trigger and the sweep do nothing until the database has two Vault secrets, `dispatcher_url` and
`dispatcher_secret`. Without them READY still commits; nothing is sent (AT-07, `at07_dispatch_never_blocks_ready.sql`).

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
3. Serve the function. `--no-verify-jwt` is needed because the database calls it with the shared secret header, not a
   user JWT. The function checks the secret first and answers the same `401` to anything else.
   ```sh
   pnpm exec supabase functions serve --no-verify-jwt --env-file supabase/functions/.env
   curl -i -X POST http://127.0.0.1:54321/functions/v1/dispatch-notifications   # 401 {"error":"UNAUTHORIZED"}
   ```
4. Point the **local** database at it (test data only; never do this by hand on a hosted project, that is the
   database step's job). Replace `<DISPATCH_SECRET>` with the value from `supabase/functions/.env`, and do not paste
   it anywhere else:
   ```sh
   docker exec -i supabase_db_bager psql -U postgres -c "select vault.create_secret('http://supabase_edge_runtime_bager:8081/dispatch-notifications', 'dispatcher_url')"
   docker exec -i supabase_db_bager psql -U postgres -c "select vault.create_secret('<DISPATCH_SECRET>', 'dispatcher_secret')"
   ```
   Within 10 seconds the sweep calls the function: `select status_code from net._http_response order by id desc limit 1`
   shows `200`, and the function's log shows one line of counts per batch, for example
   `{"event":"dispatch_batch","sweep":true,"claimed":0,...}`. It never logs an endpoint, a key, the payload or a ticket number.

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
3. A second runtime in the Edge container that trusts the test CA (the normal one on 8081 keeps the system store, so
   the product has no test hook). Then set `dispatcher_url` to it:
   ```sh
   docker cp ca.pem supabase_edge_runtime_bager:/tmp/test-ca.pem
   docker exec supabase_edge_runtime_bager sh -c 'cat /etc/ssl/certs/ca-certificates.crt /tmp/test-ca.pem > /tmp/bundle.pem'
   docker exec -d supabase_edge_runtime_bager sh -c 'DENO_TLS_CA_STORE=system SSL_CERT_FILE=/tmp/bundle.pem edge-runtime start --main-service=/root --port=8082 --policy=per_worker > /tmp/er2.log 2>&1'
   docker exec -i supabase_db_bager psql -U postgres -c "update vault.secrets set secret = 'http://supabase_edge_runtime_bager:8082/dispatch-notifications' where name = 'dispatcher_url'"
   ```
   (`supabase functions serve` recreates the container on restart; repeat this step after it.)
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

| Case | Fake push service saw | Database afterwards |
|---|---|---|
| Normal (`901`) | **exactly one** push, **0.73 s** after the READY commit (polled every ~0.1 s); `aes128gcm`, `TTL: 600`, `Urgency: high`, `Topic` set, 238-byte body decrypted to `{tag,title,body,url,orderRef}`, title "Your order is ready"; VAPID ES256 signature valid, audience matched | delivery `accepted`, 1 attempt, HTTP 201; event `done` |
| Forced 503 (`902`) | 503 at +0 s, 503 at +3.3 s, 201 at +13.4 s: retried, accepted **once** | delivery `accepted`, 3 attempts; event `done` |
| Forced 410 (`903`) | one push, answered 410 | delivery `dead`, `http_410`; subscription disabled, reason `gone`, audited; event `done` |

Function log lines held counts only. The private VAPID key, the dispatch secret, the service-role key and any
endpoint appeared in none of the function, serve or database logs (checked by searching for each value).

## 4. Real phones (slice 06b)

To be written in 06b with the owner's observations (Android Chrome, iPhone Home Screen app, denied permission, two
phones, provider down, device removed, Arabic). Real phones need HTTPS for the customer page (a free `cloudflared`
quick tunnel, as in the spike guide) and real push-service hosts, so steps 1 to 3 of section 3 are not used there.
