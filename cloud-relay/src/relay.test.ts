import { describe, expect, it } from 'vitest';
import {
  REMOTE_VIEW_VERSION,
  hashDeviceToken,
  randomB64url,
} from '../../src/shared/remoteView';
import {
  issueLicenseKeyForTests,
  licenseFromHeader,
  verifyLicenseKey,
} from './license';
import {
  EMPTY_META,
  MAX_DEVICE_SOCKETS,
  MAX_WAITING_SOCKETS,
  MIN_PUSH_INTERVAL_MS,
  SOCKET_AUTH_MS,
  checkPushBody,
  deviceAllowed,
  deviceFromHeader,
  pushVerdict,
  removedDevices,
  roomForSocket,
  tillOnline,
  type SocketTag,
} from './relayState';
import { readTextUpTo } from './http';

const SECRET = 'test-signing-secret';

describe('licence check', () => {
  it('accepts a key the billing server would issue', async () => {
    const key = await issueLicenseKeyForTests('cus_1', 'Owner@Bar.al', SECRET);
    expect(await verifyLicenseKey(key, SECRET)).toEqual({
      cid: 'cus_1',
      em: 'owner@bar.al',
    });
  });

  it('refuses a tampered key, another secret, or no secret', async () => {
    const key = await issueLicenseKeyForTests('cus_1', 'a@b.c', SECRET);
    const [p, body, mac] = key.split('.');
    const forged = `${p}.${body.slice(0, -2)}xx.${mac}`;
    expect(await verifyLicenseKey(forged, SECRET)).toBeNull();
    expect(await verifyLicenseKey(key, 'other')).toBeNull();
    expect(await verifyLicenseKey(key, '')).toBeNull();
  });

  it('reads the header', () => {
    expect(licenseFromHeader('License POS1.a.b')).toBe('POS1.a.b');
    expect(licenseFromHeader('Bearer x')).toBeNull();
  });
});

async function device(id: string) {
  const token = randomB64url(32);
  return { id, token, tokenHash: await hashDeviceToken(token) };
}

describe('push validation', () => {
  it('accepts a well-formed push and keeps only known fields', async () => {
    const d = await device('device_0001');
    const r = checkPushBody({
      v: REMOTE_VIEW_VERSION,
      seq: 5,
      sentAt: '2026-12-16T10:00:00Z',
      devices: [{ id: d.id, tokenHash: d.tokenHash, extra: 1 }],
      payloads: { [d.id]: { iv: 'aaaa', ct: 'bbbb' } },
    });
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.body.devices[0]).toEqual({ id: d.id, tokenHash: d.tokenHash });
  });

  it('refuses payloads for devices the till did not list', async () => {
    const d = await device('device_0001');
    const r = checkPushBody({
      v: REMOTE_VIEW_VERSION,
      seq: 5,
      sentAt: '',
      devices: [{ id: d.id, tokenHash: d.tokenHash }],
      payloads: { device_9999: { iv: 'a', ct: 'b' } },
    });
    expect(r).toMatchObject({ ok: false, status: 400 });
  });

  it('refuses floods and stale payloads, allows heartbeats', () => {
    const now = 1_000_000;
    const meta = { ...EMPTY_META, seq: 100, lastPushMs: now - 1_000 };
    const body = { v: REMOTE_VIEW_VERSION, seq: 101, sentAt: '', devices: [] };
    expect(pushVerdict(meta, body, now)).toMatchObject({ status: 429 });
    const later = now + MIN_PUSH_INTERVAL_MS;
    expect(
      pushVerdict(meta, { ...body, seq: 50, payloads: {} }, later),
    ).toMatchObject({ status: 409 });
    expect(pushVerdict(meta, { ...body, seq: 50 }, later)).toEqual({
      ok: true,
    });
  });
});

