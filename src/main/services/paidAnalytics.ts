/**
 * Analytics over settled sales (Order / OrderItem / Payment).
 * Kitchen TicketLog is only used for void counts.
 */

import { prisma } from '@db/client';
import { saleMethodAmounts } from '@shared/paymentSplits';
import type {
  ReviewDTO,
  ReviewGranularity,
  ReviewRangeInput,
} from '@shared/ipc';
import { latestRowPerSession } from '@shared/ticketRevenue';
import { emptyReviewHeatmap, reviewHeatmapIndex } from '@shared/reviewHeatmap';
import { buildTicketSizeBuckets, spendPerCover } from '@shared/reviewMix';
import { normalizePaymentMethod, settledFigures } from '@shared/salesLedger';
import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';
import { keepCanonicalPaidOrders } from '@shared/paidSaleDedupe';
import { coreServices } from './core';
import { logIgnored } from './logIgnored';
import { roundMoney } from '@shared/pricing';
import { isTransferredOutNote } from './tableTransfer';
import {
  fetchWindows,
  fullyVoidedTickets,
  letOthersRun,
  readInTurn,
  readSaleHeads,
  readSaleLines,
  readTicketHeads,
  storedDateRangeSql,
  type TicketHead,
} from './ledgerReads';
import { matchOrdersToTicketRows } from './adminTickets';
import { MAX_SITTING_MS } from './sittingLimit';

export type PaidSaleLine = {
  name: string;
  qty: number;
  unitPrice: number;
  categoryName: string;
};

export type PaidSale = {
  closedAt: Date;
  userId: number | null;
  area: string;
  tableLabel: string;
  covers: number | null;
  subtotal: number;
  vatAmount: number;
  serviceChargeAmount?: number;
  discountAmount?: number;
  total: number;
  paymentMethod: 'CASH' | 'CARD' | 'MIXED';
  /** Cash and card parts of a MIXED sale (`@shared/paymentSplits`). */
  paymentSplits?: Array<{ method: string; amount: number }>;
  /** False for a partial seat payment; covers count on the closing pay. */
  closeTable: boolean;
  items: PaidSaleLine[];
  /** Ledger row, so a sale can be traced to the sitting it settled. */
  orderId?: number;
};

export type TrendBucket = { label: string; from: Date; to: Date };

const TWO_YEARS_MS = 2 * 365 * 24 * 60 * 60 * 1000;

