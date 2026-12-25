/**
 * Remote view, till side: paired devices, and the timer that pushes the
 * encrypted snapshot to the relay (`cloud-relay/`). See `@shared/remoteView`.
 *
 * Off unless an admin turns it on and pairs a device. Needs:
 *   - POS_REMOTE_URL (the relay; baked into packaged builds in entry.ts)
 *   - a licence key (the relay's proof of which venue is pushing)
 *
 * Pairing hands the device a bearer secret and its own AES key over the
 * LAN (TLS-pinned). The till keeps the key to encrypt for that device and
 * sends the relay only a hash of the secret.
 */
import { app, net } from 'electron';
import { prisma } from '@db/client';
import {
  REMOTE_HEARTBEAT_MS,
  REMOTE_MAX_DEVICES,
  REMOTE_PATHS,
  REMOTE_TICK_MS,
  REMOTE_VIEW_VERSION,
  hashDeviceToken,
  licenseCustomerId,
  newDeviceKey,
  normalizeRelayUrl,
  randomB64url,
  sealAad,
  sealJson,
  venueIdForCustomer,
  type RemotePairing,
  type RemotePushBody,
  type RemoteSealed,
  type RemoteSnapshot,
} from '@shared/remoteView';
import { APP_VERSION } from '@shared/appVersion';
import { AsyncMutex } from '@shared/asyncMutex';
import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';
import { coreServices } from './core';
import { readStoredLicense } from './license';
import { fetchPaidSales, sumPaidRevenue } from './paidAnalytics';
import { getFloorSnapshot } from './floorSnapshot';
import { listBillEvents } from './billEvents';
import { logSecurityEvent } from './security';
import { logIgnored } from './logIgnored';
import { buildRemoteSnapshot, snapshotFingerprint } from './remoteViewSnapshot';

const STATE_KEY = 'remoteView';

export interface RemoteDevice {
  id: string;
  name: string;
  /** AES-256-GCM key, base64url. Never leaves the till except at pairing. */
  key: string;
  tokenHash: string;
  pairedAt: string;
  pairedBy: string | null;
}

interface RemoteViewState {
  enabled: boolean;
  devices: RemoteDevice[];
  /**
   * The device list changed and the relay has not confirmed it yet. Kept
   * with the list: a device removed while the internet was down could go on
   * reading the last snapshot if the till was restarted before it was back.
   */
  relayOutdated?: boolean;
}

export interface RemoteViewStatus {
  configured: boolean;
  licensed: boolean;
  enabled: boolean;
  online: boolean;
  lastPushAt: string | null;
  lastError: string | null;
  venueId: string | null;
  devices: Array<{
    id: string;
    name: string;
    pairedAt: string;
    pairedBy: string | null;
  }>;
}

// ------------------------------------------------------------ configuration

export function remoteRelayUrl(): string | null {
  return normalizeRelayUrl(process.env.POS_REMOTE_URL);
}

function isPackaged(): boolean {
  try {
    return app.isPackaged;
  } catch {
    return false;
  }
}

/** The licence key the relay checks. Dev tills may set one in the env. */
export function remoteLicenseKey(): string | null {
  const stored = readStoredLicense()?.key;
  if (stored) return stored;
  if (!isPackaged()) {
    const dev = String(process.env.POS_REMOTE_LICENSE_KEY || '').trim();
    if (dev) return dev;
  }
  return null;
}

export async function remoteVenueId(): Promise<string | null> {
  const key = remoteLicenseKey();
  const cid = key ? licenseCustomerId(key) : null;
  return cid ? await venueIdForCustomer(cid) : null;
}

// -------------------------------------------------------------------- state

function cleanState(raw: unknown): RemoteViewState {
  const r = (raw ?? {}) as Partial<RemoteViewState>;
  const devices = Array.isArray(r.devices)
    ? r.devices.filter(
        (d): d is RemoteDevice =>
          Boolean(d) &&
          typeof d.id === 'string' &&
          typeof d.key === 'string' &&
          typeof d.tokenHash === 'string',
      )
    : [];
  return {
    enabled: r.enabled === true,
    devices,
    ...(r.relayOutdated === true ? { relayOutdated: true } : {}),
  };
}

async function readState(): Promise<RemoteViewState> {
  const row = await prisma.syncState.findUnique({ where: { key: STATE_KEY } });
  return cleanState(row?.valueJson);
}

