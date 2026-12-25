import { type KdsStation } from '@shared/kdsStations';
import { withCardChrome } from '../kdsPagination';

export type Station = KdsStation;

export type Tab = 'NEW' | 'DONE' | 'SETTINGS';

export type KdsTicketDetail = import('@shared/ipc').KdsTicketDetailDTO;

export type KdsTicket = {
  ticketId: number;
  orderNo: number;
  area: string;
  tableLabel: string;
  waiterName?: string | null;
  firedAt: string;
  bumpedAt?: string | null;
  note?: string | null;
  items: Array<{
    name: string;
    qty?: number;
    note?: string;
    station?: Station;
    _idx?: number;
    bumped?: boolean;
    voided?: boolean;
    /** Two-stage kitchen: line cooked by the cooker screen. */
    cookerBumped?: boolean;
    cookerBumpedAt?: string;
    /** Main screen: cooked & ready for the waiter's final bump (green). */
    ready?: boolean;
    /** Main screen: not cooked yet — cannot be selected/bumped (greyed). */
    locked?: boolean;
  }>;
};

export function nowMs() {
  return Date.now();
}

export function fmtAgo(iso: string, atMs: number = nowMs()) {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.floor((atMs - t) / 1000));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  if (mm < 60) return `${mm}:${String(ss).padStart(2, '0')}`;
  const hh = Math.floor(mm / 60);
  const rem = mm % 60;
  return `${hh}h ${rem}m`;
}

export function navigableItemIndices(
  ticket: KdsTicket | undefined,
  mode: 'new' | 'done' = 'new',
): number[] {
  if (!ticket) return [];
  return ticket.items
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => {
      if (it.voided) return false;
      // Two-stage main screen: a line the cook hasn't finished is locked and
      // cannot be selected/bumped here.
      if (it.locked) return false;
      if (mode === 'done') return true;
      return !it.bumped;
    })
    .map(({ i }) => i);
}

export function markItemBumped(
  ticket: KdsTicket,
  itemListIdx: number,
): KdsTicket {
  return {
    ...ticket,
    items: ticket.items.map((x, i) =>
      i === itemListIdx
        ? { ...x, bumped: true, bumpedAt: new Date().toISOString() }
        : x,
    ),
  };
}

export function markItemCookerBumped(
  ticket: KdsTicket,
  itemListIdx: number,
): KdsTicket {
  const at = new Date().toISOString();
  return {
    ...ticket,
    items: ticket.items.map((x, i) =>
      i === itemListIdx ? { ...x, cookerBumped: true, cookerBumpedAt: at } : x,
    ),
  };
}

export function markTicketCookerBumped(ticket: KdsTicket): KdsTicket {
  const at = new Date().toISOString();
  return {
    ...ticket,
    items: ticket.items.map((it) =>
      !it.voided && !it.cookerBumped
        ? { ...it, cookerBumped: true, cookerBumpedAt: at }
        : it,
    ),
  };
}

/** Whether the ticket still has lines visible on the NEW tab for this screen role. */
export function hasActiveItems(
  ticket: KdsTicket,
  cookerScreen = false,
): boolean {
  if (cookerScreen) {
    return ticket.items.some((it) => !it.voided && !it.cookerBumped);
  }
  return ticket.items.some((it) => !it.voided && !it.bumped);
}

export function latestCookerBumpedIso(ticket: KdsTicket): string | null {
  let best: string | null = null;
  for (const it of ticket.items) {
    const at = (it as { cookerBumpedAt?: string }).cookerBumpedAt;
    if (typeof at === 'string' && at && (!best || at > best)) best = at;
  }
  return best;
}

/** Rough block heights used on the very first render, before measurement. */
export function estimateTicketBlocks(t: KdsTicket): number[] {
  const leaves: number[] = [68]; // header (title + waiter/timer line) + mb
  if (t.note) leaves.push(52);
  for (const it of t.items) {
    leaves.push(40 + (it.note ? 26 : 0));
  }
  return withCardChrome(leaves);
}

export function countTicketsOnPages(
  pages: number[][],
  fromPage: number,
): number {
  let n = 0;
  for (let p = fromPage; p < pages.length; p++) n += pages[p].length;
  return n;
}

export type KdsDevBumpMenu = {
  x: number;
  y: number;
  ticketIdx: number;
  itemIdx: number | null;
};

/** A short chime; two notes for a rush ticket. */
export function kdsChime(rush: boolean) {
  try {
    const Ctx =
      (window as any).AudioContext || (window as any).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = rush ? [880, 660, 880] : [660];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.value = 0.12;
      o.connect(g);
      g.connect(ctx.destination);
      o.start(ctx.currentTime + i * 0.18);
      o.stop(ctx.currentTime + i * 0.18 + 0.15);
    });
  } catch {
    // no audio on this screen
  }
}