export function safeFetchRange(
  s: Date,
  e: Date,
): { from: Date; to: Date; capped: boolean } {
  const span = e.getTime() - s.getTime();
  if (span <= TWO_YEARS_MS) return { from: s, to: e, capped: false };
  return { from: new Date(e.getTime() - TWO_YEARS_MS), to: e, capped: true };
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function saleClosesTable(meta: unknown): boolean {
  const m = (meta || {}) as { closeTable?: boolean };
  return m.closeTable !== false;
}

export function paidSaleFromOrderRow(row: any): PaidSale {
  const meta = row?.payments?.[0]?.metaJson ?? {};
  // A line struck off by a corrective invoice is no longer part of the sale:
  // the order's totals were restated without it, so counting it in
  // top-sellers would credit a dish the guest was refunded for.
  const items = (Array.isArray(row?.items) ? row.items : []).filter(
    (it: any) => it?.voidedAt == null,
  );
  const closedAt = row?.closedAt ? new Date(row.closedAt) : new Date();
  const orderId = Number(row?.id);
  return {
    ...(Number.isInteger(orderId) && orderId > 0 ? { orderId } : {}),
    closedAt,
    userId: Number(row?.userId) > 0 ? Number(row.userId) : null,
    area: String(row?.area || ''),
    tableLabel: String(row?.tableLabel || ''),
    covers: Number(row?.covers) > 0 ? Math.floor(Number(row.covers)) : null,
    subtotal: num(row?.subtotal),
    vatAmount: num(row?.vatAmount),
    serviceChargeAmount: num(row?.serviceChargeAmount),
    discountAmount: num(row?.discountAmount),
    total: num(row?.total),
    paymentMethod: normalizePaymentMethod(row?.payments?.[0]?.method),
    ...(Array.isArray((row?.payments?.[0]?.metaJson as any)?.splits)
      ? { paymentSplits: (row.payments[0].metaJson as any).splits }
      : {}),
    closeTable: saleClosesTable(meta),
    items: items.map((it: any) => ({
      name: String(it?.name || 'Item'),
      qty: num(it?.qty),
      unitPrice: num(it?.unitPrice),
      categoryName: String(it?.categoryName || '').trim(),
    })),
  };
}

export function normalizePaidSaleVat(
  sale: PaidSale,
  opts: { vatEnabled: boolean; defaultVatRate?: number },
): PaidSale {
  const { net, vat, total } = settledFigures(sale, sale.items, opts);
  return { ...sale, subtotal: net, vatAmount: vat, total };
}

/**
 * Paid orders in the shape `paidSaleFromOrderRow` reads. Without `lines`,
 * dishes come only with a sale that never stored a total: its total is
 * worked out from them.
 */
async function queryPaidOrderRows(
  from: Date,
  to: Date,
  opts: { userId?: number; lines: boolean },
): Promise<any[]> {
  const range = storedDateRangeSql(from, to, 'o."closedAt"');
  const userSql = opts.userId ? ' AND o."userId" = ?' : '';
  const where = `o."status" = 'PAID' AND ${range.sql}${userSql}`;
  const args = [...range.args, ...(opts.userId ? [opts.userId] : [])];
  const orders = await readSaleHeads(where, args);
  const unpriced = 'NOT CAST(o."total" AS REAL) > 0';
  if (!opts.lines && orders.every((o) => o.total > 0)) return orders;
  const lines = await readSaleLines(
    opts.lines ? where : `${where} AND ${unpriced}`,
    args,
  );
  return orders.map((o) => ({ ...o, items: lines.get(o.id) ?? [] }));
}

type SalesQuery = { from: Date; to: Date; userId?: number };

/**
 * Sales that cannot be read are an error, never "none": the Z report was
 * numbered and kept with zeros, and the owner's screens showed a day
 * without takings.
 */
async function loadPaidSales(
  args: SalesQuery,
  opts: { lines: boolean },
): Promise<PaidSale[]> {
  const safe = safeFetchRange(args.from, args.to);
  const settings = await coreServices.readSettings();
  const vatEnabled = isVatEnabledFromSettings(settings);
  const defaultVatRate = Number((settings as any)?.defaultVatRate || 0);
  const rows = await readInTurn(fetchWindows(safe.from, safe.to), (w) =>
    queryPaidOrderRows(w.from, w.to, { userId: args.userId, ...opts }),
  );
  const kept = keepCanonicalPaidOrders(rows);
  await letOthersRun();
  return kept
    .map(paidSaleFromOrderRow)
    .map((sale) => normalizePaidSaleVat(sale, { vatEnabled, defaultVatRate }));
}

export function fetchPaidSales(args: SalesQuery): Promise<PaidSale[]> {
  return loadPaidSales(args, { lines: true });
}

/**
 * What a sale came to, without its dishes or VAT split: all the charts add
 * up, and a fifth of the reading.
 */
export type SaleTotal = Pick<
  PaidSale,
  'orderId' | 'closedAt' | 'userId' | 'area' | 'tableLabel' | 'total'
>;

function fetchSaleTotals(args: SalesQuery): Promise<SaleTotal[]> {
  return loadPaidSales(args, { lines: false });
}

/** Newest snapshot of each sitting; tables handed over are left out. */
function newestPerSitting(heads: TicketHead[]): TicketHead[] {
  return latestRowPerSession(
    heads.filter((r) => !isTransferredOutNote(r.note)),
  );
}

export async function countVoidedTickets(
  from: Date,
  to: Date,
  opts?: {
    /** Throw instead of answering 0 when the count cannot be read. */
    strict?: boolean;
  },
): Promise<number> {
  const safe = safeFetchRange(from, to);
  try {
    const heads = await readTicketHeads({
      startMs: safe.from.getTime(),
      endMs: safe.to.getTime(),
    });
    return (await fullyVoidedTickets(newestPerSitting(heads))).size;
  } catch (e) {
    if (opts?.strict) throw e;
    return logIgnored('paidAnalytics:voids', 0)(e);
  }
}

/** Under the chart: "2026", "2026-12", or a day as "05.12" (day first). */
export function bucketLabel(d: Date, g: ReviewGranularity): string {
  if (g === 'year') return String(d.getFullYear());
  const month = String(d.getMonth() + 1).padStart(2, '0');
  if (g === 'month') return `${d.getFullYear()}-${month}`;
  return `${String(d.getDate()).padStart(2, '0')}.${month}`;
}

export function bucketStart(d: Date, g: ReviewGranularity): Date {
  const out = new Date(d);
  if (g === 'year') {
    out.setMonth(0, 1);
    out.setHours(0, 0, 0, 0);
  } else if (g === 'month') {
    out.setDate(1);
    out.setHours(0, 0, 0, 0);
  } else {
    out.setHours(0, 0, 0, 0);
  }
  return out;
}

export function nextBucket(d: Date, g: ReviewGranularity): Date {
  const out = new Date(d);
  if (g === 'year') out.setFullYear(out.getFullYear() + 1);
  else if (g === 'month') out.setMonth(out.getMonth() + 1);
  else out.setDate(out.getDate() + 1);
  return out;
}

export function summarizePaidSales(
  sales: PaidSale[],
  s: Date,
  e: Date,
  granularity: ReviewGranularity,
  voidedTickets: number,
) {
  let revenueNet = 0;
  let revenueVat = 0;
  let revenueGross = 0;
  let items = 0;
  let covers = 0;
  const tables = new Set<string>();
  const waiters = new Set<number>();
  const waiterAgg = new Map<
    number,
    {
      userId: number;
      revenue: number;
      items: number;
      orders: number;
      covers: number;
    }
  >();
  const itemAgg = new Map<
    string,
    { name: string; qty: number; revenue: number }
  >();
  const methodAgg: Record<
    'CASH' | 'CARD' | 'MIXED',
    { orders: number; revenue: number }
  > = {
    CASH: { orders: 0, revenue: 0 },
    CARD: { orders: 0, revenue: 0 },
    MIXED: { orders: 0, revenue: 0 },
  };
  const categoryAgg = new Map<
    string,
    { name: string; qty: number; revenue: number }
  >();
  const areaAgg = new Map<
    string,
    { name: string; orders: number; revenue: number }
  >();
  const ticketTotals: number[] = [];

  const seriesIndex = new Map<string, number>();
  const series: {
    label: string;
    bucketIso: string;
    revenue: number;
    orders: number;
  }[] = [];
  let cursor = bucketStart(s, granularity);
  const cap = nextBucket(bucketStart(e, granularity), granularity);
  let guard = 0;
  while (cursor.getTime() < cap.getTime() && guard < 5000) {
    seriesIndex.set(cursor.toISOString(), series.length);
    series.push({
      label: bucketLabel(cursor, granularity),
      bucketIso: cursor.toISOString(),
      revenue: 0,
      orders: 0,
    });
    cursor = nextBucket(cursor, granularity);
    guard += 1;
  }

  const hourly = Array.from({ length: 24 }, (_, h) => ({
    hour: h,
    orders: 0,
    revenue: 0,
  }));
  const weekday = Array.from({ length: 7 }, (_, d) => ({
    dayOfWeek: d,
    orders: 0,
    revenue: 0,
  }));
  const heatmap = emptyReviewHeatmap();

  let orders = 0;
  let bucketFromMs = NaN;
  let bucketToMs = NaN;
  let bucketIdx: number | undefined;
  for (const sale of sales) {
    const when = sale.closedAt;
    if (when.getTime() < s.getTime() || when.getTime() > e.getTime()) continue;

    const rowGross = sale.total;
    // A weighed portion (0.335 kg) is one item sold, not a third of one.
    const rowItems = sale.items.reduce(
      (n, it) => n + (Number.isInteger(num(it.qty)) ? num(it.qty) : 1),
      0,
    );
    revenueNet += sale.subtotal;
    revenueVat += sale.vatAmount;
    revenueGross += rowGross;
    items += rowItems;
    orders += 1;
    ticketTotals.push(rowGross);

    // A cash-and-card sale counts its cash part as cash and its card part
    // as card (`@shared/paymentSplits`).
    for (const part of saleMethodAmounts(
      sale.paymentMethod,
      rowGross,
      sale.paymentSplits,
    )) {
      const m = (part.method in methodAgg ? part.method : 'MIXED') as
        | 'CASH'
        | 'CARD'
        | 'MIXED';
      methodAgg[m].orders += 1;
      methodAgg[m].revenue += part.amount;
    }

    const areaName = String(sale.area || '').trim();
    const area = areaAgg.get(areaName) || {
      name: areaName,
      orders: 0,
      revenue: 0,
    };
    area.orders += 1;
    area.revenue += rowGross;
    areaAgg.set(areaName, area);

    const cov = sale.closeTable ? Number(sale.covers || 0) : 0;
    if (Number.isFinite(cov) && cov > 0) covers += cov;

    tables.add(`${sale.area}|${sale.tableLabel}`);
    const wid = sale.userId;
    if (wid) {
      waiters.add(wid);
      const w = waiterAgg.get(wid) || {
        userId: wid,
        revenue: 0,
        items: 0,
        orders: 0,
        covers: 0,
      };
      w.revenue += rowGross;
      w.items += rowItems;
      w.orders += 1;
      w.covers += Number.isFinite(cov) && cov > 0 ? cov : 0;
      waiterAgg.set(wid, w);
    }

    for (const it of sale.items) {
      const qty = num(it.qty);
      const lineGross = qty * num(it.unitPrice);
      const name = it.name || 'Item';
      const e2 = itemAgg.get(name) || { name, qty: 0, revenue: 0 };
      e2.qty += qty;
      e2.revenue += lineGross;
      itemAgg.set(name, e2);
      const catName = String(it.categoryName || '').trim();
      const cat = categoryAgg.get(catName) || {
        name: catName,
        qty: 0,
        revenue: 0,
      };
      cat.qty += qty;
      cat.revenue += lineGross;
      categoryAgg.set(catName, cat);
    }

    const hour = when.getHours();
    const dow = when.getDay();
    hourly[hour].orders += 1;
    hourly[hour].revenue += rowGross;
    weekday[dow].orders += 1;
    weekday[dow].revenue += rowGross;
    const heat = heatmap[reviewHeatmapIndex(dow, hour)];
    heat.orders += 1;
    heat.revenue += rowGross;

    // Sales arrive in time order, so the bucket rarely changes; a Date and
    // an ISO string per sale was most of a year-long review's main-thread time.
    const at = when.getTime();
    if (!(at >= bucketFromMs && at < bucketToMs)) {
      const start = bucketStart(when, granularity);
      bucketFromMs = start.getTime();
      bucketToMs = nextBucket(start, granularity).getTime();
      bucketIdx = seriesIndex.get(start.toISOString());
    }
    const idx = bucketIdx;
    if (idx != null) {
      series[idx].revenue += rowGross;
      series[idx].orders += 1;
    }
  }

  return {
    summary: {
      startIso: s.toISOString(),
      endIso: e.toISOString(),
      revenueGross: roundMoney(revenueGross),
      revenueNet: roundMoney(revenueNet),
      revenueVat: roundMoney(revenueVat),
      orders,
      items,
      covers,
      avgTicket: orders > 0 ? roundMoney(revenueGross / orders) : 0,
      avgItemsPerTicket: orders > 0 ? items / orders : 0,
      avgSpendPerCover: roundMoney(spendPerCover(revenueGross, covers)),
      uniqueTables: tables.size,
      uniqueWaiters: waiters.size,
      voidedTickets,
    },
    series,
    waiterAgg,
    itemAgg,
    hourly,
    weekday,
    heatmap,
    byMethod: (['CASH', 'CARD', 'MIXED'] as const).map((method) => ({
      method,
      orders: methodAgg[method].orders,
      revenue: roundMoney(methodAgg[method].revenue),
    })),
    byCategory: Array.from(categoryAgg.values())
      .map((c) => ({
        name: c.name,
        qty: c.qty,
        revenue: roundMoney(c.revenue),
      }))
      .sort((a, b) => b.revenue - a.revenue),
    byArea: Array.from(areaAgg.values())
      .map((a) => ({
        name: a.name,
        orders: a.orders,
        revenue: roundMoney(a.revenue),
      }))
      .sort((a, b) => b.revenue - a.revenue),
    ticketSizes: buildTicketSizeBuckets(ticketTotals).map((b) => ({
      min: b.min,
      max: b.max,
      orders: b.orders,
      revenue: roundMoney(b.revenue),
    })),
  };
}

export function topSellingFromSales(
  sales: PaidSale[],
): { name: string; qty: number; revenue: number } | null {
  const map = new Map<string, { qty: number; revenue: number }>();
  for (const sale of sales) {
    for (const it of sale.items) {
      const name = it.name || 'Item';
      const qty = num(it.qty);
      const revenue = qty * num(it.unitPrice);
      const entry = map.get(name) || { qty: 0, revenue: 0 };
      entry.qty += qty;
      entry.revenue += revenue;
      map.set(name, entry);
    }
  }
  let best: { name: string; qty: number; revenue: number } | null = null;
  for (const [name, v] of map.entries()) {
    if (!best || v.qty > best.qty)
      best = { name, qty: v.qty, revenue: v.revenue };
  }
  return best;
}

export function fillTrendPoints(
  sales: Pick<PaidSale, 'closedAt' | 'total'>[],
  buckets: TrendBucket[],
): { label: string; total: number; orders: number }[] {
  const result = buckets.map((b) => ({ label: b.label, total: 0, orders: 0 }));
  for (const sale of sales) {
    const when = sale.closedAt;
    const idx = buckets.findIndex((b) => when >= b.from && when <= b.to);
    if (idx === -1) continue;
    result[idx].total += sale.total;
    result[idx].orders += 1;
  }
  return result;
}

export function sumPaidRevenue(
  sales: PaidSale[],
  opts?: { vatEnabled?: boolean },
): {
  revenueNet: number;
  revenueVat: number;
  revenueGross: number;
} {
  let revenueNet = 0;
  let revenueVat = 0;
  let revenueGross = 0;
  for (const sale of sales) {
    revenueNet += sale.subtotal;
    revenueVat += sale.vatAmount;
    revenueGross += sale.total;
  }
  const gross = roundMoney(revenueGross);
  // When fiskalizimi/VAT is off, headline revenue matches ticket totals (gross).
  if (opts?.vatEnabled === false) {
    return { revenueNet: gross, revenueVat: 0, revenueGross: gross };
  }
  return {
    revenueNet: roundMoney(revenueNet),
    revenueVat: roundMoney(revenueVat),
    revenueGross: gross,
  };
}

export function buildSalesTrendBuckets(
  range: 'daily' | 'weekly' | 'monthly',
): TrendBucket[] {
  const today = new Date(new Date().setHours(0, 0, 0, 0));
  const buckets: TrendBucket[] = [];
  if (range === 'daily') {
    // Calendar days, not 86400000 ms: across the spring clock change that
    // started the chart a day early and skipped the change day.
    for (let i = 0; i < 14; i++) {
      const d = new Date(today);
      d.setDate(today.getDate() - 13 + i);
      const from = new Date(d.setHours(0, 0, 0, 0));
      const to = new Date(d.setHours(23, 59, 59, 999));
      buckets.push({ label: bucketLabel(from, 'day'), from, to });
    }
  } else if (range === 'weekly') {
    for (let i = 0; i < 12; i++) {
      const from = new Date(today);
      from.setDate(today.getDate() - 7 * 11 + i * 7);
      const to = new Date(from);
      to.setDate(from.getDate() + 6);
      from.setHours(0, 0, 0, 0);
      to.setHours(23, 59, 59, 999);
      const oneJan = new Date(from.getFullYear(), 0, 1);
      const week = Math.ceil(
        ((from.getTime() - oneJan.getTime()) / 86400000 + oneJan.getDay() + 1) /
          7,
      );
      const label = `${from.getFullYear()}-W${String(week).padStart(2, '0')}`;
      buckets.push({ label, from, to });
    }
  } else {
    const startYear = today.getFullYear();
    let m = today.getMonth() - 11;
    for (let i = 0; i < 12; i++, m++) {
      const year = startYear + Math.floor(m / 12);
      const month = ((m % 12) + 12) % 12;
      const from = new Date(year, month, 1, 0, 0, 0, 0);
      const to = new Date(year, month + 1, 0, 23, 59, 59, 999);
      buckets.push({ label: bucketLabel(from, 'month'), from, to });
    }
  }
  return buckets;
}

function parseRange(s?: string | null, e?: string | null) {
  if (!s || !e) return null;
  const start = new Date(s);
  const end = new Date(e);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) {
    return null;
  }
  if (start.getTime() > end.getTime()) return null;
  return { start, end };
}

