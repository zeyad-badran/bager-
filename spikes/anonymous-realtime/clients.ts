/**
 * Simulated customer clients for options A and B (option C uses realtime-client.ts directly).
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-13, AT-03 · spike scope (20 simulated customers)
 */
import type { OrderView } from "./db";
import { SseParser } from "./sse-parse";

export interface PollAnswer {
  status: number;
  etag: string | null;
  body: OrderView;
  /** Raw body text, to compare refusals byte for byte. */
  raw: string;
}

/** One poll of option A. */
export async function fetchOrder(baseUrl: string, token: string, etag?: string | null): Promise<PollAnswer> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (etag) headers["If-None-Match"] = etag;
  const response = await fetch(`${baseUrl}/api/order`, { headers });
  const raw = await response.text();
  return {
    status: response.status,
    etag: response.headers.get("etag"),
    body: (response.status === 200 ? JSON.parse(raw) : {}) as OrderView,
    raw,
  };
}

export interface StreamEvent extends OrderView {
  receivedAt: number;
}

export interface OpenStream {
  /** HTTP status of the stream request. */
  connected: Promise<number>;
  /** Body of a refused stream request ("" when it was accepted). */
  refusalBody: Promise<string>;
  /** Resolves with the reason when the stream ends for any reason. */
  closed: Promise<string>;
  close(): void;
}

/** Opens one option-B stream (no automatic reconnect; the measurement harness reconnects itself). */
export function openStream(baseUrl: string, token: string, onEvent: (event: StreamEvent) => void): OpenStream {
  const controller = new AbortController();
  let resolveConnected: (status: number) => void = () => undefined;
  let resolveRefusal: (body: string) => void = () => undefined;
  const connected = new Promise<number>((resolve) => (resolveConnected = resolve));
  const refusalBody = new Promise<string>((resolve) => (resolveRefusal = resolve));

  const closed = (async (): Promise<string> => {
    try {
      const response = await fetch(`${baseUrl}/api/order/stream`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      resolveConnected(response.status);
      if (response.status !== 200 || !response.body) {
        resolveRefusal(await response.text());
        return `refused ${response.status}`;
      }
      resolveRefusal("");
      const parser = new SseParser();
      const decoder = new TextDecoder();
      let reason = "stream ended";
      const reader = response.body.getReader();
      for (let read = await reader.read(); !read.done; read = await reader.read()) {
        for (const event of parser.push(decoder.decode(read.value, { stream: true }))) {
          if (event.event === "order") onEvent({ ...(JSON.parse(event.data) as OrderView), receivedAt: Date.now() });
          if (event.event === "bye") reason = event.data;
        }
      }
      return reason;
    } catch (error) {
      resolveConnected(0);
      resolveRefusal("");
      return controller.signal.aborted ? "closed by client" : `network error: ${(error as Error).message}`;
    }
  })();

  return { connected, refusalBody, closed, close: () => controller.abort() };
}
