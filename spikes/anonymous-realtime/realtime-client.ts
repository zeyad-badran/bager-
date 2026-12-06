/**
 * A minimal Supabase Realtime client over the Phoenix channel protocol (vsn 1.0.0), using Node's built-in WebSocket.
 * Written by hand because the spike may not add `@supabase/supabase-js`; only private Broadcast is supported.
 *
 * Module:   spikes/anonymous-realtime (THROWAWAY, never imported by product code)
 * Serves:   FR-09, FR-13, AT-03 (option C; also the server-side change feed of option B)
 * Protects: every join is private and carries an access token, so the realtime.messages policy decides who may listen.
 */

export interface BroadcastMessage {
  /** Topic without the "realtime:" prefix, e.g. `order:<uuid>`. */
  topic: string;
  event: string;
  payload: Record<string, unknown>;
  receivedAt: number;
}

export interface JoinResult {
  ok: boolean;
  reason?: string;
}

interface PhoenixMessage {
  topic: string;
  event: string;
  payload: Record<string, unknown>;
  ref: string | null;
}

interface Channel {
  onBroadcast: (message: BroadcastMessage) => void;
  closed: Promise<string>;
  resolveClosed: (reason: string) => void;
}

/** Phoenix default; Realtime drops a socket that sends no heartbeat for about a minute. */
const DEFAULT_HEARTBEAT_MS = 25_000;
const PREFIX = "realtime:";

export class RealtimeSocket {
  private socket: WebSocket | null = null;
  private ref = 0;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private readonly pending = new Map<string, (payload: Record<string, unknown>) => void>();
  private readonly channels = new Map<string, Channel>();
  /** Frames received, for the cost report. */
  framesIn = 0;
  framesOut = 0;
  readonly socketClosed: Promise<string>;
  private resolveSocketClosed: (reason: string) => void = () => undefined;

  constructor(
    private readonly apiUrl: string,
    private readonly apikey: string,
    private readonly heartbeatMs = DEFAULT_HEARTBEAT_MS,
  ) {
    this.socketClosed = new Promise((resolve) => {
      this.resolveSocketClosed = resolve;
    });
  }

  connect(): Promise<void> {
    const url = `${this.apiUrl.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${encodeURIComponent(this.apikey)}&vsn=1.0.0`;
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.onmessage = (event) => this.receive(String(event.data));
    socket.onclose = (event) => this.shutdown(`socket closed (${event.code})`);
    return new Promise((resolve, reject) => {
      socket.onopen = () => {
        this.heartbeat = setInterval(() => this.send("phoenix", "heartbeat", {}), this.heartbeatMs);
        resolve();
      };
      socket.onerror = () => reject(new Error("realtime socket error"));
    });
  }

  /** Joins a private Broadcast topic. Resolves when Realtime answers (a refusal can take seconds; measured). */
  join(topic: string, accessToken: string, onBroadcast: (message: BroadcastMessage) => void): Promise<JoinResult> {
    let resolveClosed: (reason: string) => void = () => undefined;
    const closed = new Promise<string>((resolve) => {
      resolveClosed = resolve;
    });
    this.channels.set(topic, { onBroadcast, closed, resolveClosed });
    const config = { broadcast: { ack: false, self: false }, presence: { key: "", enabled: false }, postgres_changes: [], private: true };
    const ref = this.send(PREFIX + topic, "phx_join", { config, access_token: accessToken });
    return new Promise((resolve) => {
      this.pending.set(ref, (payload) => {
        if (payload.status === "ok") return resolve({ ok: true });
        const response = payload.response as { reason?: string } | undefined;
        this.channels.delete(topic);
        resolveClosed("join refused");
        resolve({ ok: false, reason: response?.reason ?? "refused" });
      });
    });
  }

  /** Resolves when Realtime closes this channel (token expired, error) or the socket goes away. */
  channelClosed(topic: string): Promise<string> {
    return this.channels.get(topic)?.closed ?? Promise.resolve("not joined");
  }

  leave(topic: string): void {
    this.send(PREFIX + topic, "phx_leave", {});
    this.channels.get(topic)?.resolveClosed("left");
    this.channels.delete(topic);
  }

  /** Simulates a network drop (no clean leave): the server sees the socket vanish. */
  close(): void {
    this.socket?.close();
    this.shutdown("closed by client");
  }

  private send(topic: string, event: string, payload: Record<string, unknown>): string {
    this.ref += 1;
    const ref = String(this.ref);
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ topic, event, payload, ref, join_ref: event === "phx_join" ? ref : null }));
      this.framesOut += 1;
    }
    return ref;
  }

  private receive(raw: string): void {
    this.framesIn += 1;
    const message = JSON.parse(raw) as PhoenixMessage;
    if (message.event === "phx_reply" && message.ref && this.pending.has(message.ref)) {
      this.pending.get(message.ref)?.(message.payload);
      this.pending.delete(message.ref);
      return;
    }
    const topic = message.topic.startsWith(PREFIX) ? message.topic.slice(PREFIX.length) : message.topic;
    const channel = this.channels.get(topic);
    if (!channel) return;
    if (message.event === "broadcast") {
      channel.onBroadcast({
        topic,
        event: String(message.payload.event),
        payload: (message.payload.payload ?? {}) as Record<string, unknown>,
        receivedAt: Date.now(),
      });
    } else if (message.event === "phx_close" || message.event === "phx_error") {
      channel.resolveClosed(message.event);
      this.channels.delete(topic);
    } else if (message.event === "system" && message.payload.status === "error") {
      channel.resolveClosed(String(message.payload.message));
    }
  }

  private shutdown(reason: string): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const channel of this.channels.values()) channel.resolveClosed(reason);
    this.channels.clear();
    this.resolveSocketClosed(reason);
  }
}