function todayRange(): { start: Date; end: Date } {
  const s = new Date();
  s.setHours(0, 0, 0, 0);
  const e = new Date();
  e.setHours(23, 59, 59, 999);
  return { start: s, end: e };
}

type SittingLedger = {
  sittings: Array<
    Pick<TicketHead, 'id' | 'userId' | 'area' | 'tableLabel' | 'createdAt'>
  >;
  /** Voided sales in range, and every sale in the lookback before it: each
   *  settled a sitting that a later sale must not take. */
  voids: Array<{
    id: number;
    area: string;
    tableLabel: string;
    closedAt: Date;
  }>;
};

/**
 * Table sittings and voided sales in range, for matching sales to the waiter
 * who served them. Same sittings as the staff lists.
 */
async function loadSittingLedger(
  from: Date,
  to: Date,
): Promise<Omit<SittingLedger, 'sittings'> & { sittings: TicketHead[] }> {
  // A table served before midnight is paid after it: look back for its sitting.
  const lookback = new Date(from.getTime() - MAX_SITTING_MS);
  const heads = await readTicketHeads({
    startMs: lookback.getTime(),
    endMs: to.getTime(),
  });
  const closed = storedDateRangeSql(from, to, 'o."closedAt"');
  const before = storedDateRangeSql(
    lookback,
    new Date(from.getTime() - 1),
    'o."closedAt"',
  );
  const settled = await readSaleHeads(
    `(o."status" = 'VOID' AND ${closed.sql})
       OR (o."status" IN ('PAID', 'VOID') AND ${before.sql})`,
    [...closed.args, ...before.args],
  );
  return {
    sittings: newestPerSitting(heads),
    voids: settled.flatMap((o) =>
      o.closedAt ? [{ ...o, closedAt: o.closedAt }] : [],
    ),
  };
}

