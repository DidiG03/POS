import { describe, expect, it } from 'vitest';
import {
  buildRemoteSnapshot,
  snapshotFingerprint,
  type SnapshotInputs,
} from './remoteViewSnapshot';

function inputs(over: Partial<SnapshotInputs> = {}): SnapshotInputs {
  return {
    nowIso: '2026-12-16T20:00:00.000Z',
    venueName: ' Bar Blu ',
    currency: 'ALL',
    tillVersion: '0.2.118',
    vatEnabled: true,
    revenue: { revenueNet: 1000.004, revenueVat: 200, revenueGross: 1200.004 },
    settledBills: 7,
    tables: [
      {
        area: 'Terrace',
        label: 'T1',
        total: 30,
        openedAt: '2026-12-16T19:00:00Z',
        userId: 2,
        covers: 2,
      },
      {
        area: 'Inside',
        label: '4',
        total: 85.5,
        openedAt: null,
        userId: 9,
        covers: null,
        billPrintedAt: '2026-12-16T19:55:00Z',
      },
    ],
    userNames: new Map([[2, 'Ana']]),
    shifts: [
      {
        name: 'Ana',
        role: 'WAITER',
        openedAt: new Date('2026-12-16T16:00:00Z'),
      },
    ],
    billEvents: [
      {
        id: 1,
        kind: 'BILL_PRINTED',
        area: 'Inside',
        tableLabel: '4',
        actorName: 'Ana',
        approverName: null,
        amount: null,
        reason: null,
        createdAt: '2026-12-16T19:55:00Z',
      },
      {
        id: 2,
        kind: 'VOID_ITEM',
        area: 'Inside',
        tableLabel: '4',
        actorName: 'Ana',
        approverName: 'Boss',
        amount: 6,
        reason: 'Wrong order',
        createdAt: '2026-12-16T19:40:00Z',
      },
    ],
    healthWarnings: [
      { kind: 'backup', level: 'warn', message: 'No backup for 8 days' },
    ],
    lights: [
      { key: 'fiscal', level: 'green', message: 'Fiskalizimi OK' },
      { key: 'printers', level: 'off', message: 'No printers' },
      { key: 'lan', level: 'red', message: 'Phones cannot reach the till' },
    ],
    ...over,
  };
}

describe('buildRemoteSnapshot', () => {
  it('summarises the venue with money rounded', () => {
    const s = buildRemoteSnapshot(inputs());
    expect(s.venueName).toBe('Bar Blu');
    expect(s.sales).toEqual({ net: 1000, vat: 200, gross: 1200, orders: 7 });
    expect(s.openTablesTotal).toBe(115.5);
  });

  it('lists the largest open bill first, with the waiter name', () => {
    const s = buildRemoteSnapshot(inputs());
    expect(s.openTables.map((t) => t.label)).toEqual(['4', 'T1']);
    expect(s.openTables[0]).toMatchObject({ waiter: null, billPrinted: true });
    expect(s.openTables[1]).toMatchObject({ waiter: 'Ana', covers: 2 });
  });

  it('keeps voids and discounts, not routine bill prints', () => {
    const s = buildRemoteSnapshot(inputs());
    expect(s.alerts).toHaveLength(1);
    expect(s.alerts[0]).toMatchObject({
      kind: 'VOID_ITEM',
      approver: 'Boss',
      amount: 6,
    });
  });

  it('maps lights and drops switched-off ones', () => {
    const s = buildRemoteSnapshot(inputs());
    expect(s.health.map((h) => [h.key, h.level])).toEqual([
      ['fiscal', 'ok'],
      ['lan', 'danger'],
      ['backup', 'warn'],
    ]);
  });

  it('carries no item lines or guest data', () => {
    const json = JSON.stringify(buildRemoteSnapshot(inputs()));
    expect(json).not.toContain('items');
    expect(json).not.toContain('pin');
  });
});

describe('snapshotFingerprint', () => {
  it('ignores the generation time but not the figures', () => {
    const a = buildRemoteSnapshot(inputs());
    const b = buildRemoteSnapshot(
      inputs({ nowIso: '2026-12-16T20:01:00.000Z' }),
    );
    const c = buildRemoteSnapshot(inputs({ settledBills: 8 }));
    expect(snapshotFingerprint(a)).toBe(snapshotFingerprint(b));
    expect(snapshotFingerprint(a)).not.toBe(snapshotFingerprint(c));
  });
});
