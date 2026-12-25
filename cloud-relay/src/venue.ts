/**
 * One Durable Object per venue. Holds the latest encrypted snapshot for each
 * paired device and forwards new ones to Admin apps that are watching.
 *
 * Uses the WebSocket Hibernation API: while nothing happens the object is
 * evicted from memory and an idle socket costs (almost) nothing.
 */
import { DurableObject } from 'cloudflare:workers';
import {
  REMOTE_OFFLINE_MS,
  type RemotePushDevice,
  type RemoteRelayMessage,
  type RemoteSnapshotEnvelope,
} from '../../src/shared/remoteView';
import {
  EMPTY_META,
  checkPushBody,
  deviceAllowed,
  deviceFromHeader,
  pushVerdict,
  removedDevices,
  roomForSocket,
  tillOnline,
  type SocketTag,
  type VenueMeta,
} from './relayState';
import { TILL_LICENSE_HEADER, json } from './http';
import {
  askBilling,
  licenceDecision,
  type StoredVerdict,
} from './billingLicense';
import { sha256B64url } from '../../src/shared/remoteView';

/** At most one billing-server question per licence key this often… */
const BILLING_ASK_GAP_MS = 10_000;
/** …and this many per venue per minute, whatever keys arrive. */
const BILLING_ASKS_PER_MINUTE = 20;