/**
 * Credit each sale to the waiter whose table it settled, as the staff lists
 * do. `Order.userId` is whoever was signed in where the payment was taken,
 * so a venue that settles at the till showed the admin with every sale.
 * A sale on no sitting (counter, takeaway) keeps the payer.
 */
export function creditServingWaiters<T extends SaleTotal>(
  sales: T[],
  ledger: SittingLedger,
): T[] {
  if (sales.length === 0 || ledger.sittings.length === 0) return sales;
  const orders = [
    ...sales.flatMap((s) =>
      s.orderId
        ? [
            {
              id: s.orderId,
              area: s.area,
              tableLabel: s.tableLabel,
              closedAt: s.closedAt,
            },
          ]
        : [],
    ),
    ...ledger.voids,
  ];
  const { orderIdByTicketId } = matchOrdersToTicketRows(
    ledger.sittings,
    orders,
  );
  const waiterBySittingId = new Map(
    ledger.sittings.map((r) => [r.id, r.userId] as const),
  );
  const servedBy = new Map<number, number>();
  for (const [sittingId, orderId] of orderIdByTicketId) {
    const uid = waiterBySittingId.get(sittingId);
    if (uid && uid > 0) servedBy.set(orderId, uid);
  }
  return sales.map((s) => {
    const uid = s.orderId ? servedBy.get(s.orderId) : undefined;
    return uid && uid !== s.userId ? { ...s, userId: uid } : s;
  });
}

