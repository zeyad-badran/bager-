/**
 * Service worker of the customer pages: shows the READY notification a push carries, and opens the order page on a tap.
 *
 * Module:   claims (served at /sw.js, scope "/"; plain JavaScript, not bundled)
 * Serves:   FR-12 (READY notification), FR-18 (EN/AR), AT-05 (same tag: a duplicate replaces the first one) · ADR-0007 §4, §5
 *           · slice 06b item 6
 * Protects: every push shows exactly one notification (browsers require it), even when the payload cannot be read: then a
 *           neutral two-language text and nothing else. No vibration pattern and no requireInteraction: neither is
 *           promised to the customer. A tap never leaves this site. No fetch handler and no cache: the page always
 *           comes from the server.
 *
 * Payload (supabase/functions/_shared/message.ts): { tag, title, body, url, orderRef }, in the language the phone subscribed with.
 */
const FALLBACK_TITLE = "Your order is ready · طلبك جاهز";
const FALLBACK_TAG = "order-ready";
const ORDER_PATH = "/order";

/** The payload's text field, or the fallback when it is missing, empty or not text. */
function textOr(value, fallback) {
  return typeof value === "string" && value !== "" ? value : fallback;
}

/** The push payload as an object; {} for no data, text that is not JSON, or another shape. */
function readPayload(data) {
  try {
    return (data ? data.json() : null) || {};
  } catch {
    return {};
  }
}

/** SECURITY: only an address on this site; anything else becomes the order page. */
function safeUrl(value) {
  try {
    const url = new URL(textOr(value, ORDER_PATH), self.location.origin);
    if (url.origin === self.location.origin) return url.href;
  } catch {
    // not an address: use the order page
  }
  return self.location.origin + ORDER_PATH;
}

async function openOrderPage(target) {
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const open = windows.find((client) => new URL(client.url).pathname === new URL(target).pathname);
  if (open) {
    try {
      return await open.focus();
    } catch {
      // the browser refused to focus it: open the page instead
    }
  }
  return self.clients.openWindow(target);
}

// A new version takes over at once, so a phone never keeps an old worker while its page is open.
self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  const payload = readPayload(event.data);
  const isReadable = textOr(payload.title, "") !== "";
  event.waitUntil(
    self.registration.showNotification(isReadable ? payload.title : FALLBACK_TITLE, {
      body: isReadable ? textOr(payload.body, "") : "",
      tag: textOr(payload.tag, FALLBACK_TAG),
      dir: "auto",
      data: { url: isReadable ? textOr(payload.url, ORDER_PATH) : ORDER_PATH },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openOrderPage(safeUrl(event.notification.data && event.notification.data.url)));
});
