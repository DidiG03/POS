import { ticketLogCreatedAtMs } from './ticketLogItems';

/** Guest-slip reprint payload — must never count as a second sale. */
export function isPaidSaleReprintMeta(meta: unknown): boolean {
  const m = (meta || {}) as { kind?: string; reprint?: boolean };
  return String(m.kind || '').toUpperCase() === 'PAYMENT' && m.reprint === true;
}

type SettlementOrder = {
  id?: number;
  userId?: number | null;
  area?: string | null;
  tableLabel?: string | null;
  total?: number | null;
  closedAt?: unknown;
  createdAt?: unknown;
  payments?: Array<{
    metaJson?: unknown;
    fiscalNslf?: string | null;
    fiscalNivf?: string | null;
  }>;
};

function settlementKey(order: SettlementOrder): string {
  const at = ticketLogCreatedAtMs(order.closedAt ?? order.createdAt);
  return [
    Number(order.userId) || 0,
    String(order.area || ''),
    String(order.tableLabel || ''),
    Number.isFinite(at) ? at : 0,
    Number(order.total) || 0,
  ].join('|');
}

function hasFiscalMarks(order: SettlementOrder): boolean {
  const pay = order.payments?.[0];
  return Boolean(
    String(pay?.fiscalNslf || '').trim() ||
      String(pay?.fiscalNivf || '').trim(),
  );
}

/** Of two rows for one settlement: the fiscalized one, else the first. */
function isBetterRecord(a: SettlementOrder, b: SettlementOrder): boolean {
  const fiscal = Number(hasFiscalMarks(a)) - Number(hasFiscalMarks(b));
  return fiscal === 0 ? Number(a.id || 0) < Number(b.id || 0) : fiscal > 0;
}

/**
 * Drop reprint-spawned Orders and collapse accidental double-writes of the
 * same settlement (same waiter/table/time/total). What is left stays in the
 * caller's order: re-sorted here by id, a waiter's newest-first sales came
 * out oldest first, and the page Reports shows of them ended before today.
 */
export function keepCanonicalPaidOrders<T extends SettlementOrder>(
  orders: T[],
): T[] {
  const real = orders.filter(
    (o) => !isPaidSaleReprintMeta(o.payments?.[0]?.metaJson),
  );
  const best = new Map<string, T>();
  for (const order of real) {
    const key = settlementKey(order);
    const other = best.get(key);
    if (!other || isBetterRecord(order, other)) best.set(key, order);
  }
  const kept = new Set(best.values());
  return real.filter((order) => kept.has(order));
}