async function servedSales<T extends SaleTotal>(
  sales: Promise<T[]>,
  from: Date,
  to: Date,
): Promise<T[]> {
  const [list, ledger] = await Promise.all([
    sales,
    loadSittingLedger(from, to).catch(
      logIgnored('paidAnalytics:sittings', null),
    ),
  ]);
  await letOthersRun();
  return ledger ? creditServingWaiters(list, ledger) : list;
}

/** Sales by serving waiter, and the voided tickets, from one read. */
async function servedSalesAndVoids(
  from: Date,
  to: Date,
): Promise<{ sales: PaidSale[]; voidedTickets: number }> {
  const [sales, ledger] = await Promise.all([
    fetchPaidSales({ from, to }),
    loadSittingLedger(from, to).catch(
      logIgnored('paidAnalytics:sittings', null),
    ),
  ]);
  if (!ledger) return { sales, voidedTickets: 0 };
  const inRange = ledger.sittings.filter((s) => s.createdAt >= from);
  return {
    sales: creditServingWaiters(sales, ledger),
    voidedTickets: (await fullyVoidedTickets(inRange)).size,
  };
}

/**
 * One waiter's sales in range, credited by the tables they served (as the
 * staff lists and Review do), not by the device that took payment. Reads
 * every waiter's sales for the range, since a table this waiter served may
 * have been settled by a colleague or at the till.
 */
