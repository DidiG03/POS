import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ orders: [] as any[], query: null as any }));
vi.mock('@db/client', () => ({
  prisma: {
    order: {
      findMany: async (query: any) => {
        db.query = query;
        return db.orders.slice(0, query.take);
      },
    },
  },
}));
vi.mock('./core', () => ({
  coreServices: { readSettings: async () => ({}) },
}));
const served = vi.hoisted(() => ({ by: new Map<number, number>() }));
vi.mock('./paidAnalytics', () => ({
  servingWaiterByOrderToday: async () => served.by,
}));

import { listMyPaidTickets } from './staffReports';

const NOW = Date.parse('2026-12-24T20:00:00Z');
/** Sale `id`, one an hour, the highest id the newest. */
const sale = (id: number, newest: number) => ({
  id,
  userId: 7,
  area: 'Salla',
  tableLabel: `T${id % 9}`,
  total: 100 * id,
  status: 'PAID',
  closedAt: new Date(NOW - (newest - id) * 3600_000),
  createdAt: new Date(NOW - (newest - id) * 3600_000),
  items: [{ name: 'Espresso', qty: 1, unitPrice: 100 * id }],
  payments: [{ method: 'CASH', metaJson: { kind: 'PAYMENT' } }],
});

describe("a waiter's paid tickets", () => {
  beforeEach(() => {
    served.by = new Map();
    db.orders = Array.from({ length: 300 }, (_, i) => sale(300 - i, 300));
  });

  it('starts with the sale just taken', async () => {
    // It read the newest 120, then kept the oldest 40 of those: "Paid
    // today" was empty for anyone with a few days of sales.
    const list = await listMyPaidTickets(7, '', 40);
    expect(db.query.orderBy).toEqual([{ closedAt: 'desc' }, { id: 'desc' }]);
    expect(list.map((t) => t.orderId)).toEqual(
      Array.from({ length: 40 }, (_, i) => 300 - i),
    );
    expect(list[0]).toMatchObject({ total: 30_000, tableLabel: 'T3' });
  });

  it('finds the newest match when searching', async () => {
    const list = await listMyPaidTickets(7, 't3', 2);
    expect(list.map((t) => t.orderId)).toEqual([300, 291]);
  });

  it('leaves out a table a colleague served', async () => {
    served.by = new Map([[300, 9]]);
    const list = await listMyPaidTickets(7, '', 2);
    expect(list.map((t) => t.orderId)).toEqual([299, 298]);
  });
});
