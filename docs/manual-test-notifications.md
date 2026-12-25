# Manual test: READY notifications (slice 06)

Serves: FR-12, FR-14, AT-05, AT-07, AT-08, AT-11 · ADR-0004 (Supabase-native dispatcher) · slice 06 Acceptance.

Slice 06 ships as two PRs: **06a** (sections 1 to 3) the database, the dispatcher Edge Function and the subscribe routes,
tested locally against a **fake push service**; **06b** (section 4) the service worker, the customer page and the
real-phone run, whose tables the owner fills in.
Orders and keys are local and synthetic. Do not use a hosted project or any real key. Only section 4 uses real phones, and
so real push subscriptions, stored in the local database only.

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
   If `supabase/functions/.env` was made before 2026-12-26 it still holds a contact address that Apple refuses (403), and the
   script does not change a `VAPID_SUBJECT` that is already there. Open the file and set
   `VAPID_SUBJECT=mailto:web-push-spike@example.com`, then restart the function (step 3). The keys stay the same.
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

For the product owner, on real phones, with the local stack on the laptop. About 45 minutes for all seven scenarios.
Everything is free and needs no account. **Write only what you saw yourself**; leave a cell empty if you did not test it.
The tables hold the owner's reports of 2026-12-25/26. An empty cell was not reported, so treat it as not tested.

Phones allow notifications only on a secure (`https://`) page, so the customer page goes through a free Cloudflare
"quick tunnel". The push itself goes to the real Google and Apple push services. No fake push service is used: skip section 3.

### 4.1 Start (laptop)

1. **Tunnel program**, once: `winget install --id Cloudflare.cloudflared`, then open a new terminal and check
   `cloudflared --version`. Do not sign up or log in anywhere.
2. **Stack and test keys**: section 2, steps 1 and 2.
3. **`apps/web/.env.local`** must hold the local values from `pnpm exec supabase status` (never hosted ones):
   `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CLAIM_SERVER_KEY` (random, at least 32 bytes),
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `VAPID_PUBLIC_KEY`, which step 2 wrote.
4. **Terminal 1, the function**: section 2, step 3 (`functions serve`). Leave it running.
5. **The database secrets**: section 2, step 4. Repeat this after every `supabase db reset`, which clears them.
6. **Terminal 2, the app**:
   ```sh
   pnpm build
   pnpm --filter web exec next start --port 3000
   ```
7. **Terminal 3, the tunnel**:
   ```sh
   cloudflared tunnel --url http://127.0.0.1:3000
   ```
   It prints a link like `https://some-random-words.trycloudflare.com`. The customer page is that link followed by
   `/b/20000000-0000-4000-8000-000000000001`. Send it to the phones.
8. **Staff board** on the laptop: `http://localhost:3000/staff`, sign in as `alpha.cashier@example.test`, password
   `local-dev-only`. Add orders and mark them there.

Good to know:
- **The link changes every time** the tunnel starts. On the iPhone, delete the old icon and add it again.
- While the tunnel runs, anyone with the link can open the local app, including the staff sign-in page, whose test password
  is in this repo. It holds only synthetic data. Stop the tunnel when you finish.
- Use a **new order number** for each scenario. After about 10 claims in 10 minutes a phone is asked to wait: that is the
  claim limit working.
- Before you start, turn off Silent mode, Focus and Do Not Disturb on the phones, and write down what they were.
- To stop everything: Ctrl+C in each terminal, the tunnel first. Then `pnpm exec supabase stop`. Ctrl+C in Terminal 1 alone does
  **not** stop the sending (owner, 2026-12): the function's container keeps running. See scenario 5.

If a notification does not arrive, this shows what happened to the last ones (no address or key is printed):
```sh
docker exec supabase_db_bager psql -U postgres -c "select o.ticket_number, d.status, d.attempts, d.last_http_status, d.last_error_code, round(extract(epoch from d.accepted_at - e.created_at)::numeric, 1) as seconds_to_accepted from public.notification_deliveries d join public.orders o on o.id = d.order_id join public.outbox_events e on e.id = d.outbox_event_id order by d.created_at desc limit 10"
```
`accepted` means that the push service took the message. It does not prove that the phone showed it: only your eyes do.
No row at all means that the phone was not subscribed, or that the function or the database secrets are missing.
If only Apple refuses (`last_http_status` 403), `VAPID_SUBJECT` in `supabase/functions/.env` is an old one: see section 2, step 2.

### 4.2 Phones used

| Phone | Model | System version | Browser and version | Silent / Focus / Do Not Disturb during the test | Date |
|---|---|---|---|---|---|
| iPhone | iPhone 16 Pro Max | | Home Screen app | | 2026-12-25/26 |
| Android 1 | Galaxy A32 | | Chrome | | 2026-12-25/26 |
| Android 2 | Galaxy A13 | | Chrome | Chrome notifications set to **Silent**; battery 15-16% | 2026-12-25/26 |

### 4.3 Scenarios

**1. Android Chrome: allow, then READY** (FR-12, AT-05)
1. Add an order on the board. Open the customer link in Chrome and claim it. The page must **not** ask for anything yet.
2. Tap **Notify me when it's ready**, then **Allow** (Android may ask a second time for Chrome itself). The page says
   that notifications are on.
3. Go to the phone's Home Screen, so the page is in the background. On the board: Start preparing, then Mark ready. Count the
   seconds from your Mark ready tap until the notification shows.
4. Tap the notification: the order page opens, green.
5. Repeat with a new order and the phone **locked**.