export async function fetchServedSales(args: {
  from: Date;
  to: Date;
  userId: number;
}): Promise<PaidSale[]> {
  const sales = await servedSales(
    fetchPaidSales({ from: args.from, to: args.to }),
    args.from,
    args.to,
  );
  return sales.filter((s) => s.userId === args.userId);
}

const SERVED_BY_TTL_MS = 5_000;
let servedByCache: {
  key: string;
  at: number;
  map: Promise<Map<number, number>>;
} | null = null;

/**
 * Who served each sale settled since the start of today, by order id. The
 * waiter's paid list polls this from every phone on the Reports tab, so a
 * few seconds of reuse keeps the till from redoing it per phone.
 */
export function servingWaiterByOrderToday(): Promise<Map<number, number>> {
  const from = new Date(new Date().setHours(0, 0, 0, 0));
  const key = String(from.getTime());
  const now = Date.now();
  if (servedByCache?.key === key && now - servedByCache.at < SERVED_BY_TTL_MS) {
    return servedByCache.map;
  }
  const to = new Date();
  const map = servedSales(fetchSaleTotals({ from, to }), from, to)
    .then((sales) => {
      const out = new Map<number, number>();
      for (const s of sales)
        if (s.orderId && s.userId) out.set(s.orderId, s.userId);
      return out;
    })
    .catch(() => new Map<number, number>());
  servedByCache = { key, at: now, map };
  return map;
}

