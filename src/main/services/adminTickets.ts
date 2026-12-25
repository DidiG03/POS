import { prisma } from '@db/client';
import { roundMoney } from '@shared/money';
import {
  latestRowPerSession,
  sumTicketLinesNetVat,
} from '@shared/ticketRevenue';
import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';
import {
  asTicketLogItems,
  ticketCreatedAtIso,
  ticketLogCreatedAtMs,
  ticketLogInRange,
} from '@shared/ticketLogItems';
import {
  fullyVoidedTickets,
  readByIds,
  readSettledSaleHeads,
  readTicketHeads,
  type SaleHead,
} from './ledgerReads';
import { coreServices } from './core';
import { MAX_SITTING_MS } from './sittingLimit';
import { mapOrderToFiscalSaleRow } from './saleCorrection';
import { isTransferredOutNote, parseTransferTag } from './tableTransfer';
import { keepCanonicalPaidOrders } from '@shared/paidSaleDedupe';
import { settledFigures, settledTotal } from '@shared/salesLedger';

function rangeMs(input?: { startIso?: string; endIso?: string }): {
  startMs?: number;
  endMs?: number;
} {
  const startMs = input?.startIso ? Date.parse(input.startIso) : NaN;
  const endMs = input?.endIso ? Date.parse(input.endIso) : NaN;
  return {
    startMs: Number.isFinite(startMs) ? startMs : undefined,
    endMs: Number.isFinite(endMs) ? endMs : undefined,
  };
}

export function paidSalesNotOnTickets<T extends { orderId: number }>(
  usedOrderIds: Set<number>,
  sales: T[],
): T[] {
  return sales.filter((sale) => !usedOrderIds.has(Number(sale.orderId)));
}

export type AdminTicketStatus = 'PAID' | 'VOIDED' | 'ACTIVE' | 'TRANSFERRED';

/**
 * Closed tables without a matched sale stay ACTIVE (unpaid / abandoned).
 * Defaulting those to PAID used to double-count unmatched Orders and inflate
 * staff revenue for walkouts.
 */
export function resolveAdminTicketStatus(args: {
  isVoided: boolean;
  isTransferred: boolean;
  isPaid: boolean;
}): AdminTicketStatus {
  if (args.isVoided) return 'VOIDED';
  if (args.isTransferred) return 'TRANSFERRED';
  if (args.isPaid) return 'PAID';
  return 'ACTIVE';
}

/**
 * Sittings for the staff lists. Live ones are the newest snapshot per
 * session. Handed-off ones (moved-out rows left on the source after a table
 * move or owner change) are grouped per waiter as well, so the waiter who
 * handed a table over sees it as Transferred instead of it vanishing; an
 * owner change keeps the session key, so grouping them with the live rows
 * let the new owner's row swallow them. They never claim a sale, so the
 * revenue stays on the destination ticket.
 */
export function staffSittings<
  T extends { id: number; userId?: unknown; note?: string | null },
>(rows: T[]): { live: T[]; movedOut: T[] } {
  const live = latestRowPerSession(
    rows.filter((r) => !isTransferredOutNote(r?.note)) as any[],
  ) as T[];
  const byUser = new Map<number, T[]>();
  for (const r of rows) {
    if (!isTransferredOutNote(r?.note)) continue;
    const uid = Number(r.userId) || 0;
    const list = byUser.get(uid);
    if (list) list.push(r);
    else byUser.set(uid, [r]);
  }
  const movedOut = [...byUser.values()].flatMap(
    (list) => latestRowPerSession(list as any[]) as T[],
  );
  return { live, movedOut };
}

