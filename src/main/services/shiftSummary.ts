import type { SettingsDTO } from '@shared/ipc';
import { keepCanonicalPaidOrders } from '@shared/paidSaleDedupe';
import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';
import { prisma } from '@db/client';
import { roundMoney } from '@shared/money';
import { coreServices } from './core';
import { cashCountAtClockOut, cashCountResult } from '@shared/cashCount';
import { saleMethodAmounts } from '@shared/paymentSplits';
import { notifyAdminsAndActor } from './adminAlerts';
import { logIgnored } from './logIgnored';
import type { ShiftClosePrintSummary } from '../print';
import { dispatchTicket, pickActiveReceiptProfile } from './printDispatcher';

export type { ShiftClosePrintSummary };

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export async function computeShiftPaidTotals(args: {
  userId: number;
  openedAt: Date;
  closedAt: Date;
}): Promise<ShiftClosePrintSummary> {
  const user = await prisma.user
    .findUnique({
      where: { id: args.userId },
      select: { displayName: true },
    })
    .catch(() => null);
  const settings = await coreServices.readSettings().catch(() => ({}));
  const fiscalVatEnabled = isVatEnabledFromSettings(settings);

  // Sales that cannot be read are an error: a slip saying 0 also told the
  // admins that all the cash the waiter had counted was too much.
  const sales = await prisma.order.findMany({
    where: {
      status: 'PAID' as any,
      userId: args.userId,
      closedAt: { gte: args.openedAt, lte: args.closedAt },
    } as any,
    orderBy: { closedAt: 'asc' },
    include: {
      payments: { select: { method: true, amount: true, metaJson: true } },
    },
  });

  let revenueVat = 0;
  let revenueGross = 0;
  let orders = 0;
  const byMethod = new Map<string, number>();

  for (const sale of keepCanonicalPaidOrders(sales as any[])) {
    const vat = num(sale.vatAmount);
    const total = num(sale.total);
    const method = String(sale.payments?.[0]?.method || '').toUpperCase();
    revenueVat += vat;
    revenueGross += total;
    orders += 1;
    // A cash-and-card sale counts each part under its own method, so the
    // cash count compares against the cash actually taken.
    if (method) {
      for (const part of saleMethodAmounts(
        method,
        total,
        (sale.payments?.[0]?.metaJson as any)?.splits,
      )) {
        byMethod.set(
          part.method,
          (byMethod.get(part.method) || 0) + part.amount,
        );
      }
    }
  }

  return {
    waiterName: String(user?.displayName || `#${args.userId}`),
    openedAtIso: args.openedAt.toISOString(),
    closedAtIso: args.closedAt.toISOString(),
    orders,
    // Gross to the cent, VAT to the cent, net what is left — so the slip's
    // lines add up like the receipts they summarise.
    revenueNet: roundMoney(roundMoney(revenueGross) - roundMoney(revenueVat)),
    revenueVat: roundMoney(revenueVat),
    revenueGross: roundMoney(revenueGross),
    vatEnabled: fiscalVatEnabled,
    byMethod: Array.from(byMethod.entries()).map(([method, amount]) => ({
      method,
      amount: roundMoney(amount),
    })),
  };
}

/** Print shift-close slip on the receipt printer; never throws. */
export async function printShiftCloseReceipt(
  summary: ShiftClosePrintSummary,
  settings: SettingsDTO,
): Promise<{ printed: boolean; error?: string }> {
  try {
    if (!pickActiveReceiptProfile(settings)) {
      return { printed: false, error: 'No printer configured' };
    }
    await dispatchTicket(
      {
        area: 'SHIFT',
        tableLabel: 'CLOSE',
        items: [{ name: 'Shift report', qty: 1, unitPrice: 0 }],
        printedAtIso: summary.closedAtIso,
        userName: summary.waiterName,
        meta: { kind: 'SHIFT_CLOSE', shiftSummary: summary },
      },
      settings,
      { persistRetryOnTransientFailure: true },
    );
    return { printed: true };
  } catch (e) {
    console.warn('[shiftSummary] print failed:', e);
    return {
      printed: false,
      error: String((e as Error)?.message || e || 'print failed'),
    };
  }
}

