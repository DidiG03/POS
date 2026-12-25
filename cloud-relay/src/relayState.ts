/**
 * The decisions one venue's Durable Object makes, kept free of Cloudflare
 * APIs so they can be unit-tested with plain objects.
 */
import {
  REMOTE_MAX_DEVICES,
  REMOTE_OFFLINE_MS,
  REMOTE_VIEW_VERSION,
  hashDeviceToken,
  isRemoteId,
  isSealed,
  type RemotePushBody,
  type RemotePushDevice,
  type RemoteSealed,
} from '../../src/shared/remoteView';

/** Pushes closer together than this are refused (protects the bill). */
export const MIN_PUSH_INTERVAL_MS = 10_000;

export interface VenueMeta {
  seq: number;
  sentAt: string | null;
  lastSeenAt: string | null;
  lastPushMs: number;
}

export const EMPTY_META: VenueMeta = {
  seq: 0,
  sentAt: null,
  lastSeenAt: null,
  lastPushMs: 0,
};

export type PushCheck =
  | { ok: true; body: RemotePushBody }
  | { ok: false; status: number; error: string };

export function checkPushBody(raw: unknown): PushCheck {
  const b = raw as RemotePushBody;
  if (!b || typeof b !== 'object') {
    return { ok: false, status: 400, error: 'Body must be JSON' };
  }
  if (b.v !== REMOTE_VIEW_VERSION) {
    return { ok: false, status: 400, error: 'Unsupported version' };
  }
  if (!Number.isSafeInteger(b.seq) || b.seq <= 0) {
    return { ok: false, status: 400, error: 'Bad seq' };
  }
  if (!Array.isArray(b.devices) || b.devices.length > REMOTE_MAX_DEVICES) {
    return { ok: false, status: 400, error: 'Bad device list' };
  }
  const seen = new Set<string>();
  const devices: RemotePushDevice[] = [];
  for (const d of b.devices) {
    if (!isRemoteId(d?.id) || seen.has(d.id)) {
      return { ok: false, status: 400, error: 'Bad device id' };
    }
    if (
      typeof d.tokenHash !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(d.tokenHash)
    ) {
      return { ok: false, status: 400, error: 'Bad token hash' };
    }
    seen.add(d.id);
    devices.push({ id: d.id, tokenHash: d.tokenHash });
  }
  let payloads: Record<string, RemoteSealed> | undefined;
  if (b.payloads !== undefined) {
    if (!b.payloads || typeof b.payloads !== 'object') {
      return { ok: false, status: 400, error: 'Bad payloads' };
    }
    payloads = {};
    for (const [id, sealed] of Object.entries(b.payloads)) {
      if (!seen.has(id)) {
        return { ok: false, status: 400, error: 'Payload for unknown device' };
      }
      if (!isSealed(sealed)) {
        return { ok: false, status: 400, error: 'Bad payload' };
      }
      payloads[id] = { iv: sealed.iv, ct: sealed.ct };
    }
  }
  return {
    ok: true,
    body: {
      v: REMOTE_VIEW_VERSION,
      seq: b.seq,
      sentAt: typeof b.sentAt === 'string' ? b.sentAt.slice(0, 40) : '',
      devices,
      payloads,
    },
  };
}

/**
 * Should this push be taken? Refuses floods, and a payload older than the
 * one already stored (a delayed retry). A heartbeat is always welcome
 * unless it floods.
 */
export function pushVerdict(
  meta: VenueMeta,
  body: RemotePushBody,
  nowMs: number,
): { ok: true } | { ok: false; status: number; error: string } {
  if (nowMs - meta.lastPushMs < MIN_PUSH_INTERVAL_MS) {
    return { ok: false, status: 429, error: 'Pushing too often' };
  }
  if (body.payloads && body.seq < meta.seq) {
    return { ok: false, status: 409, error: 'Older than the stored snapshot' };
  }
  return { ok: true };
}

/** Devices in `before` that the till no longer lists: revoked. */
export function removedDevices(
  before: RemotePushDevice[],
  after: RemotePushDevice[],
): string[] {
  const keep = new Set(after.map((d) => d.id));
  return before.filter((d) => !keep.has(d.id)).map((d) => d.id);
}

/** Is this device's secret one the till still lists? */
export async function deviceAllowed(
  devices: RemotePushDevice[],
  deviceId: string,
  token: string,
): Promise<boolean> {
  if (!isRemoteId(deviceId) || typeof token !== 'string' || token.length < 32) {
    return false;
  }
  const d = devices.find((x) => x.id === deviceId);
  if (!d) return false;
  const hash = await hashDeviceToken(token);
  if (hash.length !== d.tokenHash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) {
    diff |= hash.charCodeAt(i) ^ d.tokenHash.charCodeAt(i);
  }
  return diff === 0;
}

/** What the relay remembers about one open socket. */
export interface SocketTag {
  /** Null until the socket's first message proves which device it is. */
  deviceId: string | null;
  openedMs?: number;
}

/** Sockets of paired devices one venue may hold open. */
export const MAX_DEVICE_SOCKETS = 40;
/** Sockets that have not said which device they are. */
export const MAX_WAITING_SOCKETS = 10;
/** The app says so as soon as the socket opens. */
export const SOCKET_AUTH_MS = 15_000;

/**
 * Room for one more socket. Anyone who knows a venue's id can open sockets
 * and say nothing; those used to count like the owner's own and could fill
 * the venue. Now they time out, and the oldest make way.
 */
export function roomForSocket(
  open: (SocketTag | null)[],
  nowMs: number,
): { full: boolean; close: number[] } {
  const paired = open.filter((t) => t?.deviceId).length;
  if (paired >= MAX_DEVICE_SOCKETS) return { full: true, close: [] };
  const age = (i: number) => nowMs - (open[i]?.openedMs ?? 0);
  const waiting = open
    .map((_, i) => i)
    .filter((i) => !open[i]?.deviceId)
    .sort((a, b) => age(b) - age(a));
  const excess = waiting.length + 1 - MAX_WAITING_SOCKETS;
  return {
    full: false,
    close: waiting.filter((i, n) => n < excess || age(i) > SOCKET_AUTH_MS),
  };
}

/** Reads `Authorization: Bearer <deviceId>.<token>`. */
export function deviceFromHeader(
  value: string | null,
): { deviceId: string; token: string } | null {
  const m = /^Bearer\s+([A-Za-z0-9_-]{8,64})\.([A-Za-z0-9_-]{32,128})$/i.exec(
    String(value || '').trim(),
  );
  return m ? { deviceId: m[1], token: m[2] } : null;
}

export function tillOnline(meta: VenueMeta, nowMs: number): boolean {
  if (!meta.lastSeenAt) return false;
  const t = Date.parse(meta.lastSeenAt);
  return Number.isFinite(t) && nowMs - t < REMOTE_OFFLINE_MS;
}
