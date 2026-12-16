/**
 * Remote view: the owner sees the venue from outside the LAN.
 *
 * The till never accepts connections from the internet. It *pushes* a small
 * snapshot to the cloud relay (`cloud-relay/`, a Cloudflare Worker with one
 * Durable Object per venue) and the Admin app reads it there when the till is
 * out of reach.
 *
 * Every snapshot is encrypted on the till, once per paired device, with a key
 * that only that device holds (it gets it while paired on the venue Wi-Fi).
 * The relay stores and forwards ciphertext; it can tell whether the till is
 * online, nothing about the business.
 *
 * This file is shared by the till (Electron main), the Admin renderer and the
 * Worker, so it uses Web Crypto and `btoa`/`atob` only: no Node built-ins.
 */

export const REMOTE_VIEW_VERSION = 1 as const;

/** The till pushes when the snapshot changes, checked this often. */
export const REMOTE_TICK_MS = 60_000;
/** An unchanged snapshot still sends a heartbeat this often. */
export const REMOTE_HEARTBEAT_MS = 2 * 60_000;
/** No push for this long and the relay calls the till offline. */
export const REMOTE_OFFLINE_MS = 6 * 60_000;
/** Devices one venue can pair. Each costs one encryption per push. */
export const REMOTE_MAX_DEVICES = 10;
/** Largest encrypted snapshot for one device, base64 characters. */
export const REMOTE_MAX_PAYLOAD_CHARS = 256 * 1024;
/** Largest push body the relay accepts, bytes. */
export const REMOTE_MAX_PUSH_BYTES = 3 * 1024 * 1024;
/** Open tables listed in one snapshot (largest first). */
export const REMOTE_MAX_TABLES = 120;
/** Recent alerts listed in one snapshot. */
export const REMOTE_MAX_ALERTS = 30;

export const REMOTE_PATHS = {
  push: '/v1/till/push',
  snapshot: (venueId: string) =>
    `/v1/venues/${encodeURIComponent(venueId)}/snapshot`,
  live: (venueId: string) => `/v1/venues/${encodeURIComponent(venueId)}/live`,
} as const;

// ----------------------------------------------------------------- snapshot

export interface RemoteOpenTable {
  area: string;
  label: string;
  total: number;
  openedAt: string | null;
  lastActionAt: string | null;
  waiter: string | null;
  covers: number | null;
  billPrinted: boolean;
  kitchen: 'none' | 'cooking' | 'served' | null;
}

export interface RemoteStaffOnShift {
  name: string;
  role: string;
  since: string;
}

export interface RemoteAlert {
  id: string;
  kind: string;
  at: string;
  area: string;
  table: string;
  actor: string | null;
  approver: string | null;
  amount: number | null;
  reason: string | null;
}

export interface RemoteHealthLine {
  level: 'ok' | 'warn' | 'danger';
  key: string;
  message: string;
}

/** What one push tells a paired device. Decrypted only on the device. */
export interface RemoteSnapshot {
  v: typeof REMOTE_VIEW_VERSION;
  venueName: string;
  currency: string;
  generatedAt: string;
  tillVersion: string;
  vatEnabled: boolean;
  sales: {
    net: number;
    vat: number;
    gross: number;
    /** Bills settled today (a split bill counts once). */
    orders: number;
  };
  openTables: RemoteOpenTable[];
  openTablesTotal: number;
  staffOnShift: RemoteStaffOnShift[];
  alerts: RemoteAlert[];
  health: RemoteHealthLine[];
}

// ------------------------------------------------------------- wire format

export interface RemoteSealed {
  iv: string;
  ct: string;
}

export interface RemotePushDevice {
  id: string;
  /** base64url SHA-256 of the device's bearer secret. */
  tokenHash: string;
}

/** Till → relay. A heartbeat carries no payloads. */
export interface RemotePushBody {
  v: typeof REMOTE_VIEW_VERSION;
  seq: number;
  sentAt: string;
  devices: RemotePushDevice[];
  payloads?: Record<string, RemoteSealed>;
}

/** Relay → device, over HTTP or the live socket. */
export interface RemoteSnapshotEnvelope {
  type: 'snapshot';
  seq: number;
  sentAt: string;
  receivedAt: string;
  payload: RemoteSealed;
}

export interface RemoteStatusEnvelope {
  type: 'status';
  tillOnline: boolean;
  lastSeenAt: string | null;
}

export type RemoteRelayMessage = RemoteSnapshotEnvelope | RemoteStatusEnvelope;

/** What the Admin app keeps after pairing. Secret: the token and the key. */
export interface RemotePairing {
  v: typeof REMOTE_VIEW_VERSION;
  relayUrl: string;
  venueId: string;
  venueName: string;
  deviceId: string;
  deviceName: string;
  token: string;
  key: string;
  pairedAt: string;
}

// ------------------------------------------------------------------ base64

export function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

