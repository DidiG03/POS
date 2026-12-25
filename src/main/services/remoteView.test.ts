import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  REMOTE_HEARTBEAT_MS,
  bytesToB64url,
  hashDeviceToken,
  openJson,
  sealAad,
  type RemotePushBody,
} from '@shared/remoteView';

const store = new Map<string, unknown>();
let licenseKey: string | null = null;

vi.mock('electron', () => ({
  app: { isPackaged: true, isReady: () => false, getPath: () => '/tmp' },
  net: {},
}));
vi.mock('@db/client', () => ({
  prisma: {
    syncState: {
      findUnique: async ({ where }: any) =>
        store.has(where.key) ? { valueJson: store.get(where.key) } : null,
      upsert: async ({ where, create }: any) => {
        store.set(where.key, JSON.parse(JSON.stringify(create.valueJson)));
      },
    },
    user: { findMany: async () => [{ id: 1, displayName: 'Ana' }] },
    dayShift: { findMany: async () => [] },
  },
}));
vi.mock('./core', () => ({
  coreServices: {
    readSettings: async () => ({ restaurantName: 'Bar Blu', currency: 'ALL' }),
  },
}));
vi.mock('./license', () => ({
  readStoredLicense: () => (licenseKey ? { key: licenseKey } : null),
}));
let bills = 3;
vi.mock('./paidAnalytics', () => ({
  fetchPaidSales: async () =>
    Array.from({ length: bills }, () => ({
      subtotal: 10,
      vatAmount: 2,
      total: 12,
      closeTable: true,
    })),
  sumPaidRevenue: (sales: any[]) => ({
    revenueNet: sales.length * 10,
    revenueVat: sales.length * 2,
    revenueGross: sales.length * 12,
  }),
}));
vi.mock('./floorSnapshot', () => ({
  getFloorSnapshot: async () => ({ tables: [] }),
}));
vi.mock('./billEvents', () => ({ listBillEvents: async () => [] }));
vi.mock('./security', () => ({ logSecurityEvent: vi.fn() }));
vi.mock('./tillHealthRead', () => ({
  readTillHealth: async () => ({ warnings: [] }),
}));
vi.mock('./statusLightsRead', () => ({
  readStatusLights: async () => ({ lights: [] }),
}));

const rv = await import('./remoteView');

function license(cid: string) {
  const body = bytesToB64url(
    new TextEncoder().encode(JSON.stringify({ v: 2, cid, em: 'a@b.c' })),
  );
  return `POS1.${body}.mac`;
}

let pushes: Array<{ url: string; auth: string; body: RemotePushBody }> = [];
let relayStatus = 200;

beforeEach(() => {
  // requestRemotePush() schedules ticks; the tests drive ticks themselves.
  vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
  vi.clearAllTimers();
  store.clear();
  pushes = [];
  relayStatus = 200;
  bills = 3;
  licenseKey = license('cus_test');
  process.env.POS_REMOTE_URL = 'https://relay.test';
  rv.resetRemoteViewForTests();
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    pushes.push({
      url,
      auth: init.headers.authorization,
      body: JSON.parse(init.body),
    });
    return new Response(JSON.stringify({ ok: true }), { status: relayStatus });
  });
});

afterEach(() => {
  vi.useRealTimers();
});

const T0 = Date.parse('2026-12-16T12:00:00Z');

