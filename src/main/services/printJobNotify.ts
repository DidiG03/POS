/**
 * Telling people about kitchen slips that did not print.
 *
 * A station printer outage used to be visible only on the till, and only
 * for Sends made at the till: a phone's order went to the retry queue in
 * silence, and when the queue gave up nothing told anyone. Now:
 *
 *   - when a slip enters the retry queue, the till and every phone get a
 *     "printer offline" toast and the waiter who sent it a notification;
 *   - when it finally prints, everyone gets a "printer back" toast (from
 *     the printer-station loop);
 *   - when it gives up, or cannot be retried at all (paper out), the waiter
 *     and every admin get a notification pointing at Printer jobs, where it
 *     can be reprinted.
 *
 * `context.printerId` lets a screen show one notice per printer instead of
 * one per slip, and take it away when that printer is back.
 */
import { prisma } from '@db/client';
import { broadcastPrinterEvent } from './realtime';

function where(payload: any): string {
  const area = String(payload?.area || '').trim();
  const label = String(payload?.tableLabel || '').trim();
  return [area, label].filter(Boolean).join(' ') || 'a table';
}

function isGuestSlip(payload: any): boolean {
  const kind = String(payload?.meta?.kind || '').toUpperCase();
  return kind === 'PAYMENT' || kind === 'TICKET' || kind === 'CORRECTION';
}

function printerLabel(name?: string | null, payload?: any): string {
  const n = String(name || payload?.meta?.routeLabel || '').trim();
  if (n) return `The ${n} printer`;
  return isGuestSlip(payload) ? 'The receipt printer' : 'A kitchen printer';
}

/** What did not print: the guest receipt, the bill, a void slip or an order. */
function slipNoun(payload: any): string {
  const kind = String(payload?.meta?.kind || '').toUpperCase();
  if (kind === 'PAYMENT') return 'guest receipt';
  if (kind === 'TICKET') return 'bill';
  if (kind === 'CORRECTION') return 'corrective slip';
  return payload?.meta?.voidSlip ? 'void slip' : 'order';
}

/** Parts a phone or till needs to say the message in its own language. */
function messageParams(
  name: string | null | undefined,
  payload: any,
): Record<string, string | boolean> {
  const kind = String(payload?.meta?.kind || '').toUpperCase();
  return {
    printerName: String(name || payload?.meta?.routeLabel || '').trim(),
    guestSlip: isGuestSlip(payload),
    slip:
      kind === 'PAYMENT' || kind === 'TICKET' || kind === 'CORRECTION'
        ? kind
        : payload?.meta?.voidSlip
          ? 'VOID'
          : 'ORDER',
    where: [payload?.area, payload?.tableLabel]
      .map((v) => String(v || '').trim())
      .filter(Boolean)
      .join(' '),
  };
}

async function notifyUser(userId: unknown, message: string): Promise<void> {
  const id = Number(userId);
  if (!Number.isFinite(id) || id <= 0) return;
  await prisma.notification
    .create({ data: { userId: id, type: 'OTHER' as any, message } as any })
    .catch(() => undefined);
}

/** Slips are being asked for, but no printer has been added yet. */
export function notifyNoPrinter(): void {
  try {
    broadcastPrinterEvent({
      level: 'warn',
      kind: 'setup',
      message:
        'No printer is set up, so nothing was printed. An admin can add one under Printers.',
      messageKey: 'printer.msg.noPrinter',
      at: Date.now(),
    });
  } catch {
    // best-effort
  }
}

export async function notifyStationPrintQueued(input: {
  payload: any;
  printerName?: string | null;
  printerId?: string | null;
}): Promise<void> {
  const printer = printerLabel(input.printerName, input.payload);
  try {
    broadcastPrinterEvent({
      level: 'error',
      kind: isGuestSlip(input.payload) ? 'receipt' : 'station',
      message: `${printer} is offline. ${isGuestSlip(input.payload) ? 'Receipts' : 'Slips'} will print when it is back.`,
      messageKey: 'printer.msg.queued',
      messageParams: messageParams(input.printerName, input.payload),
      at: Date.now(),
      context: {
        area: input.payload?.area,
        tableLabel: input.payload?.tableLabel,
        printer: input.printerName || null,
        printerId: input.printerId || null,
      },
    });
  } catch {
    // best-effort
  }
  await notifyUser(
    input.payload?.meta?.userId,
    `${printer} is offline: the ${slipNoun(input.payload)} for ${where(input.payload)} has not printed yet. It will print when the printer is back.`,
  );
}

export async function notifyStationPrintFailed(input: {
  payload: any;
  printerName?: string | null;
  printerId?: string | null;
  error?: string | null;
}): Promise<void> {
  const printer = printerLabel(input.printerName, input.payload);
  const message = isGuestSlip(input.payload)
    ? `${printer} could not print the ${slipNoun(input.payload)} for ${where(input.payload)}. Print it again from Printer jobs.`
    : `${printer} could not print the ${slipNoun(input.payload)} for ${where(input.payload)}. Tell the kitchen, or reprint it from Printer jobs.`;
  try {
    broadcastPrinterEvent({
      level: 'error',
      kind: isGuestSlip(input.payload) ? 'receipt' : 'station',
      message,
      messageKey: 'printer.msg.failed',
      messageParams: messageParams(input.printerName, input.payload),
      detail: input.error || null,
      at: Date.now(),
      context: {
        area: input.payload?.area,
        tableLabel: input.payload?.tableLabel,
        printerId: input.printerId || null,
      },
    });
  } catch {
    // best-effort
  }
  await notifyUser(input.payload?.meta?.userId, message);
  const admins = (await prisma.user
    .findMany({ where: { role: 'ADMIN', active: true } as any, take: 50 })
    .catch(() => [])) as Array<{ id: number }>;
  for (const a of admins) {
    if (Number(a.id) === Number(input.payload?.meta?.userId)) continue;
    await notifyUser(a.id, message);
  }
}