/**
 * Paid totals for this waiter's calendar day (or open shift if it started
 * today), printed as the same shift-summary slip used on clock-out.
 */
export async function printMyDaySummary(userId: number): Promise<{
  ok: boolean;
  error?: string;
  summary?: ShiftClosePrintSummary;
}> {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, error: 'no-user' };
  }
  const now = new Date();
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const openShift = await prisma.dayShift
    .findFirst({
      where: { openedById: id, closedAt: null },
      orderBy: { openedAt: 'desc' },
      select: { openedAt: true },
    })
    .catch(() => null);
  const openedAt =
    openShift?.openedAt instanceof Date && openShift.openedAt >= dayStart
      ? openShift.openedAt
      : dayStart;
  const summary = await computeShiftPaidTotals({
    userId: id,
    openedAt,
    closedAt: now,
  });
  const settings = (await coreServices
    .readSettings()
    .catch(() => ({}))) as SettingsDTO;
  const printed = await printShiftCloseReceipt(summary, settings);
  if (!printed.printed) {
    return { ok: false, error: printed.error || 'print failed', summary };
  }
  return { ok: true, summary };
}

/**
 * After a shift row is closed: persist totals and print the summary slip.
 * Safe to call without awaiting from IPC handlers.
 */
export async function finalizeShiftAfterClockOut(args: {
  shiftId: number;
  userId: number;
  openedAt: Date;
  closedAt: Date;
  /** Cash counted at clock-out, when the venue asks for a count. */
  cashCounted?: number | null;
  /**
   * The till closed the shift by itself (`autoCloseShift`): nobody was
   * there to count the cash, and the slip and the admins say so.
   */
  autoClosed?: boolean;
}): Promise<ShiftClosePrintSummary> {
  const summary = await computeShiftPaidTotals({
    userId: args.userId,
    openedAt: args.openedAt,
    closedAt: args.closedAt,
  }).catch(async (e) => {
    // Without the sales there is no slip, but the count must not be lost.
    if (typeof args.cashCounted === 'number') {
      await notifyAdminsAndActor({
        type: 'SECURITY',
        message:
          `Cash count at clock-out (waiter #${args.userId}): counted ${args.cashCounted.toFixed(2)}. ` +
          `The sales of the shift could not be read, so it was not compared.`,
      }).catch(logIgnored('shiftSummary:cashCountNotice', undefined));
    }
    throw e;
  });
  if (args.autoClosed) {
    summary.autoClosed = true;
    const settingsNow = await coreServices.readSettings().catch(() => null);
    if (cashCountAtClockOut(settingsNow)) {
      summary.cashNotCounted = true;
      const expected =
        summary.byMethod.find((m) => m.method.toUpperCase() === 'CASH')
          ?.amount ?? 0;
      await notifyAdminsAndActor({
        type: 'SECURITY',
        message:
          `${summary.waiterName}'s shift was closed automatically, so their cash was not counted. ` +
          `Cash sales in the shift: ${expected.toFixed(2)}. Count it with them.`,
      }).catch(logIgnored('shiftSummary:autoCloseNotice', undefined));
    }
  }
  if (typeof args.cashCounted === 'number') {
    const expected =
      summary.byMethod.find((m) => m.method.toUpperCase() === 'CASH')?.amount ??
      0;
    summary.cashCount = cashCountResult(expected, args.cashCounted);
    if (summary.cashCount.difference !== 0) {
      const cc = summary.cashCount;
      await notifyAdminsAndActor({
        type: 'SECURITY',
        message:
          `Cash count at clock-out for ${summary.waiterName}: counted ${cc.counted.toFixed(2)}, ` +
          `expected ${cc.expected.toFixed(2)} — ${cc.difference < 0 ? 'short' : 'over'} ` +
          `${Math.abs(cc.difference).toFixed(2)}.`,
      }).catch(logIgnored('shiftSummary:cashCountNotice', undefined));
    }
  }
  await prisma.dayShift
    .update({
      where: { id: args.shiftId },
      data: { totalsJson: summary as any },
    })
    .catch(() => {});
  const settings = (await coreServices
    .readSettings()
    .catch(() => ({}))) as SettingsDTO;
  await printShiftCloseReceipt(summary, settings);
  return summary;
}