export function matchOrdersToTicketRows(
  tickets: Array<{
    id: number;
    area?: string | null;
    tableLabel?: string | null;
    createdAt?: unknown;
  }>,
  orders: Array<{
    id: number;
    area?: string | null;
    tableLabel?: string | null;
    closedAt?: unknown;
  }>,
): { usedOrderIds: Set<number>; orderIdByTicketId: Map<number, number> } {
  type Ev = { id: number; atMs: number };
  const tableKey = (r: { area?: string | null; tableLabel?: string | null }) =>
    `${String(r.area || '')}|${String(r.tableLabel || '')}`;
  const sittingsByTable = new Map<string, Ev[]>();
  for (const row of tickets) {
    const at = ticketLogCreatedAtMs(row.createdAt);
    if (!Number.isFinite(at)) continue;
    const key = tableKey(row);
    const arr = sittingsByTable.get(key) || [];
    arr.push({ id: Number(row.id), atMs: at });
    sittingsByTable.set(key, arr);
  }
  const ordersByTable = new Map<string, Ev[]>();
  for (const order of orders) {
    const at = ticketLogCreatedAtMs(order.closedAt);
    if (!Number.isFinite(at)) continue;
    const key = tableKey(order);
    const arr = ordersByTable.get(key) || [];
    arr.push({ id: Number(order.id), atMs: at });
    ordersByTable.set(key, arr);
  }

  const usedOrderIds = new Set<number>();
  const orderIdByTicketId = new Map<number, number>();
  // A payment settles the table's most recent open sitting before it. Pairing
  // each sitting with the first payment after it instead let an abandoned
  // sitting (walkout, 12h auto-void) take the next guest's payment, crediting
  // the wrong waiter and leaving the real sitting unpaid. Nor can a payment
  // reach back further than a sitting can last: the second half of a split
  // bill went to whoever had left that table unpaid weeks before.
  for (const [key, list] of ordersByTable) {
    const sittings = (sittingsByTable.get(key) || []).sort(
      (x, y) => x.atMs - y.atMs,
    );
    list.sort((x, y) => x.atMs - y.atMs);
    const open: Ev[] = [];
    let next = 0;
    for (const order of list) {
      if (usedOrderIds.has(order.id)) continue;
      while (next < sittings.length && sittings[next].atMs <= order.atMs) {
        open.push(sittings[next]);
        next += 1;
      }
      const sitting = open.at(-1);
      if (!sitting || order.atMs - sitting.atMs > MAX_SITTING_MS) continue;
      open.pop();
      usedOrderIds.add(order.id);
      orderIdByTicketId.set(sitting.id, order.id);
    }
  }
  return { usedOrderIds, orderIdByTicketId };
}

const PAID_ORDER_INCLUDE = {
  items: { orderBy: { sortOrder: 'asc' as const } },
  payments: { orderBy: { id: 'desc' as const }, take: 1 },
  corrections: { orderBy: { id: 'desc' as const } },
};

/** Whole sales by id, with their lines, payment and corrections. */
async function readSales(ids: number[]): Promise<Map<number, any>> {
  const rows = await readByIds(
    ids,
    (some): Promise<any[]> =>
      prisma.order.findMany({
        where: { id: { in: some } },
        include: PAID_ORDER_INCLUDE,
      }),
  );
  return new Map(rows.map((r) => [Number(r.id), r]));
}

/** Whole snapshots by id. */
async function readTickets(ids: number[]): Promise<Map<number, any>> {
  const rows = await readByIds(
    ids,
    (some): Promise<any[]> =>
      prisma.ticketLog.findMany({ where: { id: { in: some } } }),
  );
  return new Map(rows.map((r) => [Number(r.id), r]));
}

function orderLines(order: any): any[] {
  return (Array.isArray(order?.items) ? order.items : []).map((it: any) => ({
    name: String(it?.name || 'Item'),
    qty: Number(it?.qty || 1),
    unitPrice: Number(it?.unitPrice || 0),
    vatRate: Number(it?.vatRate || 0),
    note: it?.note,
    voided: it?.voidedAt != null || it?.voided === true,
  }));
}

const isLive = (line: any): boolean => !line?.voided;

const isCancelled = (sale: SaleHead | undefined): boolean =>
  sale?.status.toUpperCase() === 'VOID';

/**
 * Every waiter's sittings in range matched against every settled sale, so a
 * paid table belongs to the waiter who served it whoever took the payment.
 * Staff counts and one waiter's ticket list both read this; matching only
 * one waiter's own payments made the two disagree.
 */
async function staffLedger(input?: { startIso?: string; endIso?: string }) {
  const { startMs, endMs } = rangeMs(input);
  // A table open across midnight is paid "today" but was served "yesterday":
  // look back for the sitting a sale at the start of the range settles.
  const range = {
    startMs: startMs == null ? undefined : startMs - MAX_SITTING_MS,
    endMs,
  };
  const sittings = staffSittings(await readTicketHeads(range));
  const allSales = keepCanonicalPaidOrders(await readSettledSaleHeads(range));
  // Sittings and sales from the hours before the range only settle each
  // other here; the lists and counts show the range itself.
  const inRange = (at: unknown) => ticketLogInRange(at, startMs, endMs);
  const live = sittings.live.filter((r) => inRange(r.createdAt));
  const movedOut = sittings.movedOut.filter((r) => inRange(r.createdAt));
  const sales = allSales.filter((o) => inRange(o.closedAt ?? o.createdAt));
  // A handed-off ticket is not a sale: only live sittings may claim one.
  const matched = matchOrdersToTicketRows(sittings.live, allSales);
  const liveIds = new Set(live.map((r) => r.id));
  const waiterBySitting = new Map(sittings.live.map((r) => [r.id, r.userId]));
  const saleById = new Map(sales.map((o) => [o.id, o]));
  const saleByTicketId = new Map<number, SaleHead>();
  const usedOrderIds = new Set<number>();
  /** Sales in range that settled a sitting begun before it: its waiter's. */
  const servedBy = new Map<number, number>();
  for (const [ticketId, orderId] of matched.orderIdByTicketId) {
    if (liveIds.has(ticketId)) {
      usedOrderIds.add(orderId);
      const sale = saleById.get(orderId);
      if (sale) saleByTicketId.set(ticketId, sale);
    } else {
      const uid = waiterBySitting.get(ticketId);
      if (uid && uid > 0) servedBy.set(orderId, uid);
    }
  }
  return {
    live,
    movedOut,
    /** Sales no sitting in range accounts for (counter, takeaway). */
    loneSales: paidSalesNotOnTickets(
      usedOrderIds,
      sales.map((o) => ({ ...o, orderId: o.id })),
    ),
    saleByTicketId,
    creditedUserId: (sale: SaleHead): number =>
      servedBy.get(sale.id) ?? Number(sale.userId),
  };
}

