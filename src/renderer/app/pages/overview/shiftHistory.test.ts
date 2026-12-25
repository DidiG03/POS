import { describe, expect, it } from 'vitest';
import { shiftRangeIso, summarizeShiftsByStaff } from './shiftHistory';
import type { AdminShift } from './staffTypes';

const local = (
  y: number,
  m: number,
  d: number,
  h = 0,
  min = 0,
  s = 0,
  ms = 0,
) => new Date(y, m - 1, d, h, min, s, ms).toISOString();

describe('shiftRangeIso', () => {
  const now = new Date(2026, 11, 24, 15, 30);

  it('covers whole local days', () => {
    const endOfToday = local(2026, 12, 24, 23, 59, 59, 999);
    expect(shiftRangeIso('TODAY', now)).toEqual({
      startIso: local(2026, 12, 24),
      endIso: endOfToday,
    });
    expect(shiftRangeIso('YESTERDAY', now)).toEqual({
      startIso: local(2026, 12, 23),
      endIso: local(2026, 12, 23, 23, 59, 59, 999),
    });
    expect(shiftRangeIso('WEEK', now)).toEqual({
      startIso: local(2026, 12, 18),
      endIso: endOfToday,
    });
    expect(shiftRangeIso('MONTH', now)).toEqual({
      startIso: local(2026, 12, 1),
      endIso: endOfToday,
    });
  });

  it('sets no limits for all time', () => {
    expect(shiftRangeIso('ALL', now)).toEqual({});
  });
});

describe('summarizeShiftsByStaff', () => {
  const shift = (over: Partial<AdminShift>): AdminShift => ({
    id: 1,
    userId: 1,
    userName: 'Ana',
    openedAt: '2026-12-24T08:00:00.000Z',
    closedAt: null,
    durationHours: 4,
    isOpen: true,
    ...over,
  });

  it('adds up each person and lists most hours first', () => {
    expect(
      summarizeShiftsByStaff([
        shift({ id: 3 }),
        shift({
          id: 2,
          userId: 2,
          userName: 'Ben',
          closedAt: '2026-12-23T20:00:00.000Z',
          openedAt: '2026-12-23T08:00:00.000Z',
          durationHours: 12,
          isOpen: false,
        }),
        shift({
          id: 1,
          openedAt: '2026-12-22T08:00:00.000Z',
          closedAt: '2026-12-22T14:00:00.000Z',
          durationHours: 6,
          isOpen: false,
        }),
      ]),
    ).toEqual([
      {
        userId: 2,
        userName: 'Ben',
        openCount: 0,
        closedCount: 1,
        totalHours: 12,
        lastOpenedAt: '2026-12-23T08:00:00.000Z',
        lastClosedAt: '2026-12-23T20:00:00.000Z',
      },
      {
        userId: 1,
        userName: 'Ana',
        openCount: 1,
        closedCount: 1,
        totalHours: 10,
        lastOpenedAt: '2026-12-24T08:00:00.000Z',
        lastClosedAt: '2026-12-22T14:00:00.000Z',
      },
    ]);
  });
});
