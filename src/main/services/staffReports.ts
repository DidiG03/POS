/**
 * Staff-facing "my tickets" queries shared by Electron IPC and the LAN API.
 *
 * Tablets used to call `/reports/my/active-tickets` (and paid/voided) after
 * opening Reports, but those routes were never registered on the host HTTP
 * API. The LAN policy then denied them as unknown, which is the same class
 * of miss that bounced waiters back to the PIN screen.
 */

import { keepCanonicalPaidOrders } from '@shared/paidSaleDedupe';
import { prisma } from '@db/client';
import { coreServices } from './core';
import { servingWaiterByOrderToday } from './paidAnalytics';
import { isTransferredOutNote } from './tableTransfer';
import { listOccupiedTables } from './tableOccupancy';
import { settledFigures } from '@shared/salesLedger';
import { ticketCreatedAtIso } from '@shared/ticketLogItems';
import {
  effectiveVatRate,
  latestRowPerSession,
  splitGrossVat,
  sumTicketLinesNetVat,
} from '@shared/ticketRevenue';
import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';

export async function listMyActiveTickets(userId: number): Promise<any[]> {
  if (!userId) return [];
  const occupied = await listOccupiedTables();
  const activeSettings = await coreServices.readSettings().catch(() => ({}));
  const activeVatEnabled = isVatEnabledFromSettings(activeSettings);

  const tickets = await Promise.all(
    occupied.map(async (t) => {
      const { area, label: tableLabel } = t;
      const since = t.openedAt;
      const ownerWhere: any = { area, tableLabel };
      if (since) ownerWhere.createdAt = { gte: since };
      const last = await prisma.ticketLog
        .findFirst({
          where: ownerWhere,
          orderBy: { id: 'desc' },
        })
        .catch(() => null);
      if (!last || Number(last.userId) !== Number(userId)) return null;
      const where: any = { area, tableLabel };
      if (since) where.createdAt = { gte: since };
      const [rows, coversRow, u] = await Promise.all([
        prisma.ticketLog
          .findMany({ where, orderBy: { id: 'asc' }, take: 500 })
          .catch(() => [] as any[]),
        prisma.covers
          .findFirst({
            where: {
              area,
              label: tableLabel,
              ...(since ? { createdAt: { gte: since } as any } : {}),
            },
            orderBy: { id: 'desc' },
          } as any)
          .catch(() => null),
        prisma.user
          .findUnique({ where: { id: last.userId } })
          .catch(() => null),
      ]);
      // Each row is a full snapshot of the check, not the lines added by that
      // send, so flattening them would show every earlier round twice.
      const itemsAll = latestRowPerSession(rows as any[]).flatMap((r: any) =>
        Array.isArray(r.itemsJson) ? (r.itemsJson as any[]) : [],
      );
      const items = itemsAll.filter((it: any) => !it?.voided);
      const { net: subtotal, vat } = sumTicketLinesNetVat(
        items,
        activeVatEnabled,
        Number((activeSettings as any)?.defaultVatRate || 0),
      );
      return {
        kind: 'ACTIVE',
        area,
        tableLabel,
        createdAt: since ? since.toISOString() : last.createdAt.toISOString(),
        paidAt: null,
        covers: coversRow?.covers ?? last.covers ?? null,
        note: rows.find((r: any) => r.note)?.note ?? last.note ?? null,
        userName: u?.displayName ?? null,
        paymentMethod: null,
        vatEnabled: activeVatEnabled,
        items,
        subtotal,
        vat,
        total: subtotal + vat,
      } as any;
    }),
  );

  return (tickets.filter(Boolean) as any[]).sort((a, b) =>
    String(b.createdAt).localeCompare(String(a.createdAt)),
  );
}

