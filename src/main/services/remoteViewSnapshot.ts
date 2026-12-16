/**
 * Turns what the till already knows into the remote-view snapshot
 * (`@shared/remoteView`). Pure: the inputs are read in `remoteView.ts`.
 *
 * Only what an owner needs at a glance leaves the till: today's totals,
 * open tables, who is on shift, recent voids/discounts and health. No guest
 * data, no item lines, no PINs or settings.
 */
import {
  REMOTE_MAX_ALERTS,
  REMOTE_MAX_TABLES,
  REMOTE_VIEW_VERSION,
  type RemoteAlert,
  type RemoteHealthLine,
  type RemoteOpenTable,
  type RemoteSnapshot,
} from '@shared/remoteView';

export interface SnapshotInputs {
  nowIso: string;
  venueName: string;
  currency: string;
  tillVersion: string;
  vatEnabled: boolean;
  revenue: { revenueNet: number; revenueVat: number; revenueGross: number };
  settledBills: number;
  tables: Array<{
    area: string;
    label: string;
    total: number;
    openedAt: string | null;
    lastActionAt?: string | null;
    userId: number | null;
    covers: number | null;
    billPrintedAt?: string | null;
    kitchen?: 'none' | 'cooking' | 'served';
  }>;
  userNames: Map<number, string>;
  shifts: Array<{ name: string; role: string; openedAt: Date | string }>;
  billEvents: Array<{
    id: number;
    kind: string;
    area: string;
    tableLabel: string;
    actorName: string | null;
    approverName: string | null;
    amount: number | null;
    reason: string | null;
    createdAt: string;
  }>;
  healthWarnings: Array<{
    kind: string;
    level: 'warn' | 'danger';
    message: string;
  }>;
  lights: Array<{ key: string; level: string; message: string }>;
}

/** Bill events worth an owner's attention; BILL_PRINTED is routine. */
const ALERT_KINDS = new Set([
  'VOID_ITEM',
  'VOID_TICKET',
  'AUTO_VOID',
  'DISCOUNT',
  'SERVICE_CHARGE_REMOVED',
  'PRICE_CORRECTED',
]);

function iso(v: Date | string | null | undefined): string | null {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}

function money(n: unknown): number {
  const v = Number(n);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}

function clip(s: unknown, max: number): string {
  return String(s ?? '').slice(0, max);
}

function lightLevel(level: string): RemoteHealthLine['level'] {
  if (level === 'red' || level === 'danger') return 'danger';
  if (level === 'amber' || level === 'warn' || level === 'yellow')
    return 'warn';
  return 'ok';
}

export function buildRemoteSnapshot(input: SnapshotInputs): RemoteSnapshot {
  const tables: RemoteOpenTable[] = input.tables
    .map((t) => ({
      area: clip(t.area, 60),
      label: clip(t.label, 60),
      total: money(t.total),
      openedAt: iso(t.openedAt),
      lastActionAt: iso(t.lastActionAt ?? null),
      waiter: t.userId != null ? (input.userNames.get(t.userId) ?? null) : null,
      covers: t.covers ?? null,
      billPrinted: Boolean(t.billPrintedAt),
      kitchen: t.kitchen ?? null,
    }))
    .sort((a, b) => b.total - a.total);

  const alerts: RemoteAlert[] = input.billEvents
    .filter((e) => ALERT_KINDS.has(e.kind))
    .slice(0, REMOTE_MAX_ALERTS)
    .map((e) => ({
      id: String(e.id),
      kind: e.kind,
      at: e.createdAt,
      area: clip(e.area, 60),
      table: clip(e.tableLabel, 60),
      actor: e.actorName ? clip(e.actorName, 80) : null,
      approver: e.approverName ? clip(e.approverName, 80) : null,
      amount: e.amount == null ? null : money(e.amount),
      reason: e.reason ? clip(e.reason, 200) : null,
    }));

  const health: RemoteHealthLine[] = [
    ...input.lights
      .filter((l) => l.level !== 'off')
      .map((l) => ({
        key: clip(l.key, 40),
        level: lightLevel(l.level),
        message: clip(l.message, 200),
      })),
    ...input.healthWarnings.map((w) => ({
      key: clip(w.kind, 40),
      level: w.level,
      message: clip(w.message, 200),
    })),
  ];

  return {
    v: REMOTE_VIEW_VERSION,
    venueName: clip(input.venueName, 120).trim(),
    currency: clip(input.currency || 'EUR', 8),
    generatedAt: input.nowIso,
    tillVersion: clip(input.tillVersion, 40),
    vatEnabled: input.vatEnabled,
    sales: {
      net: money(input.revenue.revenueNet),
      vat: money(input.revenue.revenueVat),
      gross: money(input.revenue.revenueGross),
      orders: input.settledBills,
    },
    openTables: tables.slice(0, REMOTE_MAX_TABLES),
    openTablesTotal: money(tables.reduce((s, t) => s + t.total, 0)),
    staffOnShift: input.shifts.map((s) => ({
      name: clip(s.name, 80),
      role: clip(s.role, 30),
      since: iso(s.openedAt) ?? input.nowIso,
    })),
    alerts,
    health,
  };
}

/**
 * The part of a snapshot that decides whether to push again. `generatedAt`
 * changes every tick, so it is left out.
 */
export function snapshotFingerprint(s: RemoteSnapshot): string {
  return JSON.stringify({ ...s, generatedAt: '' });
}
