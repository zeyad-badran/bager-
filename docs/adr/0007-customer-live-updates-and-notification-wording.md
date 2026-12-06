# ADR-0007: Customer live updates, Web Push compatibility and notification wording

- Status: **Accepted** by the product owner on 2026-12-06
- Date: 2026-12-06
- Decided by: product owner, from the evidence of the three Phase 2 spikes (merged in PRs #10, #12, #14)
- Blueprint refs: FR-09, FR-12, FR-13, AT-03, AT-04, AT-08, §7.4, §10 (Realtime line), risk "No false guarantees"
- Evidence: `docs/spikes/anonymous-realtime.md`, `docs/spikes/web-push.md`, `docs/spikes/web-push-matrix.md` (Part F), `docs/spikes/claim-token.md`

## Context
The customer has no account. While the status page is open it must follow the order; when the page is in the background
the phone should get a notification. The spikes measured three ways to update an open page and tested Web Push on one
iPhone and one Android phone. ADR-0006 already fixes how the customer is identified: a signed, revocable session token
and server routes, never direct table reads.

## Decision

### 1. Open status page: polling, about every 5 seconds, as a setting
- The page polls a server route with its session token (`ETag` / `304`), **about every 5 seconds**. The interval is a
  **setting**, returned by the server in each response so it can change without a new release. It is not a constant in the page.
- Polling pauses while the page is hidden and runs at once on `visibilitychange`, `online` and focus.
- Why 5 s and not 2 s: measured on 20 simulated customers, 2 s polling cost about 600 requests a minute and gave a median
  delay of 958 ms (p95 1973 ms); 5 s cost about 240 requests a minute with a median of 3339 ms (p95 4684 ms). A READY that
  shows up a few seconds late on an open page is acceptable because the push notification is the primary alert; the cost and
  load saved are real. Lower the setting if the pilot shows it matters.
- Revocation and expiry take effect on the next request. Polling works on any hosting and recovers after the phone sleeps.

### 2. Upgrade path: Server-Sent Events (SSE)
Same token, same session check, different transport (12 to 25 ms in the spike). It needs a host that allows long-lived
connections, so it waits for ADR-0003. Do not build it now. Trigger: the pilot needs sub-second updates **and** the host supports it.

### 3. Supabase Realtime is not used for customers
It would need customers to connect to the database layer directly, which contradicts ADR-0006 (server-route reads, no RLS
for anonymous users). A joined channel also cannot be revoked until its token expires, and it cannot replay what a sleeping
phone missed. This supersedes the blueprint §10 line that lists Realtime for customer foreground updates. Realtime stays a
**candidate for the staff dashboard** (authenticated users, RLS already models them). That was not tested here and needs its own spec.

### 4. Web Push findings (real phones, 2026-11-24 to 2026-11-25)
| Platform | Result | Consequence |
|---|---|---|
| iPhone (Safari, iOS 26.7.3 per the owner) | Notification with sound arrived through Apple Web Push in under 10 s, **only from the Home Screen app**. A Safari tab cannot receive it. No vibration (the web has no vibrate on iPhone). | The page must guide iPhone users to add it to the Home Screen before asking for permission. Never promise vibration. |
| Android 10 (Samsung Internet, Google FCM) | Works in the browser with no install. Notification sound yes. The notification's vibrate pattern did **not** vibrate; the page's own `navigator.vibrate` did. | Android needs no install step. In-page vibration works only while the page is open. |
Not tested and therefore **not claimable**: phone locked or app closed (not recorded), Chrome on Android, Safari tab on iPhone,
battery saving, permission denied or revoked (AT-08), other phones. "Accepted by the push service" is never "delivered".

### 5. Wording: "notification", never "ring"
Customer-facing text and marketing say **notification** (and "alert" where natural). The product never promises that the phone
will ring, buzz or vibrate; sound and vibration depend on the phone's own settings. A unit test fails if the English strings
contain ring, buzz or vibrate promises. Delivery states keep the blueprint wording: queued, accepted by the push provider,
delivered only if the platform proves it, seen only if the platform proves it.

### 6. iPhone install prompt (design rules)
- Shown only on iPhone or iPad in a **Safari tab** (not already installed), and only **after** the claim has succeeded. It never
  blocks claiming or the status page and it can be dismissed; a dismissal is remembered on that phone.
- One sentence for the benefit ("get a notification when your order is ready, even if you leave this page"), then three
  steps with the Share icon: Share, Add to Home Screen, open the new icon. No browser menu names promised beyond that.
- Notification permission is requested only after the customer taps a button, never on page load, and only after the page
  is running as an installed app on iPhone.
- The Home Screen app has its **own storage**, separate from Safari. So after installing, the customer enters the order
  number once more inside the app (the app opens on the branch entry page). A one-step handoff is not built; see `docs/future-plan.md`.
- Detect by feature, not by iOS version: the user agent reported iOS 18_7 on an iOS 26.7.3 phone.
- If permission is denied (AT-08): the page keeps updating while open and says so in plain words.

## Consequences
- The customer page and its routes are built on polling and a signed session cookie, with no Realtime client in the browser.
- The slice that sends push (notification worker, ADR-0004) must fan out **per push subscription**, because one order can have
  several phones.
- The remaining phone tests are listed in `docs/future-plan.md`.