export async function listMyPaidTickets(
  userId: number,
  qRaw?: string,
  limitRaw?: number,
): Promise<any[]> {
  const q = String(qRaw || '')
    .trim()
    .toLowerCase();
  const limit = Math.min(200, Math.max(1, Number(limitRaw || 40)));
  if (!userId) return [];

  const take = q ? Math.max(limit, 500) : limit;
  // Today's sales go to the waiter who served the table, as on the staff
  // pages: one settled at the till or by a colleague is this waiter's, and
  // one this waiter only took payment for is not. Older ones keep the payer.
  const servedBy = await servingWaiterByOrderToday();
  const servedIds: number[] = [];
  for (const [orderId, uid] of servedBy)
    if (uid === userId) servedIds.push(orderId);
  const sales = await prisma.order
    .findMany({
      where: {
        status: 'PAID' as any,
        OR: [
          { userId },
          ...(servedIds.length ? [{ id: { in: servedIds } }] : []),
        ],
      } as any,
      orderBy: [{ closedAt: 'desc' }, { id: 'desc' }],
      take: Math.min(1000, Math.max(take * 3, 100)),
      include: {
        items: { orderBy: { sortOrder: 'asc' } },
        payments: { orderBy: { id: 'asc' }, take: 1 },
        user: { select: { displayName: true } },
      },
    })
    .catch((e: unknown) => {
      // An empty list here reads as "no sales today" — the screen must
      // show the failure instead (Reports prints the message).
      console.warn('[reports] paid tickets query failed:', e);
      throw new Error(
        `Could not read paid tickets: ${String((e as any)?.message || e)}`,
      );
    });

  const settings = await coreServices.readSettings().catch(() => ({}));
  const paidVatEnabled = isVatEnabledFromSettings(settings);
  const paidDefaultVatRate = Number((settings as any)?.defaultVatRate || 0);

  const out: any[] = [];
  for (const sale of keepCanonicalPaidOrders(sales as any[])) {
    const served = servedBy.get(Number(sale.id));
    if (served != null && served !== userId) continue;
    const pay = sale.payments?.[0] || null;
    const meta = (pay?.metaJson as any) || {};
    const area = String(sale.area || '');
    const tableLabel = String(sale.tableLabel || '');
    // Lines struck off by a corrective invoice are no longer on the bill.
    const items = Array.isArray(sale.items)
      ? sale.items
          .filter((it: any) => it?.voidedAt == null)
          .map((it: any) => ({
            sku: it.sku,
            name: it.name,
            qty: Number(it.qty || 0),
            unitPrice: Number(it.unitPrice || 0),
            vatRate: Number(it.vatRate || 0),
            note: it.note ?? null,
            station: it.station ?? null,
            categoryName: it.categoryName ?? null,
            courseId: it.courseId ?? null,
            seatId: it.seatId ?? null,
          }))
      : [];
    const userName =
      String(sale.userName || sale.user?.displayName || '').trim() || null;
    const paidAtRaw = sale.closedAt || pay?.paidAt || sale.createdAt;
    const paidAt =
      paidAtRaw instanceof Date
        ? paidAtRaw.toISOString()
        : new Date(paidAtRaw).toISOString();
    const createdAt = paidAt;
    const hay =
      `${area} ${tableLabel} ${String(userName || '')} ${items.map((it: any) => it.name).join(' ')}`.toLowerCase();
    if (q && !hay.includes(q)) continue;
    const serviceChargeAmount = Number(
      sale.serviceChargeAmount ?? meta.serviceChargeAmount ?? 0,
    );
    const discountAmount = Number(
      sale.discountAmount ?? meta.discountAmount ?? 0,
    );
    const fiscalNslf =
      String(pay?.fiscalNslf || meta.fiscalNslf || '').trim() || null;
    const fiscalNivf =
      String(pay?.fiscalNivf || meta.fiscalNivf || '').trim() || null;
    const fiscalEic =
      String(pay?.fiscalEic || meta.fiscalEic || '').trim() || null;
    const fiscalLink = String(meta.fiscalLink || '').trim() || null;
    const fiscalQrCode = String(meta.fiscalQrCode || '').trim() || null;
    const fiscalTin = String(meta.fiscalTin || '').trim() || null;
    const fiscalStatus = String(meta.fiscalStatus || '').trim() || null;
    const fiscalWarning = String(meta.fiscalWarning || '').trim() || null;
    const fiscalEnabled =
      meta.fiscalEnabled === true ||
      Boolean(fiscalNivf) ||
      Boolean(fiscalNslf) ||
      String(fiscalStatus || '').toLowerCase() === 'pending';
    // What the guest paid, split as on the receipt.
    const { net, vat, total } = settledFigures(
      {
        subtotal: sale.subtotal,
        vatAmount: sale.vatAmount,
        total: sale.total,
        serviceChargeAmount,
        discountAmount,
      },
      items,
      { vatEnabled: paidVatEnabled, defaultVatRate: paidDefaultVatRate },
    );
    out.push({
      kind: 'PAID',
      // A reprint names the sale; the till prints its own copy of it.
      orderId: Number(sale.id),
      area,
      tableLabel,
      createdAt,
      paidAt,
      covers: sale.covers ?? null,
      note: sale.note ?? null,
      userName,
      paymentMethod: pay?.method ?? meta.method ?? null,
      vatEnabled: paidVatEnabled,
      serviceChargeEnabled: (meta.serviceChargeEnabled ?? null) as any,
      serviceChargeApplied: (meta.serviceChargeApplied ?? null) as any,
      serviceChargeMode: (meta.serviceChargeMode ?? null) as any,
      serviceChargeValue: (meta.serviceChargeValue ?? null) as any,
      serviceChargeAmount: Number.isFinite(serviceChargeAmount)
        ? serviceChargeAmount
        : null,
      discountType: sale.discountType ?? meta.discountType ?? null,
      discountValue: (meta.discountValue ?? null) as any,
      discountAmount: Number.isFinite(discountAmount) ? discountAmount : null,
      discountReason: sale.discountReason ?? meta.discountReason ?? null,
      fiscalEnabled,
      fiscalNslf,
      fiscalNivf,
      fiscalEic,
      fiscalLink,
      fiscalQrCode,
      fiscalTin,
      fiscalStatus,
      fiscalWarning,
      items,
      subtotal: net,
      vat,
      total,
    });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * A waiter's newest snapshots. The ids come from the index alone: asked for
 * whole rows in this order, SQLite read every ticket the waiter ever sent.
 */
async function newestTicketsOf(userId: number, take: number): Promise<any[]> {
  const newest: Array<{ id: number | bigint }> = await prisma.$queryRawUnsafe(
    `SELECT "id" FROM "TicketLog" WHERE "userId" = ? ORDER BY +"id" DESC LIMIT ?`,
    userId,
    take,
  );
  return prisma.ticketLog.findMany({
    where: { id: { in: newest.map((r) => Number(r.id)) } },
    orderBy: { id: 'desc' },
  });
}

export async function listMyVoidedTickets(
  userId: number,
  limitRaw?: number,
): Promise<any[]> {
  const limit = Math.min(200, Math.max(1, Number(limitRaw || 40)));
  if (!userId) return [];

  const take = Math.min(500, Math.max(limit * 6, 120));
  const [rows, u] = await Promise.all([
    newestTicketsOf(userId, take).catch((e: unknown) => {
      // Same as paid tickets: a failure must not look like "none today".
      console.warn('[reports] voided tickets query failed:', e);
      throw new Error(
        `Could not read voided tickets: ${String((e as any)?.message || e)}`,
      );
    }),
    prisma.user.findUnique({ where: { id: userId } }).catch(() => null),
  ]);

  const voidSettings = await coreServices.readSettings().catch(() => ({}));
  const voidVatEnabled = isVatEnabledFromSettings(voidSettings);
  const voidDefaultVatRate = Number((voidSettings as any)?.defaultVatRate || 0);

  const out: any[] = [];
  // Snapshots repeat every line of the check, so a single voided dish appears
  // on each row written after it — report the sitting once.
  for (const r of latestRowPerSession(rows as any[])) {
    if (Number(r.userId) !== Number(userId)) continue;
    if (isTransferredOutNote(r.note)) continue;
    const itemsAll = Array.isArray(r.itemsJson) ? (r.itemsJson as any[]) : [];
    const voidedItems = itemsAll.filter((it: any) => it?.voided === true);
    if (voidedItems.length === 0) continue;

    const note = String(r.note || '');
    const isFullVoid = itemsAll.every((it: any) => it?.voided === true);

    const grossSubtotal = voidedItems.reduce(
      (s: number, it: any) =>
        s + Number(it.unitPrice || 0) * Number(it.qty || 1),
      0,
    );
    const vat = voidVatEnabled
      ? voidedItems.reduce((s: number, it: any) => {
          const lineGross = Number(it.unitPrice || 0) * Number(it.qty || 1);
          const rate = effectiveVatRate(it.vatRate, voidDefaultVatRate);
          return s + splitGrossVat(lineGross, rate).vat;
        }, 0)
      : 0;
    const subtotal = grossSubtotal - vat;

    out.push({
      kind: isFullVoid ? 'VOIDED_TICKET' : 'VOIDED_ITEMS',
      area: r.area,
      tableLabel: r.tableLabel,
      createdAt: ticketCreatedAtIso(r.createdAt),
      note,
      userName: u?.displayName ?? null,
      covers: r.covers ?? null,
      items: voidedItems,
      totalItems: itemsAll.length,
      voidedCount: voidedItems.length,
      subtotal,
      vat,
      total: grossSubtotal,
    });
    if (out.length >= limit) break;
  }
  return out;
}