type TrendRange = 'daily' | 'weekly' | 'monthly';
type TrendPoints = ReturnType<typeof fillTrendPoints>;

/** Bars worked out together: about a month, so a year does not hold up phones. */
const BARS_PER_PIECE = { daily: 31, weekly: 4, monthly: 1 };

const TREND_TTL_MS = 10_000;
/** Every waiter's points, by waiter: all phones ask for the same period. */
let servedTrends: {
  key: string;
  at: number;
  points: Promise<Map<number, TrendPoints>>;
} | null = null;

async function readServedTrends(
  range: TrendRange,
  buckets: TrendBucket[],
): Promise<Map<number, TrendPoints>> {
  const byWaiter = new Map<number, SaleTotal[]>();
  for (let i = 0; i < buckets.length; i += BARS_PER_PIECE[range]) {
    const piece = buckets.slice(i, i + BARS_PER_PIECE[range]);
    const from = piece[0].from;
    const to = piece[piece.length - 1].to;
    const sales = await servedSales(fetchSaleTotals({ from, to }), from, to);
    for (const sale of sales) {
      if (!sale.userId) continue;
      const list = byWaiter.get(sale.userId);
      if (list) list.push(sale);
      else byWaiter.set(sale.userId, [sale]);
    }
  }
  return new Map(
    [...byWaiter].map(([id, sales]) => [id, fillTrendPoints(sales, buckets)]),
  );
}

type SalesTrend = { range: TrendRange; points: TrendPoints };

function trendRange(raw: unknown): TrendRange {
  return raw === 'weekly' || raw === 'monthly' ? raw : 'daily';
}

/** The venue's sales chart by day, week or month. */
export async function venueSalesTrend(rangeRaw: unknown): Promise<SalesTrend> {
  const range = trendRange(rangeRaw);
  const buckets = buildSalesTrendBuckets(range);
  const sales = await fetchSaleTotals({
    from: buckets[0].from,
    to: buckets[buckets.length - 1].to,
  });
  return { range, points: fillTrendPoints(sales, buckets) };
}

/** The same chart of what one waiter served. */
export async function waiterSalesTrend(
  rangeRaw: unknown,
  userId: number,
): Promise<SalesTrend> {
  const range = trendRange(rangeRaw);
  if (!userId) return { range, points: [] };
  const buckets = buildSalesTrendBuckets(range);
  const key = `${range}|${buckets[0].from.getTime()}`;
  const now = Date.now();
  if (servedTrends?.key !== key || now - servedTrends.at >= TREND_TTL_MS) {
    servedTrends = { key, at: now, points: readServedTrends(range, buckets) };
  }
  const mine = (await servedTrends.points).get(userId);
  return { range, points: mine ?? fillTrendPoints([], buckets) };
}