async function writeState(next: RemoteViewState): Promise<void> {
  await prisma.syncState.upsert({
    where: { key: STATE_KEY },
    create: { key: STATE_KEY, valueJson: next as any },
    update: { valueJson: next as any },
  });
}

/** One change at a time: two pairings at once kept only the second device. */
const stateLock = new AsyncMutex();

/** Read, change and save the state. `null` from `change` saves nothing. */
async function changeState(
  change: (state: RemoteViewState) => RemoteViewState | null,
): Promise<boolean> {
  return stateLock.runExclusive(async () => {
    const next = change(await readState());
    if (next) await writeState(next);
    return next !== null;
  });
}

const deviceIds = (devices: RemoteDevice[]): string =>
  devices.map((d) => d.id).join(' ');

// ------------------------------------------------------------------ actions

export async function getRemoteViewStatus(): Promise<RemoteViewStatus> {
  const state = await readState();
  return {
    configured: Boolean(remoteRelayUrl()),
    licensed: Boolean(remoteLicenseKey()),
    enabled: state.enabled,
    online: pusher.online,
    lastPushAt: pusher.lastPushAt,
    lastError: pusher.lastError,
    venueId: await remoteVenueId(),
    devices: state.devices.map((d) => ({
      id: d.id,
      name: d.name,
      pairedAt: d.pairedAt,
      pairedBy: d.pairedBy,
    })),
  };
}

export async function setRemoteViewEnabled(
  enabled: boolean,
  actor: { userId: number | null; name: string | null },
): Promise<RemoteViewStatus> {
  await changeState((s) => ({ ...s, enabled, relayOutdated: true }));
  logSecurityEvent(enabled ? 'remote_view_enabled' : 'remote_view_disabled', {
    userId: actor.userId,
  });
  // Forced either way: switching off must reach the relay so paired
  // devices stop seeing the last snapshot.
  requestRemotePush({ force: true });
  return await getRemoteViewStatus();
}

export type PairResult =
  | { ok: true; pairing: RemotePairing }
  | { ok: false; error: string };

export async function pairRemoteDevice(input: {
  deviceName: string;
  actorUserId: number | null;
  actorName: string | null;
}): Promise<PairResult> {
  const relayUrl = remoteRelayUrl();
  if (!relayUrl) {
    return { ok: false, error: 'Remote view is not set up on this till.' };
  }
  const venueId = await remoteVenueId();
  if (!venueId) {
    return { ok: false, error: 'This till needs an active licence first.' };
  }
  const name =
    String(input.deviceName || '')
      .trim()
      .slice(0, 60) || 'Admin device';
  const token = randomB64url(32);
  const device: RemoteDevice = {
    id: randomB64url(12),
    name,
    key: newDeviceKey(),
    tokenHash: await hashDeviceToken(token),
    pairedAt: new Date().toISOString(),
    pairedBy: input.actorName,
  };
  // Pairing turns remote view on: that is why someone pairs.
  const added = await changeState((s) =>
    s.devices.length >= REMOTE_MAX_DEVICES
      ? null
      : { enabled: true, devices: [...s.devices, device], relayOutdated: true },
  );
  if (!added) {
    return {
      ok: false,
      error: `Remove a device first: at most ${REMOTE_MAX_DEVICES} can be paired.`,
    };
  }
  logSecurityEvent('remote_view_paired', {
    userId: input.actorUserId,
    deviceId: device.id,
    deviceName: name,
  });
  requestRemotePush({ force: true });
  const settings: any = await coreServices.readSettings().catch(() => null);
  return {
    ok: true,
    pairing: {
      v: REMOTE_VIEW_VERSION,
      relayUrl,
      venueId,
      venueName: String(settings?.restaurantName || '').trim(),
      deviceId: device.id,
      deviceName: name,
      token,
      key: device.key,
      pairedAt: device.pairedAt,
    },
  };
}

export async function revokeRemoteDevice(
  deviceId: string,
  actorUserId: number | null,
): Promise<RemoteViewStatus> {
  const removed = await changeState((s) => {
    const devices = s.devices.filter((d) => d.id !== deviceId);
    return devices.length === s.devices.length
      ? null
      : { ...s, devices, relayOutdated: true };
  });
  if (removed) {
    logSecurityEvent('remote_view_revoked', { userId: actorUserId, deviceId });
    // The relay drops the device's snapshot and closes its socket on the
    // next push, so send one now.
    requestRemotePush({ force: true });
  }
  return await getRemoteViewStatus();
}

