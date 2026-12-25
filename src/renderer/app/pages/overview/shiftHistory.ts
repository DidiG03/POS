import { addDays } from '../../../utils/calendarMath';
import type { AdminShift } from './staffTypes';

export const SHIFT_RANGES = [
  'TODAY',
  'YESTERDAY',
  'WEEK',
  'MONTH',
  'ALL',
] as const;
export type ShiftRange = (typeof SHIFT_RANGES)[number];

/** First and last moment of a period, as the till is asked for it. */
export function shiftRangeIso(
  range: ShiftRange,
  now: Date,
): { startIso?: string; endIso?: string } {
  if (range === 'ALL') return {};
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  const to = new Date(now);
  to.setHours(23, 59, 59, 999);
  const between = (a: Date, b: Date) => ({
    startIso: a.toISOString(),
    endIso: b.toISOString(),
  });
  // Step by calendar days, not 24h: a day the clocks change is 23 or 25
  // hours, and "Yesterday" then started at 01:00 or 23:00.
  if (range === 'YESTERDAY') return between(addDays(from, -1), addDays(to, -1));
  if (range === 'WEEK') return between(addDays(from, -6), to);
  if (range === 'MONTH') {
    return between(new Date(now.getFullYear(), now.getMonth(), 1), to);
  }
  return between(from, to);
}

export type StaffShiftSummary = {
  userId: number;
  userName: string;
  openCount: number;
  closedCount: number;
  totalHours: number;
  lastOpenedAt: string | null;
  lastClosedAt: string | null;
};

/** One row per person, most hours first. */
export function summarizeShiftsByStaff(
  shifts: readonly AdminShift[],
): StaffShiftSummary[] {
  const byUser = new Map<number, StaffShiftSummary>();
  for (const s of shifts) {
    const row = byUser.get(s.userId) ?? {
      userId: s.userId,
      userName: s.userName,
      openCount: 0,
      closedCount: 0,
      totalHours: 0,
      lastOpenedAt: null,
      lastClosedAt: null,
    };
    if (s.isOpen) row.openCount += 1;
    else row.closedCount += 1;
    row.totalHours += Number(s.durationHours) || 0;
    if (!row.lastOpenedAt || s.openedAt > row.lastOpenedAt) {
      row.lastOpenedAt = s.openedAt;
    }
    if (s.closedAt && (!row.lastClosedAt || s.closedAt > row.lastClosedAt)) {
      row.lastClosedAt = s.closedAt;
    }
    byUser.set(s.userId, row);
  }
  return [...byUser.values()].sort(
    (a, b) =>
      b.totalHours - a.totalHours || a.userName.localeCompare(b.userName),
  );
}