| Case | Notification shown? | Seconds after Mark ready | How many | Text correct? | Tap opens the order page? | Notes |
|---|---|---|---|---|---|---|
| Galaxy A32, page in the background | yes | under 1 | | | yes | |
| Galaxy A32, phone locked | yes | | | | | seen in the two-phone run (scenario 4) |
| Galaxy A13, page in the background | **no** | | | | | The push service accepted it (201). Battery 15-16%, Chrome notifications set to Silent. **Cause not proven.** |
| Galaxy A13, phone locked | | | | | | |

**2. iPhone: Home Screen app first** (FR-12, ADR-0007 §4 and §6)
1. Open the customer link in **Safari** and claim a new order. The page shows the install card, not the notify button.
2. Follow the card: Share → Add to Home Screen (if you see **Open as Web App**, leave it on) → Add. Open the new icon.
3. **Look carefully here:** the app should open on the restaurant's page with the order number field, without Safari's
   address bar. Type the number again.
4. Tap **Notify me when it's ready**, then **Allow**.
5. Go to the Home Screen, mark the order READY on the board, and count the seconds. Repeat with a new order and the phone locked.
6. Repeat steps 1 and 2 once, adding the icon from the **first page** (before typing a number) instead of the order page.

| Case | Install card shown in Safari? | App opens on the number page, no address bar? | Notification shown? | Seconds after Mark ready | Tap opens the order page? | Notes |
|---|---|---|---|---|---|---|
| Icon added from the order page, phone unlocked | | opened on the number page | yes | under 1 | | |
| Icon added from the order page, phone locked | | opened on the number page | yes | under 1 | | |
| Icon added from the first page | | | | | | not tested |

**3. Say no** (AT-08): on one phone, claim a new order, tap the notify button and choose **Don't allow / Block**. Leave the page
open and mark the order READY. To undo it afterwards: Android, the icon left of the address → Permissions → Reset;
iPhone, delete the icon and add it again.

| Phone | Page says "You blocked notifications…"? | Page turned READY by itself? | Seconds | Any notification? (expected: none) | Notes |
|---|---|---|---|---|---|
| Galaxy A32 | yes, while waiting | yes | | none | |

**4. Two phones on one order** (FR-09, AT-04): claim the same new order on both phones, turn notifications on for both, mark
READY.

| Phone | Notification shown? | How many (expected: one each) | Seconds | Notes |
|---|---|---|---|---|
| Galaxy A32 | yes | | | phone locked |
| Second phone (the report does not name it) | yes | | | |

With only one of the two phones subscribed, only that one received the notification.

**5. Sending is down** (AT-07): claim a new order and turn notifications on. Stop the sending from another terminal (Ctrl+C in
Terminal 1 is not enough):
```sh
docker stop supabase_edge_runtime_bager
```
Mark READY with the order page open. Then put the page in the background and start the function again **within 5 minutes** (a
notification older than 10 minutes is not sent): in Terminal 1, press Ctrl+C if the command is still running, then run section 2,
step 3 again.

| Phone | Page turned READY while the function was stopped? | Notification after the restart? | Seconds after the restart | How many (expected: one) | Notes |
|---|---|---|---|---|---|
| (not named in the report) | yes | yes | not measured | one | |

**6. Remove a phone** (FR-09): claim a new order on both phones, notifications on for both. On the first phone, remove the
**other phone** in the list. Mark READY.

| Phone | Notification shown? | Page | Notes |
|---|---|---|---|
| First phone (kept; expected: one) | as expected | | |
| Removed phone (expected: none) | as expected | | |

Also: with a new order, turn notifications on, tap **Turn off notifications**, mark READY. Notification shown (expected: none)? As expected.

**7. Arabic** (FR-18): set each phone's language to Arabic, claim a new order, turn notifications on, mark READY.

| Phone | Page right-to-left, button and texts in Arabic? | Notification text in Arabic, readable? | Wording to change (native reader) | Notes |
|---|---|---|---|---|
| Android | | | | |
| iPhone | | | | |

Owner's report, phones not named: it works. No wording changes were given.

### 4.4 Found in this run

| Finding | What was done (branch `fix/slice-06b-phone-test-findings`) | Checked again on a phone? |
|---|---|---|
| Apple refused (403) the contact address in the local test keys | the key script now writes `mailto:web-push-spike@example.com`, which worked; old files: section 2, step 2 | |
| The first phone did not see a second one join while its page stayed open (FR-09) | the list now arrives with each status check, about every 5 seconds | |
| No way back to the number page from the order page or after "Stop following"; in the iPhone app the customer was stuck (FR-13) | a link to the branch's number page in both places | |
| Ctrl+C on `supabase functions serve` did not stop the sending | scenario 5 now uses `docker stop` | |
| Galaxy A13 showed nothing although the push service accepted the message | nothing changed: the cause is not proven. To narrow it down, repeat with a charged phone and Chrome notifications not Silent, one change at a time | |

### 4.5 What automated checks cover, and what they cannot

Checked in desktop Chromium (`apps/web/e2e/customer-notifications.spec.ts`, `service-worker.spec.ts`): every state of the
notification area, no question before the tap, blocked and failed flows with READY by polling, two phones, turning off and
leaving, a phone joining while the page stays open, the way back to the number page, Arabic, the install card with faked iPhone features, the manifest's content, and the real service worker given a
push event by the browser's developer tools. The permission question and the push service were faked there.

**Still open:** every empty cell above; the icon added from the first page (iPhone); why the Galaxy A13 showed nothing; how long a
notification takes after the function restarts; and the fixes in 4.4, which no phone has tested yet.
