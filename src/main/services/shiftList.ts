import { prisma } from '@db/client';
import type { AdminShiftDTO } from '@shared/ipc';
import { parseOptionalIsoDate } from './lanRequestGuards';

type ShiftListInput = {
  startIso?: unknown;
  endIso?: unknown;
  openOnly?: unknown;
} | null;

/** The shifts a request asks for, or what is wrong with it. */
export function shiftListFilter(input: ShiftListInput | undefined) {
  const start = parseOptionalIsoDate(input?.startIso, 'startIso');
  if (!start.ok) return start;
  const end = parseOptionalIsoDate(input?.endIso, 'endIso');
  if (!end.ok) return end;
  const openOnly = input?.openOnly === true || input?.openOnly === '1';
  return {
    ok: true as const,
    where: {
      ...(start.date || end.date
        ? { openedAt: { gte: start.date, lte: end.date } }
        : {}),
      ...(openOnly ? { closedAt: null } : {}),
    },
  };
}

/**
 * Shifts for the Admin app, newest first. The overview asks for the open
 * ones every 30 seconds; before `openOnly` it read every shift ever worked
 * to find them. A read that fails is an error: an empty list would say that
 * nobody is at work.
 */
export async function listAdminShifts(
  where: Extract<ReturnType<typeof shiftListFilter>, { ok: true }>['where'],
  now = Date.now(),
): Promise<AdminShiftDTO[]> {
  const rows: Array<{
    id: number;
    openedAt: Date;
    closedAt: Date | null;
    openedById: number;
  }> = await prisma.dayShift.findMany({
    where,
    orderBy: { openedAt: 'desc' },
    select: { id: true, openedAt: true, closedAt: true, openedById: true },
  });
  // Names on their own: Prisma refuses the whole list when the person of a
  // single shift is no longer there.
  const people: Array<{ id: number; displayName: string }> =
    await prisma.user.findMany({
      where: { id: { in: [...new Set(rows.map((row) => row.openedById))] } },
      select: { id: true, displayName: true },
    });
  const nameOf = new Map(people.map((p) => [p.id, p.displayName]));
  return rows.map((row) => {
    const until = row.closedAt?.getTime() ?? now;
    const hours = Math.max(0, until - row.openedAt.getTime()) / 36e5;
    return {
      id: row.id,
      userId: row.openedById,
      userName: nameOf.get(row.openedById) ?? `#${row.openedById}`,
      openedAt: row.openedAt.toISOString(),
      closedAt: row.closedAt?.toISOString() ?? null,
      durationHours: Math.round(hours * 100) / 100,
      isOpen: !row.closedAt,
    };
  });
}
