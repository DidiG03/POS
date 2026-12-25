import { prisma } from '@db/client';
import {
  proposedSessionKeys,
  sessionKeyCanGroup,
  sessionKeyIsSafeToCompact,
  type SessionKeyRow,
} from '@shared/ticketRevenue';
import { readByIds } from './ledgerReads';
import { buildTableSessionKey, TABLE_SESSION_KEY_SEP } from './tableSession';

/**
 * Each Send writes a full ticket snapshot. Reports only need the newest
 * row per sitting (`latestRowPerSession`). Keeping every fire forever is
 * what made the floor `LIMIT 800` miss quiet tables.
 *
 * Three newest rows per `sessionKey` is enough for a hydrate/send race
 * without retaining a whole dinner's worth of JSON blobs.
 */
export const TICKET_LOG_KEEP_PER_SESSION = 3;

export function ticketLogIdsToDrop(
  idsNewestFirst: number[],
  keep = TICKET_LOG_KEEP_PER_SESSION,
): number[] {
  if (keep < 1) return [...idsNewestFirst];
  return idsNewestFirst
    .slice(keep)
    .filter((id) => Number.isInteger(id) && id > 0);
}

type CompactClient = {
  ticketLog: {
    findMany: (args: unknown) => Promise<any[]>;
    deleteMany: (args: unknown) => Promise<{ count: number }>;
  };
};

type BackfillClient = CompactClient & {
  ticketLog: CompactClient['ticketLog'] & {
    updateMany: (args: unknown) => Promise<{ count: number }>;
    groupBy?: (args: unknown) => Promise<
      Array<{
        sessionKey: string | null;
        _count: { _all?: number; id?: number };
      }>
    >;
  };
};

export async function compactTicketLogSession(
  sessionKey: string | null | undefined,
  client: CompactClient = prisma as CompactClient,
): Promise<number> {
  const key = String(sessionKey || '').trim();
  if (!sessionKeyIsSafeToCompact(key)) return 0;
  try {
    // One row past the keep window tells us whether anything is left to
    // delete. Without it every Send of a sitting at the cap ran a
    // deleteMany (a write transaction) that removed nothing.
    const newest = await client.ticketLog.findMany({
      where: { sessionKey: key },
      orderBy: { id: 'desc' },
      take: TICKET_LOG_KEEP_PER_SESSION + 1,
      select: { id: true },
    });
    if (newest.length <= TICKET_LOG_KEEP_PER_SESSION) return 0;
    const keepIds = newest
      .slice(0, TICKET_LOG_KEEP_PER_SESSION)
      .map((r) => r.id);
    const result = await client.ticketLog.deleteMany({
      where: { sessionKey: key, id: { notIn: keepIds } },
    });
    return Number(result?.count || 0);
  } catch {
    return 0;
  }
}

export async function compactOversizedTicketLogSessions(
  keys: string[],
  client: CompactClient = prisma as CompactClient,
): Promise<number> {
  let purged = 0;
  const seen = new Set<string>();
  for (const raw of keys) {
    const key = String(raw || '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    purged += await compactTicketLogSession(key, client);
  }
  return purged;
}

function idsBySessionKey(
  assignments: Map<number, string>,
): Map<string, number[]> {
  const byKey = new Map<string, number[]>();
  for (const [id, key] of assignments) {
    const list = byKey.get(key);
    if (list) list.push(id);
    else byKey.set(key, [id]);
  }
  return byKey;
}

export async function applyTicketLogSessionKeys(
  assignments: Map<number, string>,
  client: BackfillClient,
): Promise<number> {
  let keyed = 0;
  for (const [key, ids] of idsBySessionKey(assignments)) {
    if (ids.length === 0) continue;
    const result = await client.ticketLog.updateMany({
      where: { id: { in: ids } },
      data: { sessionKey: key },
    });
    keyed += Number(result?.count || 0);
  }
  return keyed;
}

/** The separator of older keys. A key with either one always groups. */
const OLD_SESSION_KEY_SEP = '\u0000';

/**
 * Rows that may still need a key.
 *
 * Runs on every boot, before the phones can connect. Id and key, in key
 * order, come from the index alone; asking for the table too read every
 * ticket of the year.
 */
async function loadUntaggedLogs(client: BackfillClient) {
  const candidates: Array<{ id: number; sessionKey: string | null }> =
    await client.ticketLog.findMany({
      where: {
        OR: [
          { sessionKey: null },
          { NOT: { sessionKey: { contains: TABLE_SESSION_KEY_SEP } } },
        ],
      },
      select: { id: true, sessionKey: true },
      orderBy: { sessionKey: 'asc' },
    });
  const ids = candidates
    .filter((row) => !row.sessionKey?.includes(OLD_SESSION_KEY_SEP))
    .map((row) => row.id);
  return readByIds(ids, (some) =>
    client.ticketLog.findMany({
      where: { id: { in: some } },
      select: { area: true, tableLabel: true, sessionKey: true },
    }),
  );
}

async function loadUnkeyedTableLogs(
  client: BackfillClient,
): Promise<SessionKeyRow[]> {
  const tagged = await loadUntaggedLogs(client);
  const want = new Set<string>();
  for (const t of tagged as Array<{
    area?: string;
    tableLabel?: string;
    sessionKey?: string | null;
  }>) {
    if (sessionKeyCanGroup(t?.sessionKey, t?.area)) continue;
    const area = String(t?.area || '');
    const tableLabel = String(t?.tableLabel || '');
    if (!area || !tableLabel) continue;
    want.add(`${area}\u0000${tableLabel}`);
  }
  if (want.size === 0) return [];

  const rows: SessionKeyRow[] = [];
  for (const k of want) {
    const [area, tableLabel] = k.split('\u0000');
    if (!area || !tableLabel) continue;
    const batch = await client.ticketLog.findMany({
      where: { area, tableLabel },
      select: {
        id: true,
        area: true,
        tableLabel: true,
        sessionKey: true,
        createdAt: true,
        itemsJson: true,
      },
      orderBy: { id: 'asc' },
    });
    for (const row of batch as SessionKeyRow[]) rows.push(row);
  }
  return rows;
}

async function oversizedSessionKeys(client: BackfillClient): Promise<string[]> {
  if (typeof client.ticketLog.groupBy !== 'function') return [];
  try {
    const grouped = await client.ticketLog.groupBy({
      by: ['sessionKey'],
      where: {
        NOT: { OR: [{ sessionKey: null }, { sessionKey: '' }] },
      },
      _count: { id: true },
      // Only oversized sittings: every sitting of the year came back before.
      having: { id: { _count: { gt: TICKET_LOG_KEEP_PER_SESSION } } },
    });
    const out: string[] = [];
    for (const row of grouped || []) {
      const key = String(row?.sessionKey || '').trim();
      const n = Number(row?._count?.id ?? row?._count?._all ?? 0);
      if (sessionKeyIsSafeToCompact(key) && n > TICKET_LOG_KEEP_PER_SESSION)
        out.push(key);
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * One-shot boot repair: give legacy TicketLog rows a sessionKey, then drop
 * older-than-keep snapshots. Compact-on-send already covers new fires.
 */
export async function backfillAndCompactTicketLogs(
  client: BackfillClient = prisma as BackfillClient,
): Promise<{ keyed: number; compacted: number }> {
  const rows = await loadUnkeyedTableLogs(client);
  const keyed = await applyTicketLogSessionKeys(
    proposedSessionKeys(rows, buildTableSessionKey),
    client,
  );
  const compacted = await compactOversizedTicketLogSessions(
    await oversizedSessionKeys(client),
    client,
  );
  return { keyed, compacted };
}
