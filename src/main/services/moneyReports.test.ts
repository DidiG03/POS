/**
 * What every report that adds up money has to get right, on real SQLite and
 * with sales written by the real ledger: the Z report, the owner's overview
 * and review, the staff table, a waiter's own list and the clock-out slip.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const { dir } = vi.hoisted(() => {
  const tmp = require('node:fs').mkdtempSync(
    require('node:path').join(require('node:os').tmpdir(), 'on-the-house-'),
  ) as string;
  process.env.DATABASE_URL = `file:${tmp}/pos.db`;
  return { dir: tmp };
});
vi.mock('./realtime', () => ({
  broadcastTableStatusChanged: () => undefined,
  broadcastTicketsChanged: () => undefined,
}));

import { prisma } from '@db/client';
import { listAdminTicketCounts, listAdminTicketsByUser } from './adminTickets';
import { coreServices } from './core';
import { runPendingMigrations } from './migrator';
import {
  fetchPaidSales,
  getAdminReview,
  sumPaidRevenue,
} from './paidAnalytics';
import { writeSettledSale } from './salesLedger';
import { computeShiftPaidTotals } from './shiftSummary';
import { listMyPaidTickets } from './staffReports';
import { computeZReport } from './zReport';

const from = new Date(Date.now() - 60 * 60_000);
const to = new Date(Date.now() + 60 * 60_000);
const range = { startIso: from.toISOString(), endIso: to.toISOString() };
let waiter = 0;

async function pay(table: string, price: number, discountAmount: number) {
  await writeSettledSale(prisma as any, {
    payload: {
      area: 'Salla',
      tableLabel: table,
      items: [{ sku: 'ST', name: 'Steak', qty: 1, unitPrice: price }],
      meta: {
        kind: 'PAYMENT',
        method: 'CASH',
        userId: waiter,
        totalAfter: price - discountAmount,
        discountAmount,
        discountType: discountAmount ? 'PERCENT' : undefined,
      },
    },
    settings: await coreServices.readSettings(),
    idempotencyKey: `pay-${table}`,
  });
}

beforeAll(async () => {
  const res = await runPendingMigrations(
    path.join(__dirname, '..', '..', '..', 'prisma', 'migrations'),
  );
  expect(res.failed, JSON.stringify(res.failed)).toBeNull();
  waiter = (
    await prisma.user.create({
      data: { displayName: 'Ana', role: 'WAITER', pinHash: 'x' },
    })
  ).id;
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect().catch(() => undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

// Its row holds 0, which the reports read as "no total stored": they counted
// the dishes at full price, and the Z report expected cash nobody had paid.
describe.each([
  ['with VAT on', true],
  ['with VAT off', false],
])('a bill on the house, %s', (_, vat) => {
  beforeAll(async () => {
    await prisma.payment.deleteMany();
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await prisma.ticketLog.deleteMany();
    await prisma.syncState.upsert({
      where: { key: 'settings' },
      create: {
        key: 'settings',
        valueJson: { fiscal: { enabled: vat }, defaultVatRate: 0.2 } as any,
      },
      update: {
        valueJson: { fiscal: { enabled: vat }, defaultVatRate: 0.2 } as any,
      },
    });
    coreServices.invalidateSettingsCache();
    // The kitchen ticket of T2 lists more than the bill that was given away.
    await prisma.ticketLog.create({
      data: {
        userId: waiter,
        area: 'Salla',
        tableLabel: 'T2',
        createdAt: new Date(Date.now() - 20 * 60_000),
        sessionKey: 'sitting-T2',
        itemsJson: [
          { name: 'Steak', qty: 1, unitPrice: 5000 },
          { name: 'Wine', qty: 1, unitPrice: 3600 },
        ],
      } as any,
    });
    await pay('T1', 1200, 0);
    await pay('T2', 5000, 5000);
    await pay('T3', 1000, 100);
  });

  const taken = 1200 + 900;

  it('puts no money into the Z report', async () => {
    const z = await computeZReport({ from, to });
    expect(z.sales).toMatchObject({
      count: 3,
      gross: taken,
      vat: vat ? 350 : 0,
    });
    expect(z.cash.sales).toBe(taken);
    expect(z.byMethod.map((m) => [m.method, m.amount])).toEqual([
      ['CASH', taken],
    ]);
  });

  it("puts none into the owner's overview and review", async () => {
    const sales = await fetchPaidSales({ from, to });
    expect(sumPaidRevenue(sales, { vatEnabled: vat }).revenueGross).toBe(taken);
    const review = await getAdminReview({
      currentStartIso: range.startIso,
      currentEndIso: range.endIso,
      granularity: 'day',
    } as any);
    expect(review.current.revenueGross).toBe(taken);
    expect(review.byMethod.map((m) => [m.method, m.revenue])).toEqual([
      ['CASH', taken],
      ['CARD', 0],
      ['MIXED', 0],
    ]);
  });

  it('puts none into the staff table or the waiter’s own list', async () => {
    const [ana] = await listAdminTicketCounts(range);
    expect([ana.paid, ana.total]).toEqual([3, taken]);
    const list = await listAdminTicketsByUser({ userId: waiter, ...range });
    expect(list.map((t: any) => [t.tableLabel, t.sale?.total]).sort()).toEqual([
      ['T1', 1200],
      ['T2', 0],
      ['T3', 900],
    ]);
    const mine = await listMyPaidTickets(waiter, '', 10);
    expect(mine.map((t: any) => [t.tableLabel, t.total]).sort()).toEqual([
      ['T1', 1200],
      ['T2', 0],
      ['T3', 900],
    ]);
  });

  // The ticket list showed the VAT of the dishes at full price.
  it('shows the VAT of what the guest paid on every list', async () => {
    const list = await listAdminTicketsByUser({ userId: waiter, ...range });
    const byTable = Object.fromEntries(
      list.map((t: any) => [t.tableLabel, [t.subtotal, t.vat]]),
    );
    expect(byTable).toEqual({
      T1: vat ? [1000, 200] : [1200, 0],
      T2: [0, 0],
      T3: vat ? [750, 150] : [900, 0],
    });
    expect(
      list.find((t: any) => t.tableLabel === 'T3')?.sale?.discountAmount,
    ).toBe(100);
    const mine = await listMyPaidTickets(waiter, '', 10);
    expect(
      Object.fromEntries(mine.map((t: any) => [t.tableLabel, t.vat])),
    ).toEqual({ T1: vat ? 200 : 0, T2: 0, T3: vat ? 150 : 0 });
  });
});

// They used to answer 0, and a Z report was numbered and kept that way.
describe('sales that cannot be read', () => {
  beforeAll(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await prisma.$executeRawUnsafe('ALTER TABLE "Order" RENAME TO "Lost"');
  });
  afterAll(async () => {
    await prisma.$executeRawUnsafe('ALTER TABLE "Lost" RENAME TO "Order"');
    vi.restoreAllMocks();
  });

  it.each([
    ['the Z report', () => computeZReport({ from, to })],
    ['the overview', () => fetchPaidSales({ from, to })],
    ['the staff table', () => listAdminTicketCounts(range)],
    [
      "a waiter's tickets",
      () => listAdminTicketsByUser({ userId: waiter, ...range }),
    ],
    [
      'the clock-out slip',
      () =>
        computeShiftPaidTotals({
          userId: waiter,
          openedAt: from,
          closedAt: to,
        }),
    ],
  ])('are an error in %s', async (_name, read) => {
    await expect(read()).rejects.toThrow();
  });
});
