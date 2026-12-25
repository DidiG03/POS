import { describe, expect, it } from 'vitest';
import {
  isPaidSaleReprintMeta,
  keepCanonicalPaidOrders,
} from './paidSaleDedupe';

describe('paidSaleDedupe', () => {
  it('detects reprint payment meta', () => {
    expect(isPaidSaleReprintMeta({ kind: 'PAYMENT', reprint: true })).toBe(
      true,
    );
    expect(isPaidSaleReprintMeta({ kind: 'PAYMENT' })).toBe(false);
  });

  it('drops reprint Orders and keeps the fiscalized settlement', () => {
    const rows = [
      {
        id: 80,
        userId: 2,
        area: 'Salla',
        tableLabel: 'T7',
        total: 600,
        closedAt: 1790090419112,
        payments: [
          {
            metaJson: { kind: 'PAYMENT', reprint: true },
            fiscalNslf: null,
            fiscalNivf: null,
          },
        ],
      },
      {
        id: 79,
        userId: 2,
        area: 'Salla',
        tableLabel: 'T7',
        total: 600,
        closedAt: 1790090419112,
        payments: [
          {
            metaJson: { kind: 'PAYMENT' },
            fiscalNslf: 'ABC',
            fiscalNivf: 'def',
          },
        ],
      },
      {
        id: 81,
        userId: 2,
        area: 'Salla',
        tableLabel: 'T7',
        total: 1500,
        closedAt: 1790092739090,
        payments: [{ metaJson: { kind: 'PAYMENT' } }],
      },
    ];
    const kept = keepCanonicalPaidOrders(rows);
    expect(kept.map((r) => r.id)).toEqual([79, 81]);
  });

  it('keeps one row of a double-write, in the order it was given', () => {
    const sale = (id: number, closedAt: number, fiscalNslf?: string) => ({
      id,
      userId: 2,
      area: 'Salla',
      tableLabel: 'T7',
      total: 600,
      closedAt,
      payments: [{ metaJson: { kind: 'PAYMENT' }, fiscalNslf }],
    });
    const newestFirst = [
      sale(9, 5000),
      sale(8, 4000),
      sale(7, 4000, 'ABC'),
      sale(6, 3000),
      sale(5, 3000),
      sale(4, 2000, 'DEF'),
    ];
    expect(keepCanonicalPaidOrders(newestFirst).map((r) => r.id)).toEqual([
      9, 7, 5, 4,
    ]);
    expect(
      keepCanonicalPaidOrders([...newestFirst].reverse()).map((r) => r.id),
    ).toEqual([4, 5, 7, 9]);
  });
});