describe('device access', () => {
  it('lets a listed device in with its own secret only', async () => {
    const a = await device('device_aaaa');
    const b = await device('device_bbbb');
    const list = [a, b].map(({ id, tokenHash }) => ({ id, tokenHash }));
    expect(await deviceAllowed(list, a.id, a.token)).toBe(true);
    expect(await deviceAllowed(list, a.id, b.token)).toBe(false);
    expect(await deviceAllowed([list[1]], a.id, a.token)).toBe(false);
  });

  it('spots revoked devices', () => {
    expect(
      removedDevices(
        [
          { id: 'a', tokenHash: 'x' },
          { id: 'b', tokenHash: 'y' },
        ],
        [{ id: 'b', tokenHash: 'y' }],
      ),
    ).toEqual(['a']);
  });

  it('parses the bearer header', () => {
    const token = randomB64url(32);
    expect(deviceFromHeader(`Bearer device_1234.${token}`)).toEqual({
      deviceId: 'device_1234',
      token,
    });
    expect(deviceFromHeader('Bearer nope')).toBeNull();
  });

  it('calls the till offline after six minutes of silence', () => {
    const now = Date.parse('2026-12-16T10:10:00Z');
    expect(
      tillOnline({ ...EMPTY_META, lastSeenAt: '2026-12-16T10:05:00Z' }, now),
    ).toBe(true);
    expect(
      tillOnline({ ...EMPTY_META, lastSeenAt: '2026-12-16T10:03:00Z' }, now),
    ).toBe(false);
    expect(tillOnline(EMPTY_META, now)).toBe(false);
  });
});

describe('room for another live socket', () => {
  const NOW = 1_000_000;
  const waiting = (n: number, agoMs = 1000): SocketTag[] =>
    Array.from({ length: n }, (_, i) => ({
      deviceId: null,
      openedMs: NOW - agoMs + i,
    }));
  const paired = (n: number): SocketTag[] =>
    Array.from({ length: n }, (_, i) => ({ deviceId: `device_${i}` }));

  it('lets a device in however many strangers are waiting', () => {
    const open = [...paired(3), ...waiting(MAX_WAITING_SOCKETS + 30)];
    const room = roomForSocket(open, NOW);
    expect(room.full).toBe(false);
    // The oldest strangers go; the paired devices stay.
    expect(room.close).toHaveLength(31);
    expect(Math.min(...room.close)).toBe(3);
    expect(room.close).toContain(3);
    expect(room.close).not.toContain(open.length - 1);
  });

  it('closes sockets that never said who they are', () => {
    const open = [...waiting(2, SOCKET_AUTH_MS + 5000), ...waiting(1), null];
    expect(roomForSocket(open, NOW).close.sort()).toEqual([0, 1, 3]);
    expect(roomForSocket(waiting(3), NOW).close).toEqual([]);
  });

  it('is full only of paired devices', () => {
    expect(roomForSocket(paired(MAX_DEVICE_SOCKETS), NOW).full).toBe(true);
    expect(roomForSocket(paired(MAX_DEVICE_SOCKETS - 1), NOW)).toEqual({
      full: false,
      close: [],
    });
  });
});

describe('reading a push', () => {
  const push = (body: BodyInit, headers?: Record<string, string>) =>
    new Request('https://relay/v1/till/push', {
      method: 'POST',
      body,
      headers,
      duplex: 'half',
    } as RequestInit);

  it('reads a body within the limit, however it is sent', async () => {
    expect(await readTextUpTo(push('{"a":"é"}'), 100)).toBe('{"a":"é"}');
    expect(await readTextUpTo(new Request('https://relay/'), 100)).toBe('');
  });

  it('counts bytes, not letters', async () => {
    expect(await readTextUpTo(push('ééé'), 5)).toBeNull();
    expect(await readTextUpTo(push('ééé'), 6)).toBe('ééé');
  });

  it('stops reading at the limit when no size was given', async () => {
    let sent = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        sent += 1024;
        c.enqueue(new Uint8Array(1024));
      },
    });
    expect(await readTextUpTo(push(endless), 10 * 1024)).toBeNull();
    expect(sent).toBeLessThan(20 * 1024);
  });
});
