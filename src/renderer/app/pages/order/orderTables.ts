import { type TicketLogItem } from '../../../stores/ticket';
import {
  offlineQueue as replayQueue,
  tableRecentlyReplayed,
} from '../../../utils/offlineQueue';
import { isSseHealthy, pollIntervalMs } from '../../../utils/netQuality';
import {
  invalidateTicketCache,
  peekFloorSnapshot,
  peekLayout,
} from '../../../utils/posReadCache';
import { readTicketForTable } from '../../../utils/ticketRead';
import { hasLocalCovers } from '../../../utils/tableSessionKeepOpen';

/** TABLE labels from saved layout JSON (same rules as ReservationsLayout / FloorCanvas). */
export function labelsFromLayoutNodes(
  saved: any[] | null | undefined,
): string[] {
  if (!Array.isArray(saved) || !saved.length) return [];
  const out: string[] = [];
  for (const n of saved) {
    if (!n) continue;
    const kind = n.kind;
    if (String(kind || '').toUpperCase() === 'AREA') continue;
    if (kind != null && kind !== '' && String(kind).toUpperCase() !== 'TABLE') {
      continue;
    }
    const lab = String(n.label || '').trim();
    if (lab) out.push(lab);
  }
  return out;
}

export function syntheticLabelsFromAreaDefaultCount(
  defaultTableCount: number,
): string[] {
  const raw = Number(defaultTableCount);
  const n = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 8;
  const capped = Math.max(1, Math.min(200, n));
  return Array.from({ length: capped }, (_, i) => `T${i + 1}`);
}

export function sortNaturalTableLabels(labels: string[]): string[] {
  return [...labels].sort((a, b) => {
    const an = Number((a.match(/\d+/) || ['0'])[0]);
    const bn = Number((b.match(/\d+/) || ['0'])[0]);
    if (an !== bn) return an - bn;
    return a.localeCompare(b);
  });
}

/** Do not hold Send on a hung ticket GET — local lines still go to the kitchen. */
export const LIVE_TICKET_BUDGET_MS = 2_000;

export function raceWithBudget<T>(
  work: Promise<T>,
  ms: number,
): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/**
 * The host's copy of this sitting's ticket, read past the SWR cache so a
 * stale entry cannot resurrect a line that was just voided. Failing to read
 * must not block a send, so an unreachable host answers "nothing".
 */
export function ownerIdFromFloorCache(
  area: string,
  label: string,
): number | null {
  const snap = peekFloorSnapshot(area);
  const row = snap?.tables?.find((t) => t.area === area && t.label === label);
  const uid = Number(row?.userId);
  return Number.isFinite(uid) && uid > 0 ? uid : null;
}

export async function liveServerTicketLines(
  area: string,
  label: string,
): Promise<TicketLogItem[]> {
  try {
    invalidateTicketCache(area, label);
    const read = await raceWithBudget(
      readTicketForTable(area, label),
      LIVE_TICKET_BUDGET_MS,
    );
    if (!read?.ok) return [];
    return read.items as TicketLogItem[];
  } catch {
    return [];
  }
}

/** Covers-only sits have no TicketLog yet — do not treat that as "table is free". */
export async function sessionHasCovers(
  area: string,
  label: string,
  known: number | null | undefined,
): Promise<boolean> {
  if (hasLocalCovers(known)) return true;
  try {
    const last = await window.api.covers.getLast(area, label);
    return typeof last === 'number' && last > 0;
  } catch {
    return false;
  }
}

export function seatsForTable(area: string, label: string): string {
  const nodes = peekLayout(area) ?? [];
  for (const node of nodes) {
    const row = node as { label?: unknown; seats?: unknown };
    if (String(row.label ?? '') !== label) continue;
    const seats = Math.floor(Number(row.seats));
    if (seats > 0) return String(Math.min(99, seats));
  }
  return '1';
}

export function documentHidden(): boolean {
  return (
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );
}

/**
 * How long until the next background refresh.
 *
 * This screen runs several independent loops (occupancy, table owner, approved
 * requests) and they all used a flat 4s. On a phone that is roughly one
 * request per second on top of SSE, which is enough to push reads past their
 * timeout — and a timeout is what flips `isLinkDegraded()` and makes
 * everything slower still. SSE already delivers these changes, so when the
 * socket is healthy the polls exist only as a safety net and can be rare.
 * Mirrors what `TablesPage` already does for the floor snapshot.
 */
export function backgroundPollMs(baseMs = 4000): number {
  const hidden = documentHidden();
  if (isSseHealthy() && !hidden) return 20_000;
  return pollIntervalMs(baseMs, hidden);
}

// makeFormatAmount imported from utils/format

/** An order for this table is queued here, or was just replayed. */
export async function tablePendingSend(
  area: string,
  label: string,
): Promise<boolean> {
  if (tableRecentlyReplayed(area, label)) return true;
  return replayQueue
    .hasOrderedWorkFor([`${area}\u0001${label}`])
    .catch(() => false);
}