// ----------------------------------------------------------------- snapshot

function dayStart(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export async function readRemoteSnapshot(
  now = new Date(),
): Promise<RemoteSnapshot> {
  const settings: any = await coreServices.readSettings();
  const vatEnabled = isVatEnabledFromSettings(settings);
  const from = dayStart(now);
  const [sales, floor, users, shifts, events, health, lights] =
    await Promise.all([
      fetchPaidSales({ from, to: now }),
      getFloorSnapshot(),
      prisma.user.findMany({ select: { id: true, displayName: true } }),
      prisma.dayShift.findMany({
        where: { closedAt: null },
        select: {
          openedAt: true,
          openedBy: { select: { displayName: true, role: true } },
        },
        orderBy: { openedAt: 'asc' },
        take: 100,
      }),
      listBillEvents({ from, to: now, limit: 60 }),
      import('./tillHealthRead')
        .then((m) => m.readTillHealth(now.getTime()))
        .catch(logIgnored('remoteView:health', null)),
      import('./statusLightsRead')
        .then((m) => m.readStatusLights(now.getTime()))
        .catch(logIgnored('remoteView:lights', null)),
    ]);
  return buildRemoteSnapshot({
    nowIso: now.toISOString(),
    venueName: String(settings?.restaurantName || ''),
    currency: String(settings?.currency || 'EUR'),
    tillVersion: APP_VERSION,
    vatEnabled,
    revenue: sumPaidRevenue(sales, { vatEnabled }),
    settledBills: sales.filter((s) => s.closeTable).length,
    tables: floor.tables,
    userNames: new Map(
      users.map((u: { id: number; displayName: string }) => [
        u.id,
        u.displayName,
      ]),
    ),
    shifts: shifts.map(
      (s: {
        openedAt: Date;
        openedBy: { displayName: string; role: unknown };
      }) => ({
        name: s.openedBy.displayName,
        role: String(s.openedBy.role),
        openedAt: s.openedAt,
      }),
    ),
    billEvents: events,
    healthWarnings: health?.warnings ?? [],
    lights: lights?.lights ?? [],
  });
}

// ------------------------------------------------------------------- pusher

/** A push that hangs would hold every later one back until a restart. */
export const RELAY_TIMEOUT_MS = 20_000;

/** The relay's answer, body included, within `RELAY_TIMEOUT_MS`. */
async function relayPost(
  url: string,
  init: RequestInit,
): Promise<{ status: number; ok: boolean; text: string }> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), RELAY_TIMEOUT_MS);
  try {
    const request = { ...init, method: 'POST', signal: abort.signal };
    // Same reason as license.ts: Chromium's stack, not undici, once ready.
    const res = app.isReady()
      ? await net.fetch(url, request)
      : await fetch(url, request);
    const text = await res.text().catch(() => '');
    return { status: res.status, ok: res.ok, text };
  } finally {
    clearTimeout(timer);
  }
}

export async function sealForDevices(
  snapshot: RemoteSnapshot,
  venueId: string,
  devices: Pick<RemoteDevice, 'id' | 'key'>[],
): Promise<Record<string, RemoteSealed>> {
  const out: Record<string, RemoteSealed> = {};
  for (const d of devices) {
    out[d.id] = await sealJson(d.key, snapshot, sealAad(venueId, d.id));
  }
  return out;
}

const pusher = {
  timer: null as NodeJS.Timeout | null,
  running: false,
  again: false,
  forceNext: false,
  lastFingerprint: '',
  lastPushMs: 0,
  lastPushAt: null as string | null,
  lastError: null as string | null,
  online: false,
  failures: 0,
  nextAllowedMs: 0,
  seq: 0,
};

/** Push soon (after pairing, revoking or switching on). */
export function requestRemotePush(opts?: { force?: boolean }): void {
  if (opts?.force) pusher.forceNext = true;
  setTimeout(() => void remoteTick(), 500);
}

/** One tick: push if something changed, else a heartbeat when due. */
export async function remoteTick(nowMs = Date.now()): Promise<void> {
  if (pusher.running) {
    pusher.again = true;
    return;
  }
  pusher.running = true;
  try {
    await tickOnce(nowMs);
  } finally {
    pusher.running = false;
    if (pusher.again) {
      pusher.again = false;
      setTimeout(() => void remoteTick(), 11_000);
    }
  }
}