export class VenueRelay extends DurableObject<{
  BILLING_URL: string;
  BILLING?: Fetcher;
}> {
  private badLicenceUntil = new Map<string, number>();
  private lastAskByKey = new Map<string, number>();
  private recentAsks: number[] = [];

  /** Rate limit per key, so a wrong key cannot hold up the real one. */
  private mayAskBilling(hash: string, now: number): boolean {
    if (now - (this.lastAskByKey.get(hash) ?? 0) < BILLING_ASK_GAP_MS) {
      return false;
    }
    this.recentAsks = this.recentAsks.filter((t) => now - t < 60_000);
    if (this.recentAsks.length >= BILLING_ASKS_PER_MINUTE) return false;
    this.recentAsks.push(now);
    this.lastAskByKey.set(hash, now);
    if (this.lastAskByKey.size > 200) this.lastAskByKey.clear();
    return true;
  }

  /** True when the till's licence is (or very recently was) ACTIVE. */
  private async licenceOk(key: string): Promise<boolean> {
    const hash = await sha256B64url(key);
    const storeKey = `lic:${hash}`;
    const now = Date.now();
    const stored =
      (await this.ctx.storage.get<StoredVerdict>(storeKey)) ?? null;
    const d = await licenceDecision({
      stored,
      badUntil: this.badLicenceUntil.get(hash) ?? 0,
      now,
      ask: async () => {
        if (!this.mayAskBilling(hash, now)) return 'unavailable';
        const billing = this.env.BILLING;
        return await askBilling(
          this.env.BILLING_URL,
          key,
          billing
            ? (input, init) => billing.fetch(input as string, init)
            : fetch,
        );
      },
    });
    if (d.store) await this.ctx.storage.put(storeKey, d.store);
    if (d.store === null) await this.ctx.storage.delete(storeKey);
    if (d.badUntil) {
      if (this.badLicenceUntil.size > 200) this.badLicenceUntil.clear();
      this.badLicenceUntil.set(hash, d.badUntil);
    }
    return d.ok;
  }

  private async meta(): Promise<VenueMeta> {
    return (await this.ctx.storage.get<VenueMeta>('meta')) ?? { ...EMPTY_META };
  }

  private async devices(): Promise<RemotePushDevice[]> {
    return (await this.ctx.storage.get<RemotePushDevice[]>('devices')) ?? [];
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const action = url.pathname.split('/').pop();
    if (action === 'push' && request.method === 'POST') {
      return await this.push(request);
    }
    if (action === 'snapshot' && request.method === 'GET') {
      return await this.snapshot(request);
    }
    if (action === 'live' && request.method === 'GET') {
      return this.live(request);
    }
    return json({ error: 'Not found' }, 404);
  }

  // ------------------------------------------------------------ till side

  private async push(request: Request): Promise<Response> {
    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return json({ error: 'Body must be JSON' }, 400);
    }
    const checked = checkPushBody(raw);
    if (!checked.ok) return json({ error: checked.error }, checked.status);
    const body = checked.body;
    const now = Date.now();
    const meta = await this.meta();
    const verdict = pushVerdict(meta, body, now);
    if (!verdict.ok) return json({ error: verdict.error }, verdict.status);
    const unchecked = request.headers.get(TILL_LICENSE_HEADER);
    if (unchecked && !(await this.licenceOk(unchecked))) {
      return json({ error: 'Licence not accepted' }, 401);
    }

    const wasOnline = tillOnline(meta, now);
    const before = await this.devices();
    const gone = removedDevices(before, body.devices);
    const receivedAt = new Date(now).toISOString();
    const next: VenueMeta = {
      seq: body.payloads ? body.seq : meta.seq,
      sentAt: body.payloads ? body.sentAt : meta.sentAt,
      lastSeenAt: receivedAt,
      lastPushMs: now,
    };

    const writes: Record<string, unknown> = {
      meta: next,
      devices: body.devices,
    };
    const envelopes = new Map<string, RemoteSnapshotEnvelope>();
    for (const [deviceId, payload] of Object.entries(body.payloads ?? {})) {
      const env: RemoteSnapshotEnvelope = {
        type: 'snapshot',
        seq: body.seq,
        sentAt: body.sentAt,
        receivedAt,
        payload,
      };
      envelopes.set(deviceId, env);
      writes[`snap:${deviceId}`] = env;
    }
    await this.ctx.storage.put(writes);
    if (gone.length) {
      await this.ctx.storage.delete(gone.map((id) => `snap:${id}`));
    }
    await this.ctx.storage.setAlarm(now + REMOTE_OFFLINE_MS);

    for (const ws of this.ctx.getWebSockets()) {
      const tag = (ws.deserializeAttachment() as SocketTag | null) ?? null;
      const id = tag?.deviceId;
      if (!id) continue;
      if (gone.includes(id)) {
        ws.close(4003, 'revoked');
        continue;
      }
      const env = envelopes.get(id);
      if (env) this.send(ws, env);
      else if (!wasOnline) this.send(ws, this.status(next, now));
    }
    return json({ ok: true, receivedAt });
  }

  async alarm(): Promise<void> {
    const meta = await this.meta();
    const now = Date.now();
    if (tillOnline(meta, now)) {
      // A push moved the deadline after this alarm was set.
      const seen = Date.parse(meta.lastSeenAt || '') || now;
      await this.ctx.storage.setAlarm(seen + REMOTE_OFFLINE_MS);
      return;
    }
    const msg = this.status(meta, now);
    for (const ws of this.ctx.getWebSockets()) {
      const tag = ws.deserializeAttachment() as SocketTag | null;
      if (tag?.deviceId) this.send(ws, msg);
    }
    // Phase 2: push a "till offline" notification from here.
  }

  // ---------------------------------------------------------- device side

  private async snapshot(request: Request): Promise<Response> {
    const who = deviceFromHeader(request.headers.get('authorization'));
    if (!who) return json({ error: 'Not paired' }, 401);
    if (!(await deviceAllowed(await this.devices(), who.deviceId, who.token))) {
      return json({ error: 'This device was removed from remote view' }, 403);
    }
    const meta = await this.meta();
    const env = await this.ctx.storage.get<RemoteSnapshotEnvelope>(
      `snap:${who.deviceId}`,
    );
    return json({
      status: this.status(meta, Date.now()),
      snapshot: env ?? null,
    });
  }

  private live(request: Request): Response {
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
      return json({ error: 'Expected a WebSocket' }, 426);
    }
    const now = Date.now();
    const sockets = this.ctx.getWebSockets();
    const room = roomForSocket(
      sockets.map((ws) => ws.deserializeAttachment() as SocketTag | null),
      now,
    );
    if (room.full) return json({ error: 'Too many viewers' }, 429);
    for (const i of room.close) closeSocket(sockets[i], 4001, 'not signed in');
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({
      deviceId: null,
      openedMs: now,
    } satisfies SocketTag);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** The first message must be `{type:'auth', deviceId, token}`. */
  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const tag = ws.deserializeAttachment() as SocketTag | null;
    if (typeof message !== 'string' || message.length > 1024) {
      ws.close(4000, 'bad message');
      return;
    }
    let msg: { type?: string; deviceId?: string; token?: string };
    try {
      msg = JSON.parse(message);
    } catch {
      ws.close(4000, 'bad message');
      return;
    }
    if (msg.type === 'ping') {
      ws.send('{"type":"pong"}');
      return;
    }
    if (tag?.deviceId || msg.type !== 'auth') {
      ws.close(4000, 'unexpected message');
      return;
    }
    const deviceId = String(msg.deviceId || '');
    const ok = await deviceAllowed(
      await this.devices(),
      deviceId,
      String(msg.token || ''),
    );
    if (!ok) {
      ws.close(4003, 'revoked');
      return;
    }
    ws.serializeAttachment({ deviceId } satisfies SocketTag);
    const meta = await this.meta();
    this.send(ws, this.status(meta, Date.now()));
    const env = await this.ctx.storage.get<RemoteSnapshotEnvelope>(
      `snap:${deviceId}`,
    );
    if (env) this.send(ws, env);
  }

  async webSocketClose(ws: WebSocket, code: number) {
    closeSocket(ws, code === 1005 ? 1000 : code, 'closing');
  }

  private status(meta: VenueMeta, now: number): RemoteRelayMessage {
    return {
      type: 'status',
      tillOnline: tillOnline(meta, now),
      lastSeenAt: meta.lastSeenAt,
    };
  }

  private send(ws: WebSocket, msg: RemoteRelayMessage) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket went away; the runtime cleans it up
    }
  }
}

/** Close a socket that may already be gone. */
function closeSocket(ws: WebSocket, code: number, reason: string): void {
  try {
    ws.close(code, reason);
  } catch {
    // already closed
  }
}