export async function listAdminTicketCounts(input?: {
  startIso?: string;
  endIso?: string;
}) {
  const { live, movedOut, loneSales, saleByTicketId, creditedUserId } =
    await staffLedger(input);
  const tickets = [...live, ...movedOut];
  const fullyVoided = await fullyVoidedTickets(tickets);
  // Only a sale that holds no total needs its dishes (`settledTotal`).
  const unpriced = await readSales(
    [...saleByTicketId.values(), ...loneSales]
      .filter((sale) => !(sale.total > 0))
      .map((sale) => sale.id),
  );
  const revenueOf = (sale: SaleHead) =>
    settledTotal(sale, orderLines(unpriced.get(sale.id)));

  const users = await prisma.user.findMany({
    where: { role: { not: 'ADMIN' } } as any,
  });

  const openShifts = await prisma.dayShift.findMany({
    where: { closedAt: null },
  });
  const openIds = new Set(openShifts.map((s: any) => s.openedById));

  const counts: Record<number, number> = {};
  const paid: Record<number, number> = {};
  const active: Record<number, number> = {};
  const voids: Record<number, number> = {};
  const transferred: Record<number, number> = {};
  const total: Record<number, number> = {};

  const bump = (bag: Record<number, number>, uid: number, n = 1) => {
    bag[uid] = (bag[uid] ?? 0) + n;
  };

  for (const r of tickets) {
    const uid = r.userId;
    if (!Number.isInteger(uid) || uid <= 0) continue;
    bump(counts, uid);

    const sale = saleByTicketId.get(r.id);
    const status = resolveAdminTicketStatus({
      isVoided:
        fullyVoided.has(r.id) ||
        /\bVOIDED\b/.test(String(r.note || '').toUpperCase()) ||
        isCancelled(sale),
      isTransferred: isTransferredOutNote(r.note),
      isPaid: Boolean(sale),
    });

    if (status === 'VOIDED') bump(voids, uid);
    else if (status === 'ACTIVE') bump(active, uid);
    else if (status === 'TRANSFERRED') bump(transferred, uid);
    else bump(paid, uid);

    // Revenue is settled money only — open/abandoned tickets stay out.
    if (status === 'PAID' && sale) {
      bump(total, uid, revenueOf(sale));
    }
  }

  for (const sale of loneSales) {
    const uid = creditedUserId(sale);
    if (!Number.isInteger(uid) || uid <= 0) continue;
    bump(counts, uid);
    if (isCancelled(sale)) {
      bump(voids, uid);
    } else {
      bump(paid, uid);
      bump(total, uid, revenueOf(sale));
    }
  }

  return users.map((u: any) => ({
    id: u.id,
    name: u.displayName,
    active: openIds.has(u.id),
    tickets: counts[u.id] ?? 0,
    paid: paid[u.id] ?? 0,
    activeTickets: active[u.id] ?? 0,
    voids: voids[u.id] ?? 0,
    transferred: transferred[u.id] ?? 0,
    /** @deprecated use transferred — kept for older clients */
    transfersIn: transferred[u.id] ?? 0,
    total: roundMoney(total[u.id] ?? 0),
    /** @deprecated use total */
    revenue: roundMoney(total[u.id] ?? 0),
  }));
}