async function tickOnce(nowMs: number): Promise<void> {
  const relay = remoteRelayUrl();
  const license = remoteLicenseKey();
  if (!relay || !license) return;
  // Backing off after a failure applies to forced pushes too, or a broken
  // relay would be retried every tick.
  if (nowMs < pusher.nextAllowedMs) return;
  const state = await readState();
  const force = pusher.forceNext || state.relayOutdated === true;
  const venueId = await remoteVenueId();
  if (!venueId) return;
  // Switched off with nothing to tell the relay: stay quiet.
  if (!state.enabled && !force) return;
  // Switched off, or the last device removed: one push with no devices so
  // the relay forgets them all, then silence.
  const devices = state.enabled ? state.devices : [];
  if (!devices.length && !force) return;

  let snapshot: RemoteSnapshot | null = null;
  let fingerprint = pusher.lastFingerprint;
  if (devices.length) {
    snapshot = await readRemoteSnapshot(new Date(nowMs));
    fingerprint = snapshotFingerprint(snapshot);
  }
  const changed = fingerprint !== pusher.lastFingerprint;
  const heartbeatDue = nowMs - pusher.lastPushMs >= REMOTE_HEARTBEAT_MS;
  if (!changed && !heartbeatDue && !force) return;

  pusher.forceNext = false;
  pusher.seq = Math.max(pusher.seq + 1, nowMs);
  const body: RemotePushBody = {
    v: REMOTE_VIEW_VERSION,
    seq: pusher.seq,
    sentAt: new Date(nowMs).toISOString(),
    devices: devices.map((d) => ({ id: d.id, tokenHash: d.tokenHash })),
  };
  // A heartbeat carries no snapshot; the relay only notes the till is alive.
  if (snapshot && (changed || force)) {
    body.payloads = await sealForDevices(snapshot, venueId, devices);
  }

  try {
    const res = await relayPost(`${relay}${REMOTE_PATHS.push}`, {
      headers: {
        'content-type': 'application/json',
        authorization: `License ${license}`,
      },
      body: JSON.stringify(body),
    });
    if (res.status === 429) {
      // Too soon after the last push (the relay allows one per 10 s):
      // retry shortly so a fresh pairing does not wait a whole tick.
      pusher.forceNext = force;
      setTimeout(() => void remoteTick(), 11_000);
      return;
    }
    if (!res.ok) {
      throw new Error(`relay ${res.status}: ${res.text.slice(0, 200)}`);
    }
    if (state.relayOutdated) {
      // Unless the list changed again while this push was on its way.
      const sent = deviceIds(devices);
      await changeState((s) =>
        deviceIds(s.enabled ? s.devices : []) === sent
          ? { enabled: s.enabled, devices: s.devices }
          : null,
      );
    }
    if (body.payloads) pusher.lastFingerprint = fingerprint;
    if (!devices.length) pusher.lastFingerprint = '';
    pusher.lastPushMs = nowMs;
    pusher.lastPushAt = body.sentAt;
    pusher.lastError = null;
    pusher.online = true;
    pusher.failures = 0;
    pusher.nextAllowedMs = 0;
  } catch (e: any) {
    pusher.failures += 1;
    pusher.online = false;
    pusher.lastError = String(e?.message || e).slice(0, 300);
    pusher.forceNext = force;
    // 1, 2, 4 … up to 15 minutes between attempts while the relay is away.
    const backoff = Math.min(15 * 60_000, 60_000 * 2 ** (pusher.failures - 1));
    pusher.nextAllowedMs = nowMs + backoff;
    console.warn('[remoteView] push failed:', pusher.lastError);
  }
}

export function startRemoteView(): void {
  if (pusher.timer) return;
  pusher.timer = setInterval(() => void remoteTick(), REMOTE_TICK_MS);
  requestRemotePush();
}

export function stopRemoteView(): void {
  if (pusher.timer) clearInterval(pusher.timer);
  pusher.timer = null;
}

export function resetRemoteViewForTests(): void {
  stopRemoteView();
  Object.assign(pusher, {
    running: false,
    again: false,
    forceNext: false,
    lastFingerprint: '',
    lastPushMs: 0,
    lastPushAt: null,
    lastError: null,
    online: false,
    failures: 0,
    nextAllowedMs: 0,
    seq: 0,
  });
}