describe('remote view pusher', () => {
  it('sends nothing until a device is paired', async () => {
    await rv.remoteTick(T0);
    expect(pushes).toHaveLength(0);
    const s = await rv.getRemoteViewStatus();
    expect(s).toMatchObject({
      configured: true,
      licensed: true,
      enabled: false,
    });
  });

  it('refuses to pair without a relay or a licence', async () => {
    delete process.env.POS_REMOTE_URL;
    expect(
      (
        await rv.pairRemoteDevice({
          deviceName: 'x',
          actorUserId: 1,
          actorName: 'A',
        })
      ).ok,
    ).toBe(false);
    process.env.POS_REMOTE_URL = 'https://relay.test';
    licenseKey = null;
    expect(
      (
        await rv.pairRemoteDevice({
          deviceName: 'x',
          actorUserId: 1,
          actorName: 'A',
        })
      ).ok,
    ).toBe(false);
  });

  it('pairs, then pushes a snapshot only the device can open', async () => {
    const r = await rv.pairRemoteDevice({
      deviceName: 'Owner iPhone',
      actorUserId: 1,
      actorName: 'Boss',
    });
    if (!r.ok) throw new Error(r.error);
    const p = r.pairing;
    expect(p.venueId).toBe(await rv.remoteVenueId());
    expect(p.relayUrl).toBe('https://relay.test');

    await rv.remoteTick(T0);
    expect(pushes).toHaveLength(1);
    const push = pushes[0];
    expect(push.url).toBe('https://relay.test/v1/till/push');
    expect(push.auth).toBe(`License ${licenseKey}`);
    expect(push.body.devices).toEqual([
      { id: p.deviceId, tokenHash: await hashDeviceToken(p.token) },
    ]);
    // The relay never gets the token or the key.
    expect(JSON.stringify(push.body)).not.toContain(p.token);
    expect(JSON.stringify(push.body)).not.toContain(p.key);
    const snap: any = await openJson(
      p.key,
      push.body.payloads![p.deviceId],
      sealAad(p.venueId, p.deviceId),
    );
    expect(snap).toMatchObject({ venueName: 'Bar Blu', currency: 'ALL' });
    expect(snap.sales.orders).toBe(3);
  });

  it('stays quiet when nothing changed, then sends a heartbeat', async () => {
    await rv.pairRemoteDevice({
      deviceName: 'd',
      actorUserId: 1,
      actorName: null,
    });
    await rv.remoteTick(T0);
    await rv.remoteTick(T0 + 60_000);
    expect(pushes).toHaveLength(1);
    await rv.remoteTick(T0 + REMOTE_HEARTBEAT_MS);
    expect(pushes).toHaveLength(2);
    expect(pushes[1].body.payloads).toBeUndefined();
    bills = 4;
    await rv.remoteTick(T0 + REMOTE_HEARTBEAT_MS + 60_000);
    expect(pushes).toHaveLength(3);
    expect(pushes[2].body.payloads).toBeDefined();
  });

  it('revoking drops the device from the next push', async () => {
    const a = await rv.pairRemoteDevice({
      deviceName: 'a',
      actorUserId: 1,
      actorName: null,
    });
    const b = await rv.pairRemoteDevice({
      deviceName: 'b',
      actorUserId: 1,
      actorName: null,
    });
    if (!a.ok || !b.ok) throw new Error('pair failed');
    await rv.remoteTick(T0);
    await rv.revokeRemoteDevice(a.pairing.deviceId, 1);
    await rv.remoteTick(T0 + 15_000);
    const last = pushes[pushes.length - 1].body;
    expect(last.devices.map((d) => d.id)).toEqual([b.pairing.deviceId]);
    expect(Object.keys(last.payloads ?? {})).toEqual([b.pairing.deviceId]);
  });

  it('switching off tells the relay to forget every device, once', async () => {
    await rv.pairRemoteDevice({
      deviceName: 'a',
      actorUserId: 1,
      actorName: null,
    });
    await rv.remoteTick(T0);
    await rv.setRemoteViewEnabled(false, { userId: 1, name: null });
    await rv.remoteTick(T0 + 15_000);
    expect(pushes[pushes.length - 1].body.devices).toEqual([]);
    const n = pushes.length;
    await rv.remoteTick(T0 + REMOTE_HEARTBEAT_MS * 3);
    expect(pushes).toHaveLength(n);
  });

  it('tells the relay about a removed device after a restart', async () => {
    const a = await rv.pairRemoteDevice({
      deviceName: 'a',
      actorUserId: 1,
      actorName: null,
    });
    if (!a.ok) throw new Error('pair failed');
    await rv.remoteTick(T0);
    // The internet is down when the phone is removed, then the till restarts.
    relayStatus = 503;
    await rv.revokeRemoteDevice(a.pairing.deviceId, 1);
    await rv.remoteTick(T0 + 15_000);
    rv.resetRemoteViewForTests();
    relayStatus = 200;
    await rv.remoteTick(T0 + 120_000);
    expect(pushes[pushes.length - 1].body.devices).toEqual([]);
    // Once it knows, the till is quiet again.
    const n = pushes.length;
    await rv.remoteTick(T0 + 240_000);
    expect(pushes).toHaveLength(n);
  });

  it('keeps both devices when two are paired at the same moment', async () => {
    const pair = (deviceName: string) =>
      rv.pairRemoteDevice({ deviceName, actorUserId: 1, actorName: null });
    await Promise.all([pair('a'), pair('b')]);
    const { devices } = await rv.getRemoteViewStatus();
    expect(devices.map((d) => d.name).sort()).toEqual(['a', 'b']);
  });

  it('gives up on a relay that never answers, and tries again', async () => {
    await rv.pairRemoteDevice({
      deviceName: 'a',
      actorUserId: 1,
      actorName: null,
    });
    let asked = 0;
    vi.stubGlobal('fetch', (_url: string, init: any) => {
      asked += 1;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () =>
          reject(new Error('The operation was aborted')),
        );
      });
    });
    const tick = rv.remoteTick(T0);
    await vi.waitFor(() => expect(asked).toBe(1));
    vi.advanceTimersByTime(rv.RELAY_TIMEOUT_MS);
    await tick;
    expect((await rv.getRemoteViewStatus()).online).toBe(false);
    const again = rv.remoteTick(T0 + 61_000);
    await vi.waitFor(() => expect(asked).toBe(2));
    vi.advanceTimersByTime(rv.RELAY_TIMEOUT_MS);
    await again;
  });

  it('backs off while the relay is failing and reports the error', async () => {
    await rv.pairRemoteDevice({
      deviceName: 'a',
      actorUserId: 1,
      actorName: null,
    });
    relayStatus = 500;
    await rv.remoteTick(T0);
    expect(pushes).toHaveLength(1);
    await rv.remoteTick(T0 + 30_000);
    expect(pushes).toHaveLength(1);
    const s = await rv.getRemoteViewStatus();
    expect(s.online).toBe(false);
    expect(s.lastError).toContain('relay 500');
    relayStatus = 200;
    await rv.remoteTick(T0 + 61_000);
    expect(pushes).toHaveLength(2);
    expect((await rv.getRemoteViewStatus()).lastError).toBeNull();
  });
});