export async function getAdminReview(
  input: ReviewRangeInput | null | undefined,
): Promise<ReviewDTO> {
  const settings = await coreServices.readSettings().catch(() => ({}));
  const fiscalVatEnabled = isVatEnabledFromSettings(settings);
  const granularity: ReviewGranularity =
    input?.granularity === 'month' || input?.granularity === 'year'
      ? input.granularity
      : 'day';

  const current =
    parseRange(input?.currentStartIso, input?.currentEndIso) ?? todayRange();
  const curStart = current.start;
  const curEnd = current.end;
  const compare = parseRange(input?.compareStartIso, input?.compareEndIso);

  const [curServed, cmpServed, allUsers, shifts] = await Promise.all([
    servedSalesAndVoids(curStart, curEnd),
    compare ? servedSalesAndVoids(compare.start, compare.end) : null,
    prisma.user
      .findMany({
        select: { id: true, displayName: true, role: true, active: true },
      })
      .catch(() => []),
    prisma.dayShift
      .findMany({
        where: {
          OR: [
            { closedAt: null, openedAt: { lte: curEnd } },
            {
              openedAt: { lte: curEnd },
              closedAt: { gte: curStart },
            },
          ],
        },
        select: { openedById: true, openedAt: true, closedAt: true },
      })
      .catch(
        () =>
          [] as {
            openedById: number;
            openedAt: Date;
            closedAt: Date | null;
          }[],
      ),
  ]);

  const cur = summarizePaidSales(
    curServed.sales,
    curStart,
    curEnd,
    granularity,
    curServed.voidedTickets,
  );
  const cmp =
    compare && cmpServed
      ? summarizePaidSales(
          cmpServed.sales,
          compare.start,
          compare.end,
          granularity,
          cmpServed.voidedTickets,
        )
      : null;

  const hoursByUser = new Map<number, number>();
  for (const sh of shifts as any[]) {
    const opened = new Date(sh.openedAt).getTime();
    const closed = sh.closedAt ? new Date(sh.closedAt).getTime() : Date.now();
    const overlapStart = Math.max(opened, curStart.getTime());
    const overlapEnd = Math.min(closed, curEnd.getTime());
    if (overlapEnd <= overlapStart) continue;
    const hrs = (overlapEnd - overlapStart) / 36e5;
    hoursByUser.set(
      Number(sh.openedById),
      (hoursByUser.get(Number(sh.openedById)) || 0) + hrs,
    );
  }

  const userById = new Map<
    number,
    { displayName: string; role: string; active: boolean }
  >();
  for (const u of allUsers as any[]) {
    userById.set(Number(u.id), {
      displayName: String(u.displayName || `#${u.id}`),
      role: String(u.role || ''),
      active: Boolean(u.active),
    });
  }
  for (const id of cur.waiterAgg.keys()) {
    if (!userById.has(id)) {
      userById.set(id, {
        displayName: `User #${id}`,
        role: 'UNKNOWN',
        active: false,
      });
    }
  }

  const waiters = Array.from(cur.waiterAgg.values())
    .map((w) => {
      const meta = userById.get(w.userId)!;
      const hours = hoursByUser.get(w.userId) || 0;
      return {
        userId: w.userId,
        name: meta.displayName,
        role: meta.role,
        active: meta.active,
        orders: w.orders,
        items: w.items,
        revenue: w.revenue,
        covers: w.covers,
        avgTicket: w.orders > 0 ? w.revenue / w.orders : 0,
        hoursWorked: Math.round(hours * 100) / 100,
        revenuePerHour: hours > 0 ? w.revenue / hours : 0,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  const topItems = Array.from(cur.itemAgg.values())
    .sort(
      (a, b) =>
        b.revenue - a.revenue || b.qty - a.qty || a.name.localeCompare(b.name),
    )
    .slice(0, 15);

  return {
    granularity,
    fiscalEnabled: fiscalVatEnabled,
    current: cur.summary,
    compare: cmp?.summary ?? null,
    series: {
      current: cur.series,
      compare: cmp?.series ?? null,
    },
    topItems,
    waiters,
    hourly: cur.hourly,
    weekday: cur.weekday,
    heatmap: cur.heatmap,
    byMethod: cur.byMethod,
    byCategory: cur.byCategory,
    byArea: cur.byArea,
    ticketSizes: cur.ticketSizes,
  };
}