export async function listAdminTicketsByUser(input?: {
  userId?: number;
  startIso?: string;
  endIso?: string;
  limit?: number;
}) {
  const userId = Number(input?.userId);
  if (!userId) return [];
  const settings = await coreServices.readSettings().catch(() => ({}));
  const vatEnabled = isVatEnabledFromSettings(settings);
  const defaultVatRate = Number((settings as any)?.defaultVatRate || 0);
  const fiscalTin = String((settings as any)?.fiscal?.nipt || '').trim();
  const limit = Math.min(2000, Math.max(1, Number(input?.limit || 500)));
  // Same ledger as the staff counts, then this waiter's slice of it. Matching
  // only this waiter's own payments showed a table a colleague (or the till)
  // took payment for as Active here and Paid on the colleague's page, while
  // the counts credited it to this waiter.
  const { live, movedOut, loneSales, saleByTicketId, creditedUserId } =
    await staffLedger(input);
  const visibleRows = [...live, ...movedOut]
    .filter((r) => r.userId === userId)
    .sort((a, b) => b.id - a.id)
    .slice(0, limit);
  const settledAt = (sale: SaleHead) => Number(sale.closedAt ?? sale.createdAt);
  const visibleSales = loneSales
    .filter((sale) => creditedUserId(sale) === userId)
    .sort((a, b) => settledAt(b) - settledAt(a))
    .slice(0, limit);

  // The bills themselves, only for the rows on the list.
  const tickets = await readTickets(visibleRows.map((r) => r.id));
  const orders = await readSales([
    ...visibleRows.flatMap((r) => saleByTicketId.get(r.id)?.id ?? []),
    ...visibleSales.map((sale) => sale.id),
  ]);
  const saleRow = (orderId: number | undefined) => {
    const order = orderId == null ? undefined : orders.get(orderId);
    return order ? mapOrderToFiscalSaleRow(order, { tin: fiscalTin }) : null;
  };
  /**
   * Net and VAT of a row: of what the guest paid once it is paid, by the
   * rule of the other reports, else of its dishes. A paid bill with a
   * discount showed the VAT of the full price, more than its receipt and
   * its fiscal invoice.
   */
  const netAndVat = (
    status: AdminTicketStatus,
    dishes: any[],
    orderId: number | undefined,
  ): { subtotal: number; vat: number } => {
    const order = orderId == null ? undefined : orders.get(orderId);
    const { net, vat } =
      status === 'PAID' && order
        ? settledFigures(order, orderLines(order), {
            vatEnabled,
            defaultVatRate,
          })
        : sumTicketLinesNetVat(dishes, vatEnabled, defaultVatRate);
    return { subtotal: net, vat };
  };

  const fromLogs = visibleRows.map((head) => {
    const r = tickets.get(head.id) ?? head;
    const items = asTicketLogItems(r.itemsJson) as any[];
    const liveItems = items.filter(isLive);
    const allVoided =
      items.length > 0 && items.every((it: any) => it?.voided === true);
    const paidBy = saleByTicketId.get(head.id);

    const status = resolveAdminTicketStatus({
      isVoided:
        allVoided ||
        /\bVOIDED\b/.test(String(r.note || '').toUpperCase()) ||
        isCancelled(paidBy),
      isTransferred: isTransferredOutNote(r.note),
      isPaid: Boolean(paidBy),
    });

    const parsedTransfer = parseTransferTag(r.note);
    const transfer = parsedTransfer
      ? {
          kind: parsedTransfer.kind,
          fromUserId: parsedTransfer.fromUserId,
          fromUserName: parsedTransfer.fromUserName,
          fromArea: parsedTransfer.fromArea ?? null,
          fromLabel: parsedTransfer.fromLabel ?? null,
          toUserId: parsedTransfer.toUserId ?? null,
          toUserName: parsedTransfer.toUserName ?? null,
          byUserId: parsedTransfer.byUserId,
          byUserName: parsedTransfer.byUserName,
        }
      : null;

    return {
      id: r.id,
      area: r.area,
      tableLabel: r.tableLabel,
      covers: r.covers,
      createdAt: ticketCreatedAtIso(r.createdAt),
      items,
      note: r.note,
      status,
      transfer,
      sale: saleRow(paidBy?.id),
      ...netAndVat(status, liveItems, paidBy?.id),
    };
  });

  const fromOrders = visibleSales.map((head) => {
    const order = orders.get(head.id) ?? head;
    const items = orderLines(order);
    const status: AdminTicketStatus = isCancelled(head) ? 'VOIDED' : 'PAID';
    return {
      id: -head.id,
      area: head.area,
      tableLabel: head.tableLabel,
      covers: head.covers,
      createdAt: ticketCreatedAtIso(head.closedAt ?? head.createdAt),
      items,
      note: order.note ?? null,
      status,
      transfer: null,
      sale: saleRow(head.id),
      ...netAndVat(status, items.filter(isLive), head.id),
    };
  });

  return [...fromLogs, ...fromOrders]
    .sort(
      (a, b) =>
        Date.parse(String(b.createdAt)) - Date.parse(String(a.createdAt)),
    )
    .slice(0, limit);
}