export function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function bytesToB64url(bytes: Uint8Array): string {
  return bytesToB64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function b64urlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return b64ToBytes(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
}

// ------------------------------------------------------------------ crypto

function webCrypto(): Crypto {
  const c = (globalThis as unknown as { crypto?: Crypto }).crypto;
  if (!c?.subtle) throw new Error('Web Crypto is not available here');
  return c;
}

function subtle(): SubtleCrypto {
  return webCrypto().subtle;
}

export function randomB64url(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  webCrypto().getRandomValues(buf);
  return bytesToB64url(buf);
}

/** A fresh AES-256-GCM key, raw, base64url. */
export function newDeviceKey(): string {
  return randomB64url(32);
}

export async function sha256B64url(text: string): Promise<string> {
  const digest = await subtle().digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return bytesToB64url(new Uint8Array(digest));
}

export async function hashDeviceToken(token: string): Promise<string> {
  return await sha256B64url(`onetap-remote-token:${token}`);
}

/** Bound into every ciphertext so a payload cannot be replayed elsewhere. */
export function sealAad(venueId: string, deviceId: string): string {
  return `onetap-remote:v${REMOTE_VIEW_VERSION}:${venueId}:${deviceId}`;
}

async function importKey(keyB64url: string): Promise<CryptoKey> {
  const raw = b64urlToBytes(keyB64url);
  if (raw.length !== 32) throw new Error('Remote view key must be 32 bytes');
  return await subtle().importKey('raw', raw, 'AES-GCM', false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function sealJson(
  keyB64url: string,
  value: unknown,
  aad: string,
): Promise<RemoteSealed> {
  const iv = new Uint8Array(12);
  webCrypto().getRandomValues(iv);
  const ct = await subtle().encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) },
    await importKey(keyB64url),
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return { iv: bytesToB64(iv), ct: bytesToB64(new Uint8Array(ct)) };
}

export async function openJson<T>(
  keyB64url: string,
  sealed: RemoteSealed,
  aad: string,
): Promise<T> {
  const pt = await subtle().decrypt(
    {
      name: 'AES-GCM',
      iv: b64ToBytes(sealed.iv),
      additionalData: new TextEncoder().encode(aad),
    },
    await importKey(keyB64url),
    b64ToBytes(sealed.ct),
  );
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}

// ------------------------------------------------------------ venue identity

/**
 * The Stripe customer id inside a licence key (`POS1.<body>.<mac>`).
 * Reading it needs no secret; the relay checks the signature.
 */
export function licenseCustomerId(licenseKey: string): string | null {
  const parts = String(licenseKey || '')
    .trim()
    .split('.');
  if (parts.length !== 3 || parts[0] !== 'POS1') return null;
  try {
    const json = JSON.parse(new TextDecoder().decode(b64urlToBytes(parts[1])));
    const cid = String(json?.cid || '').trim();
    return cid || null;
  } catch {
    return null;
  }
}

/**
 * Public id of a venue on the relay. Derived from the licence so the till
 * and the relay agree without a registration step, and so the Stripe id
 * itself never appears in a URL.
 */
export async function venueIdForCustomer(customerId: string): Promise<string> {
  return (await sha256B64url(`onetap-venue:${customerId}`)).slice(0, 26);
}

// ------------------------------------------------------------------ checks

const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function isRemoteId(v: unknown): v is string {
  return typeof v === 'string' && ID_RE.test(v);
}

export function isSealed(v: unknown): v is RemoteSealed {
  const o = v as RemoteSealed;
  return (
    Boolean(o) &&
    typeof o.iv === 'string' &&
    typeof o.ct === 'string' &&
    o.iv.length > 0 &&
    o.iv.length <= 32 &&
    o.ct.length > 0 &&
    o.ct.length <= REMOTE_MAX_PAYLOAD_CHARS
  );
}

/** Normalise a relay base URL; only https (or http on localhost for dev). */
export function normalizeRelayUrl(raw: unknown): string | null {
  const s = String(raw || '')
    .trim()
    .replace(/\/+$/g, '');
  if (!s) return null;
  try {
    const u = new URL(s);
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
      return null;
    }
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/g, '')}`;
  } catch {
    return null;
  }
}

/** A stored pairing, checked before it is trusted. */
export function parsePairing(raw: unknown): RemotePairing | null {
  const p = raw as RemotePairing;
  if (!p || p.v !== REMOTE_VIEW_VERSION) return null;
  const relayUrl = normalizeRelayUrl(p.relayUrl);
  if (!relayUrl) return null;
  if (!isRemoteId(p.venueId) || !isRemoteId(p.deviceId)) return null;
  if (typeof p.token !== 'string' || p.token.length < 32) return null;
  if (typeof p.key !== 'string' || p.key.length < 40) return null;
  return {
    v: REMOTE_VIEW_VERSION,
    relayUrl,
    venueId: p.venueId,
    venueName: String(p.venueName || '').slice(0, 120),
    deviceId: p.deviceId,
    deviceName: String(p.deviceName || '').slice(0, 80),
    token: p.token,
    key: p.key,
    pairedAt: String(p.pairedAt || ''),
  };
}

/** Minutes since the till last pushed, for "updated 3 min ago". */
export function minutesSince(iso: string | null, nowMs = Date.now()): number {
  if (!iso) return Number.POSITIVE_INFINITY;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  return Math.max(0, Math.floor((nowMs - t) / 60_000));
}
