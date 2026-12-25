/**
 * Pure helpers for the till sales ledger.
 *
 * A settled payment is one Order + its OrderItems + one Payment.
 * PrintJob stays the printer instruction; TicketLog stays the kitchen audit.
 */

import { isStoreCounterArea } from './editionCapabilities';
import { roundMoney, sumLineItemsGross } from './pricing';
import { splitChargedNetVat } from './ticketRevenue';
import { resolveVatEnabledFromMeta } from './vatFromFiscal';

export type LedgerPaymentMethod = 'CASH' | 'CARD' | 'MIXED';
export type LedgerOrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';

export type LedgerLineInput = {
  sku?: string | null;
  name?: string | null;
  qty?: number | null;
  unitPrice?: number | null;
  vatRate?: number | null;
  note?: string | null;
  station?: string | null;
  categoryName?: string | null;
  courseId?: string | null;
  seatId?: string | null;
  voided?: boolean | null;
};

export type LedgerSaleFigures = {
  subtotal: number;
  vat: number;
  discountAmount: number;
  serviceChargeAmount: number;
  total: number;
  method: LedgerPaymentMethod;
  vatEnabled: boolean;
};

export function isPaymentPayload(payload: unknown): boolean {
  const meta = (payload as { meta?: { kind?: string } } | null)?.meta;
  return String(meta?.kind || '').toUpperCase() === 'PAYMENT';
}

export function normalizePaymentMethod(raw: unknown): LedgerPaymentMethod {
  const v = String(raw || '')
    .trim()
    .toUpperCase();
  if (v === 'CASH' || v === 'CARD' || v === 'MIXED') return v;
  return 'MIXED';
}

export function orderTypeFromArea(area?: string | null): LedgerOrderType {
  return isStoreCounterArea(area) ? 'TAKEAWAY' : 'DINE_IN';
}

export function parsePaidAt(raw: unknown, fallback: Date = new Date()): Date {
  if (raw instanceof Date && Number.isFinite(raw.getTime())) return raw;
  const s = String(raw || '').trim();
  if (s) {
    const d = new Date(s);
    if (Number.isFinite(d.getTime())) return d;
  }
  return fallback;
}

/**
 * What a settled sale came to. A row that stored no total is worth its
 * dishes plus service, less the discount. A bill on the house stores 0 too,
 * and only its discount tells them apart: valued by its dishes alone, it
 * went into the Z report's cash at full price.
 */
export function settledTotal(
  sale: {
    total?: unknown;
    serviceChargeAmount?: unknown;
    discountAmount?: unknown;
  },
  items: unknown,
): number {
  const stored = Number(sale.total);
  if (stored > 0) return roundMoney(stored);
  const service = Number(sale.serviceChargeAmount) || 0;
  const discount = Number(sale.discountAmount) || 0;
  return Math.max(0, roundMoney(sumLineItemsGross(items) + service - discount));
}

/**
 * {@link settledTotal} split into net and VAT: as stored with the sale,
 * else worked out from its lines for the amount the guest paid. With VAT
 * off all of it is net.
 */
export function settledFigures(
  sale: Parameters<typeof settledTotal>[0] & {
    subtotal?: unknown;
    vatAmount?: unknown;
  },
  items: unknown,
  opts: { vatEnabled: boolean; defaultVatRate?: number },
): { net: number; vat: number; total: number } {
  const total = settledTotal(sale, items);
  if (!opts.vatEnabled) return { net: total, vat: 0, total };
  const storedVat = Number(sale.vatAmount);
  if (storedVat > 0 && Number(sale.total) > 0) {
    return { net: Number(sale.subtotal) || 0, vat: storedVat, total };
  }
  const split = splitChargedNetVat(
    items,
    total,
    true,
    Number(opts.defaultVatRate) || 0,
  );
  return { net: roundMoney(split.net), vat: roundMoney(split.vat), total };
}

export function saleFiguresFromPayload(
  payload: unknown,
  settings?: unknown,
): LedgerSaleFigures {
  const p = (payload as any) || {};
  const meta = (p?.meta as any) || {};
  const items = Array.isArray(p?.items) ? p.items : [];
  const vatEnabled = resolveVatEnabledFromMeta(meta, settings);
  const defaultVatRate = Number((settings as any)?.defaultVatRate || 0);
  const serviceChargeAmount = roundMoney(meta.serviceChargeAmount || 0);
  const discountAmount = roundMoney(meta.discountAmount || 0);
  const totalAfter = Number(meta.totalAfter);
  const total = Number.isFinite(totalAfter)
    ? Math.max(0, roundMoney(totalAfter))
    : settledTotal({ serviceChargeAmount, discountAmount }, items);
  // VAT on the amount charged (after discount / service charge), as filed.
  const { vat } = splitChargedNetVat(items, total, vatEnabled, defaultVatRate);
  // Round the VAT, then net is what is left: rounding both on their own
  // filed net + VAT a cent off the total.
  const vatRounded = roundMoney(vat);
  return {
    subtotal: roundMoney(total - vatRounded),
    vat: vatRounded,
    discountAmount,
    serviceChargeAmount,
    total,
    method: normalizePaymentMethod(meta.method || meta.paymentMethod),
    vatEnabled,
  };
}

export function ledgerLinesFromPayload(payload: unknown): LedgerLineInput[] {
  const items = Array.isArray((payload as any)?.items)
    ? ((payload as any).items as any[])
    : [];
  const out: LedgerLineInput[] = [];
  for (const it of items) {
    if (it?.voided) continue;
    const qty = Number(it?.qty || 0);
    if (!Number.isFinite(qty) || qty <= 0) continue;
    out.push({
      sku: it?.sku ?? null,
      name: it?.name ?? null,
      qty,
      unitPrice: Number(it?.unitPrice || 0),
      vatRate: it?.vatRate ?? null,
      note: it?.note ?? null,
      station: it?.station ?? null,
      categoryName: it?.categoryName ?? null,
      courseId: it?.courseId ?? null,
      seatId: it?.seatId ?? null,
    });
  }
  return out;
}

export function cashChangeDue(amountPaid: unknown, total: number): number {
  const tendered = Number(amountPaid);
  if (!Number.isFinite(tendered) || tendered <= 0) return 0;
  return roundMoney(Math.max(0, tendered - Number(total || 0)));
}
