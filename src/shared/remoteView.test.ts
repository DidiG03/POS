import { describe, expect, it } from 'vitest';
import {
  REMOTE_VIEW_VERSION,
  b64urlToBytes,
  bytesToB64url,
  hashDeviceToken,
  licenseCustomerId,
  newDeviceKey,
  normalizeRelayUrl,
  openJson,
  parsePairing,
  randomB64url,
  sealAad,
  sealJson,
  venueIdForCustomer,
} from './remoteView';

function fakeLicense(cid: string): string {
  const body = bytesToB64url(
    new TextEncoder().encode(JSON.stringify({ v: 2, cid, em: 'a@b.c' })),
  );
  return `POS1.${body}.signature`;
}

describe('remote view crypto', () => {
  it('round-trips a snapshot for the device it was sealed for', async () => {
    const key = newDeviceKey();
    const aad = sealAad('venue-123456', 'device-abcdef');
    const sealed = await sealJson(key, { sales: 42 }, aad);
    expect(sealed.ct).not.toContain('42');
    await expect(openJson(key, sealed, aad)).resolves.toEqual({ sales: 42 });
  });

  it('refuses another device key or another device id', async () => {
    const key = newDeviceKey();
    const sealed = await sealJson(key, { x: 1 }, sealAad('v-12345678', 'd-1'));
    await expect(
      openJson(newDeviceKey(), sealed, sealAad('v-12345678', 'd-1')),
    ).rejects.toThrow();
    await expect(
      openJson(key, sealed, sealAad('v-12345678', 'd-2')),
    ).rejects.toThrow();
  });

  it('uses a fresh iv every time', async () => {
    const key = newDeviceKey();
    const a = await sealJson(key, 1, 'x');
    const b = await sealJson(key, 1, 'x');
    expect(a.iv).not.toBe(b.iv);
  });

  it('makes 32-byte keys and stable token hashes', async () => {
    expect(b64urlToBytes(newDeviceKey())).toHaveLength(32);
    const t = randomB64url(32);
    expect(await hashDeviceToken(t)).toBe(await hashDeviceToken(t));
    expect(await hashDeviceToken(t)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});

describe('venue identity', () => {
  it('reads the customer id from a licence without the secret', () => {
    expect(licenseCustomerId(fakeLicense('cus_123'))).toBe('cus_123');
    expect(licenseCustomerId('nope')).toBeNull();
    expect(licenseCustomerId('POS1.!!!.x')).toBeNull();
  });

  it('derives the same venue id every time, without the Stripe id in it', async () => {
    const a = await venueIdForCustomer('cus_123');
    expect(a).toBe(await venueIdForCustomer('cus_123'));
    expect(a).not.toBe(await venueIdForCustomer('cus_124'));
    expect(a).not.toContain('cus_');
    expect(a).toHaveLength(26);
  });
});

describe('relay url and pairing checks', () => {
  it('accepts https, and http only on localhost', () => {
    expect(normalizeRelayUrl('https://relay.example.com/')).toBe(
      'https://relay.example.com',
    );
    expect(normalizeRelayUrl('http://localhost:8787')).toBe(
      'http://localhost:8787',
    );
    expect(normalizeRelayUrl('http://relay.example.com')).toBeNull();
    expect(normalizeRelayUrl('')).toBeNull();
    expect(normalizeRelayUrl('javascript:alert(1)')).toBeNull();
  });

  it('drops a stored pairing that is incomplete', () => {
    const good = {
      v: REMOTE_VIEW_VERSION,
      relayUrl: 'https://relay.example.com',
      venueId: 'venue_abcdefgh',
      venueName: 'Bar',
      deviceId: 'device_12345',
      deviceName: 'iPhone',
      token: randomB64url(32),
      key: newDeviceKey(),
      pairedAt: '2026-12-16T10:00:00.000Z',
    };
    expect(parsePairing(good)?.deviceId).toBe('device_12345');
    expect(parsePairing({ ...good, token: 'short' })).toBeNull();
    expect(
      parsePairing({ ...good, relayUrl: 'http://evil.example' }),
    ).toBeNull();
    expect(parsePairing({ ...good, v: 2 })).toBeNull();
  });
});
