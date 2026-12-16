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
  MIN_PUSH_INTERVAL_MS,
  checkPushBody,
  deviceAllowed,
  deviceFromHeader,
  pushVerdict,
  removedDevices,
  tillOnline,
} from './relayState';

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
    if (r.ok) expect(r.body.devices[0]).toEqual({ id: d.id, tokenHash: d.tokenHash });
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
    expect(pushVerdict(meta, { ...body, seq: 50 }, later)).toEqual({ ok: true });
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
    expect(tillOnline({ ...EMPTY_META, lastSeenAt: '2026-12-16T10:05:00Z' }, now)).toBe(true);
    expect(tillOnline({ ...EMPTY_META, lastSeenAt: '2026-12-16T10:03:00Z' }, now)).toBe(false);
    expect(tillOnline(EMPTY_META, now)).toBe(false);
  });
});
