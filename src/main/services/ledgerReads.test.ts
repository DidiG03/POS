/**
 * The reader behind every report, on a real SQLite: once with the plain
 * ledger's INTEGER ms dates and once with the encrypted ledger's TEXT dates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type Client, type InValue } from '@libsql/client';

const db = vi.hoisted(() => ({ client: null as any }));

vi.mock('@db/client', () => ({
  prisma: {
    $queryRawUnsafe: async (sql: string, ...args: unknown[]) =>
      (await db.client.execute({ sql, args: args as InValue[] })).rows,
  },
}));

import { adapterDateTimeText } from '@db/datetimeText';
import {
  readInTurn,
  readSaleHeads,
  readSaleLines,
  readSettledSaleHeads,
  readTicketHeads,
} from './ledgerReads';

const DAY = 86_400_000;
const NOON = Date.parse('2026-10-20T12:00:00.000Z');
const TODAY = { startMs: NOON - DAY / 2, endMs: NOON + DAY / 2 - 1 };

let client: Client;
beforeEach(async () => {
  client = createClient({ url: ':memory:' });
  db.client = client;
  await client.executeMultiple(`
    CREATE TABLE "TicketLog" ("id" INTEGER PRIMARY KEY, "userId" INTEGER, "area" TEXT, "tableLabel" TEXT,
      "itemsJson" JSONB, "note" TEXT, "createdAt" DATETIME, "sessionKey" TEXT);
    CREATE TABLE "Order" ("id" INTEGER PRIMARY KEY, "status" TEXT, "userId" INTEGER, "area" TEXT,
      "tableLabel" TEXT, "covers" INTEGER, "closedAt" DATETIME, "createdAt" DATETIME,
      "subtotal" DECIMAL, "vatAmount" DECIMAL, "serviceChargeAmount" DECIMAL, "discountAmount" DECIMAL,
      "total" DECIMAL);
    CREATE TABLE "OrderItem" ("id" INTEGER PRIMARY KEY, "orderId" INTEGER, "name" TEXT, "qty" DECIMAL,
      "unitPrice" DECIMAL, "categoryName" TEXT, "sortOrder" INTEGER, "voidedAt" DATETIME);
    CREATE TABLE "Payment" ("id" INTEGER PRIMARY KEY, "orderId" INTEGER, "method" TEXT, "createdAt" DATETIME,
      "fiscalNslf" TEXT, "fiscalNivf" TEXT, "metaJson" JSONB);
  `);
});
afterEach(() => client.close());

async function insert(table: string, row: Record<string, InValue>) {
  const names = Object.keys(row);
  await client.execute({
    sql: `INSERT INTO "${table}" (${names.map((n) => `"${n}"`).join(', ')})
          VALUES (${names.map(() => '?').join(', ')})`,
    args: Object.values(row),
  });
}

describe.each(['integer', 'text'] as const)('with %s dates', (mode) => {
  const stored = (ms: number): InValue =>
    mode === 'integer' ? ms : adapterDateTimeText(new Date(ms));

  const ticket = (id: number, ms: number, more: Record<string, InValue> = {}) =>
    insert('TicketLog', {
      id,
      userId: 7,
      area: 'Salla',
      tableLabel: 'T1',
      itemsJson: '[{"sku":"a"}]',
      createdAt: stored(ms),
      sessionKey: `Salla\u001fT1\u001f${id}`,
      ...more,
    });

  const sale = async (
    id: number,
    more: Record<string, InValue> = {},
    payment: Record<string, InValue> = {},
  ) => {
    await insert('Order', {
      id,
      status: 'PAID',
      userId: 7,
      area: 'Salla',
      tableLabel: 'T1',
      covers: 2,
      closedAt: stored(NOON),
      createdAt: stored(NOON),
      subtotal: 1000,
      vatAmount: 200,
      total: 1200.5,
      ...more,
    });
    await insert('Payment', {
      orderId: id,
      method: 'CASH',
      createdAt: stored(NOON),
      metaJson: '{}',
      ...payment,
    });
  };

  it('reads the snapshots in range, oldest first', async () => {
    await ticket(4, NOON);
    await ticket(2, NOON - DAY);
    await ticket(3, TODAY.startMs);
    await ticket(5, TODAY.endMs);
    await ticket(6, NOON + DAY);
    const heads = await readTicketHeads(TODAY);
    expect(heads.map((h) => h.id)).toEqual([3, 4, 5]);
    expect(heads[1]).toEqual({
      id: 4,
      userId: 7,
      area: 'Salla',
      tableLabel: 'T1',
      note: null,
      sessionKey: 'Salla\u001fT1\u001f4',
      createdAt: new Date(NOON),
      itemsJson: null,
      hasVoids: false,
    });
  });

  it('keeps an early key whole past its zero bytes', async () => {
    await client.execute({
      sql: `INSERT INTO "TicketLog" VALUES
        (1, 7, 'Salla', 'T1', '[]', NULL, ?, 'Salla' || char(0) || 'T1' || char(0) || 'x')`,
      args: [stored(NOON)],
    });
    const [head] = await readTicketHeads(TODAY);
    expect(head.sessionKey).toBe('Salla\u0000T1\u0000x');
    expect(head.itemsJson).toBeNull();
  });

  it('brings the dishes only where the key cannot tell sittings apart', async () => {
    await ticket(1, NOON, { sessionKey: null });
    await ticket(2, NOON, { sessionKey: ' Salla ' });
    await ticket(3, NOON);
    const heads = await readTicketHeads(TODAY);
    expect(heads.map((h) => h.itemsJson)).toEqual([
      '[{"sku":"a"}]',
      '[{"sku":"a"}]',
      null,
    ]);
  });

  it('marks snapshots that hold a voided line, however often encoded', async () => {
    const items = [{ sku: 'a', voided: true }];
    await ticket(1, NOON, { itemsJson: JSON.stringify(items) });
    await ticket(2, NOON, {
      itemsJson: JSON.stringify(JSON.stringify(items)),
    });
    await ticket(3, NOON, { itemsJson: '[{"sku":"a","voided":false}]' });
    const heads = await readTicketHeads(TODAY);
    expect(heads.map((h) => h.hasVoids)).toEqual([true, true, false]);
  });

  it('without a range reads the newest', async () => {
    await ticket(1, NOON - 900 * DAY);
    await ticket(2, NOON);
    expect((await readTicketHeads({})).map((h) => h.id)).toEqual([1, 2]);
  });

  it('reads a sale with the payment marks the reports need', async () => {
    const splits = [{ method: 'CASH', amount: 1.5 }];
    await sale(
      1,
      {},
      {
        method: 'MIXED',
        fiscalNivf: 'n-1',
        metaJson: JSON.stringify({
          kind: 'payment',
          reprint: true,
          closeTable: false,
          splits,
          receipt: 'long',
        }),
      },
    );
    expect(await readSaleHeads('o."id" = ?', [1])).toEqual([
      {
        id: 1,
        status: 'PAID',
        userId: 7,
        area: 'Salla',
        tableLabel: 'T1',
        covers: 2,
        closedAt: new Date(NOON),
        createdAt: new Date(NOON),
        subtotal: 1000,
        vatAmount: 200,
        serviceChargeAmount: 0,
        discountAmount: 0,
        total: 1200.5,
        payments: [
          {
            method: 'MIXED',
            fiscalNslf: null,
            fiscalNivf: 'n-1',
            metaJson: {
              kind: 'payment',
              reprint: true,
              closeTable: false,
              splits,
            },
          },
        ],
      },
    ]);
  });

  it('reads a sale whose payment details are unreadable', async () => {
    await sale(1, {}, { metaJson: '{oops' });
    const [head] = await readSaleHeads('o."id" = ?', [1]);
    expect(head.payments[0].method).toBe('CASH');
    expect(head.payments[0].metaJson.reprint).toBeUndefined();
  });

  it('finds settled sales by when they closed, or began if they never did', async () => {
    await sale(1);
    await sale(2, { status: 'VOID' });
    await sale(3, { status: 'OPEN' });
    await sale(4, { closedAt: stored(NOON - 2 * DAY) });
    await sale(5, { closedAt: null });
    await sale(6, { closedAt: null, createdAt: stored(NOON - 2 * DAY) });
    const ids = async (range: Parameters<typeof readSettledSaleHeads>[0]) =>
      (await readSettledSaleHeads(range)).map((s) => s.id).sort();
    expect(await ids(TODAY)).toEqual([1, 2, 5]);
    expect(await ids({})).toEqual([1, 2, 4, 5, 6]);
  });

  it('gives each sale its own live dishes in menu order', async () => {
    const line = (id: number, orderId: number, sortOrder: number, more = {}) =>
      insert('OrderItem', {
        id,
        orderId,
        sortOrder,
        name: `dish ${id}`,
        qty: 1.5,
        unitPrice: 100,
        categoryName: null,
        ...more,
      });
    await sale(1);
    await sale(2);
    await line(1, 2, 1);
    await line(2, 1, 2);
    await line(3, 2, 0);
    await line(4, 1, 1, { categoryName: 'Pica' });
    await line(5, 1, 0, { voidedAt: stored(NOON) });
    const lines = await readSaleLines('o."status" = ?', ['PAID']);
    expect([...lines.keys()]).toEqual([1, 2]);
    expect(lines.get(1)).toEqual([
      { name: 'dish 4', qty: 1.5, unitPrice: 100, categoryName: 'Pica' },
      { name: 'dish 2', qty: 1.5, unitPrice: 100, categoryName: null },
    ]);
    expect(lines.get(2)!.map((l) => l.name)).toEqual(['dish 3', 'dish 1']);
  });
});

it('lets waiting work run between two pieces', async () => {
  const log: string[] = [];
  setImmediate(() => log.push('a phone asks for the floor'));
  await readInTurn([1, 2], async (piece) => {
    log.push(`piece ${piece}`);
    return [piece];
  });
  expect(log).toEqual(['piece 1', 'a phone asks for the floor', 'piece 2']);
});
