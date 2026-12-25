/**
 * The waiter's Orders tab (`listWaiterFloorOrders`) on real SQLite, in a
 * venue where one station never bumps its tickets.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const { dir, floor } = vi.hoisted(() => {
  const tmp = require('node:fs').mkdtempSync(
    require('node:path').join(require('node:os').tmpdir(), 'kds-floor-'),
  ) as string;
  process.env.DATABASE_URL = `file:${tmp}/pos.db`;
  return { dir: tmp, floor: { tables: [] as any[] } };
});
vi.mock('./floorSnapshot', () => ({ getFloorSnapshot: async () => floor }));
vi.mock('./realtime', () => ({ broadcastTicketsChanged: () => undefined }));

import { prisma } from '@db/client';
import { listWaiterFloorOrders } from './kdsList';
import { runPendingMigrations } from './migrator';

const ids: Record<'ana' | 'ben', number> = { ana: 0, ben: 0 };
let orderNo = 0;

async function fire(table: string, userId: number, dish: string, at: number) {
  await (prisma as any).kdsTicket.create({
    data: {
      userId,
      firedAt: new Date(at),
      itemsJson: [{ name: dish, qty: 1, station: 'BAR' }],
      stations: { create: [{ station: 'BAR' }] },
      order: {
        create: {
          dayKey: '2026-12-24',
          orderNo: ++orderNo,
          area: 'Salla',
          tableLabel: table,
        },
      },
    },
  });
}

beforeAll(async () => {
  const res = await runPendingMigrations(
    path.join(__dirname, '..', '..', '..', 'prisma', 'migrations'),
  );
  expect(res.failed, JSON.stringify(res.failed)).toBeNull();
  for (const who of ['ana', 'ben'] as const) {
    ids[who] = (
      await prisma.user.create({
        data: { displayName: who, role: 'WAITER', pinHash: 'x' },
      })
    ).id;
  }
  const start = Date.parse('2026-11-01T12:00:00Z');
  for (let i = 0; i < 130; i += 1) {
    await fire(`T${i % 20}`, ids.ben, `Old ${i}`, start + i * 3600_000);
  }
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect().catch(() => undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("a waiter's Orders tab", () => {
  it('shows a new order behind a hundred nobody bumped', async () => {
    const now = Date.parse('2026-12-24T19:00:00Z');
    await fire('T30', ids.ana, 'Spritz', now);
    floor.tables = [{ area: 'Salla', label: 'T30', userId: ids.ana }];
    const list = await listWaiterFloorOrders(['BAR'], {
      waiterUserId: ids.ana,
    });
    expect(list.map((o) => [o.tableLabel, o.items[0]?.name])).toEqual([
      ['T30', 'Spritz'],
    ]);
  });

  it('follows the table when it changes hands', async () => {
    floor.tables = [{ area: 'Salla', label: 'T30', userId: ids.ben }];
    expect(
      await listWaiterFloorOrders(['BAR'], { waiterUserId: ids.ana }),
    ).toEqual([]);
    const ben = await listWaiterFloorOrders(['BAR'], { waiterUserId: ids.ben });
    // Oldest first, the newest hundred of them.
    expect(ben).toHaveLength(100);
    expect(ben.at(-1)?.tableLabel).toBe('T30');
  });
});
