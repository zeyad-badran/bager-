/**
 * Tests for the READY push message: payload, Topic/tag, TTL, urgency and the wording rule.
 *
 * Module:   notifications (supabase/functions/_shared)
 * Serves:   FR-12, FR-18 (English and Arabic), AT-05 (a duplicate collapses on the phone), AT-07
 *           · ADR-0007 §4 (wording: "notification", never ring/buzz/vibrate; never "delivered"/"seen") · slice 06 item 2
 */
import { describe, expect, it } from "vitest";
import { MAX_PAYLOAD_BYTES, buildReadyMessage, topicForOrder } from "./message.ts";
import { PUSH_SETTINGS } from "./settings.ts";
import { NOTIFICATION_WORDING } from "./wording.ts";

const ORDER_A = "30000000-0000-4000-8000-000000000003";
const ORDER_B = "30000000-0000-4000-8000-000000000004";

describe("FR-12 READY push message", () => {
  it("English payload: tag, title, body with the ticket number, url /order and orderRef", async () => {
    const message = await buildReadyMessage({ orderId: ORDER_A, ticketNumber: "55", locale: "en" }, PUSH_SETTINGS);
    expect(JSON.parse(message.payload)).toEqual({
      tag: message.topic,
      title: "Your order is ready",
      body: "Order 55 is ready for pickup",
      url: "/order",
      orderRef: "55",
    });
  });

  it("FR-18 Arabic payload uses the Arabic wording", async () => {
    const message = await buildReadyMessage({ orderId: ORDER_A, ticketNumber: "55", locale: "ar" }, PUSH_SETTINGS);
    const payload = JSON.parse(message.payload) as { title: string; body: string };
    expect(payload.title).toBe(NOTIFICATION_WORDING.ar.title);
    expect(payload.body).toBe(NOTIFICATION_WORDING.ar.body("55"));
  });

  it("TTL and urgency come from the settings (TTL in seconds)", async () => {
    const message = await buildReadyMessage({ orderId: ORDER_A, ticketNumber: "1", locale: "en" }, PUSH_SETTINGS);
    expect(message.ttlSeconds).toBe(PUSH_SETTINGS.pushTtlMs / 1_000);
    expect(message.urgency).toBe("high");
  });

  it("AT-05 the Topic is a short URL-safe hash of the order id: the same order always gives the same Topic", async () => {
    const first = await topicForOrder(ORDER_A);
    expect(first).toMatch(/^[A-Za-z0-9_-]{1,32}$/);
    expect(await topicForOrder(ORDER_A)).toBe(first);
    expect(await topicForOrder(ORDER_B)).not.toBe(first);
    expect(first).not.toContain("30000000");
  });

  it("the payload stays far below the 4096-byte Web Push limit even with the longest ticket number", async () => {
    const message = await buildReadyMessage({ orderId: ORDER_A, ticketNumber: "W".repeat(20), locale: "ar" }, PUSH_SETTINGS);
    expect(new TextEncoder().encode(message.payload).length).toBeLessThan(MAX_PAYLOAD_BYTES);
    expect(MAX_PAYLOAD_BYTES).toBeLessThan(4_096);
  });
});

describe("ADR-0007 §4 notification wording rule (English and Arabic)", () => {
  const texts = Object.values(NOTIFICATION_WORDING).flatMap((w) => [w.title, w.body("55")]);
  const forbiddenEnglish = /\b(ring|rings|ringing|buzz|buzzes|buzzing|vibrat\w*|alarm|delivered|seen)\b/i;
  // Arabic: ring (رنين / يرن), vibrate (اهتزاز / يهتز), alarm (منبه), delivered (تم التسليم / تم التوصيل), seen (شوهد / تمت المشاهدة).
  const forbiddenArabic = /(رنين|يرن|اهتزاز|يهتز|منبه|تم التسليم|تم التوصيل|شوهد|تمت المشاهدة)/;

  it.each(texts)("'%s' promises no ring, buzz, vibration or alarm, and claims no delivery or seen", (text) => {
    expect(text).not.toMatch(forbiddenEnglish);
    expect(text).not.toMatch(forbiddenArabic);
  });

  it("there is wording for exactly English and Arabic", () => {
    expect(Object.keys(NOTIFICATION_WORDING).sort()).toEqual(["ar", "en"]);
  });
});
