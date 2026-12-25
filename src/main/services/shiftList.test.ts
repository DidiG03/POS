/** The Admin app's list of shifts, on real SQLite. */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const { dir } = vi.hoisted(() => {
  const tmp = require('node:fs').mkdtempSync(
    require('node:path').join(require('node:os').tmpdir(), 'shift-list-'),
  ) as string;
  process.env.DATABASE_URL = `file:${tmp}/pos.db`;
  return { dir: tmp };
});

import { prisma } from '@db/client';
import { runPendingMigrations } from './migrator';
import { listAdminShifts, shiftListFilter } from './shiftList';

const at = (iso: string) => new Date(iso);
const NOW = at('2026-12-24T12:00:00Z').getTime();
let ana = 0;
let ben = 0;

async function list(input?: Record<string, unknown>) {
  const filter = shiftListFilter(input);
  if (!filter.ok) throw new Error(filter.error);
  return await listAdminShifts(filter.where, NOW);
}

beforeAll(async () => {
  const res = await runPendingMigrations(
    path.join(__dirname, '..', '..', '..', 'prisma', 'migrations'),
  );
  expect(res.failed, JSON.stringify(res.failed)).toBeNull();
  const person = async (displayName: string) =>
    (
      await prisma.user.create({
        data: { displayName, role: 'WAITER', pinHash: 'x' },
      })
    ).id;
  ana = await person('Ana');
  ben = await person('Ben');
  for (const [openedById, openedAt, closedAt] of [
    [ana, '2026-12-23T08:00:00Z', '2026-12-23T16:30:00Z'],
    [ana, '2026-12-24T08:00:00Z', null],
    [ben, '2026-12-22T09:00:00Z', null],
  ] as const) {
    await prisma.dayShift.create({
      data: {
        openedById,
        openedAt: at(openedAt),
        closedAt: closedAt ? at(closedAt) : null,
        totalsJson: {},
      },
    });
  }
}, 120_000);

afterAll(async () => {
  await prisma.$disconnect().catch(() => undefined);
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('listAdminShifts', () => {
  it('lists every shift, newest first, with its hours', async () => {
    expect(await list()).toMatchObject([
      { userName: 'Ana', durationHours: 4, isOpen: true, closedAt: null },
      { userName: 'Ana', durationHours: 8.5, isOpen: false },
      { userName: 'Ben', durationHours: 51, isOpen: true },
    ]);
  });

  it('lists the open ones alone, also one left open since another day', async () => {
    for (const openOnly of [true, '1']) {
      const open = await list({ openOnly });
      expect(open.map((s) => s.userId)).toEqual([ana, ben]);
      expect(open.every((s) => s.isOpen)).toBe(true);
    }
  });

  it('lists the shifts opened in a range, and refuses a bad date', async () => {
    const day = await list({
      startIso: '2026-12-23T00:00:00Z',
      endIso: '2026-12-23T23:59:59Z',
    });
    expect(day.map((s) => s.openedAt)).toEqual(['2026-12-23T08:00:00.000Z']);
    expect(shiftListFilter({ startIso: 'yesterday' })).toEqual({
      ok: false,
      error: 'invalid startIso',
    });
  });

  it('fails when the shifts cannot be read, instead of saying nobody works', async () => {
    const read = vi
      .spyOn(prisma.dayShift, 'findMany')
      .mockRejectedValueOnce(new Error('disk I/O error'));
    await expect(list({ openOnly: true })).rejects.toThrow('disk I/O error');
    read.mockRestore();
  });
});
