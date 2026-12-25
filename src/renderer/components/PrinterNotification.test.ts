import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useToastStore } from '../stores/toasts';
import {
  printerEventMessage,
  printerEventTitleKey,
  showPrinterEvent,
} from './PrinterNotification';

// Echo the key and its params so the test sees what would be translated.
const t = (key: string, opts?: Record<string, unknown>) =>
  opts ? `${key}(${JSON.stringify(opts)})` : key;
const exists = () => true;

describe('printerEventMessage', () => {
  it('builds the offline sentence from the parts the till sends', () => {
    const msg = printerEventMessage(
      {
        message:
          'The Bar printer is offline. Slips will print when it is back.',
        messageKey: 'printer.msg.queued',
        messageParams: { printerName: 'Bar', guestSlip: false },
      },
      t,
      exists,
    );
    expect(msg).toBe(
      'printer.msg.queuedSlips({"printer":"printer.msg.namedPrinter({\\"name\\":\\"Bar\\"})"})',
    );
  });

  it('translates the English a till sends without a key', () => {
    expect(
      printerEventMessage(
        { message: 'Order sent. Kitchen printer will retry.' },
        t,
        exists,
      ),
    ).toBe('printer.msg.orderRetry');
  });

  it('translates classified printer errors by kind', () => {
    expect(
      printerEventMessage(
        { kind: 'PAPER_OUT', message: 'Printer is out of paper.' },
        t,
        exists,
      ),
    ).toBe('printer.error.PAPER_OUT');
  });

  it('falls back to the English it was sent', () => {
    expect(
      printerEventMessage(
        { kind: 'UNKNOWN', message: 'Printer error: weird' },
        t,
        exists,
      ),
    ).toBe('Printer error: weird');
  });
});

describe('printer notices on screen', () => {
  const shown = () => useToastStore.getState().toasts;
  const show = (d: Parameters<typeof showPrinterEvent>[0]) =>
    showPrinterEvent(d, t, exists);
  /** What the till sends for a slip its printer cannot take right now. */
  const waiting = (printerId: string, guestSlip = false) => ({
    level: 'error' as const,
    kind: guestSlip ? 'receipt' : 'station',
    message: `${printerId} is offline.`,
    messageKey: 'printer.msg.queued',
    messageParams: { printerName: printerId, guestSlip },
    context: { printerId },
  });
  const lost = (printerId: string, slip: string, where: string) => ({
    ...waiting(printerId, slip === 'PAYMENT'),
    messageKey: 'printer.msg.failed',
    messageParams: { guestSlip: slip === 'PAYMENT', slip, where },
  });
  const back = (printerIds?: string[]) => ({
    level: 'info' as const,
    kind: 'recovered',
    message: 'A queued print went through.',
    messageKey: 'printer.msg.recovered',
    messageParams: { count: 1, late: 0 },
    context: { printerIds },
  });

  beforeEach(() => {
    vi.stubGlobal('window', globalThis);
    useToastStore.getState().clear();
  });
  afterEach(() => {
    useToastStore.getState().clear();
    vi.unstubAllGlobals();
  });

  it('shows one notice per printer, however many slips wait for it', () => {
    // An evening's outage used to pile notices over a phone's buttons.
    for (let i = 0; i < 4; i += 1) {
      show(waiting('kitchen'));
      show(waiting('receipt', true));
      show(waiting('receipt'));
    }
    expect(shown().map((x) => x.group)).toEqual([
      'printer-offline:receipt',
      'printer-offline:kitchen',
    ]);
  });

  it('stays closed once read, and speaks up after the printer was back', () => {
    show(waiting('kitchen'));
    useToastStore.getState().remove(shown()[0].id);
    show(waiting('kitchen'));
    expect(shown()).toHaveLength(0);
    show(back(['kitchen']));
    show(waiting('kitchen'));
    expect(shown().map((x) => x.group)).toContain('printer-offline:kitchen');
  });

  it('takes down only the notice of the printer that is back', () => {
    show(waiting('kitchen'));
    show(waiting('bar'));
    show(back(['bar']));
    expect(shown().map((x) => x.group ?? x.level)).toEqual([
      'success',
      'printer-offline:kitchen',
    ]);
    // An older till does not name the printer.
    show(back());
    expect(shown().map((x) => x.level)).toEqual(['success']);
  });

  it('keeps a notice for every kitchen slip nobody will print', () => {
    show(lost('kitchen', 'ORDER', 'Salla T1'));
    show(lost('kitchen', 'ORDER', 'Salla T2'));
    show(lost('receipt', 'PAYMENT', 'Salla T3'));
    show(lost('receipt', 'PAYMENT', 'Salla T4'));
    expect(shown().map((x) => x.message.match(/T\d/)?.[0])).toEqual([
      'T4',
      'T2',
      'T1',
    ]);
  });

  it('files a corrected payment under the receipt, not a printer problem', () => {
    expect(printerEventTitleKey({ kind: 'totals' })).toBe(
      'printer.receiptTitle',
    );
    expect(printerEventTitleKey({ kind: 'audit' })).toBe(
      'printer.receiptTitle',
    );
  });

  it('says how many waiting prints went through, and which came late', () => {
    expect(printerEventMessage(back(['bar']), t, exists)).toBe(
      'printer.msg.recovered({"count":1})',
    );
    expect(
      printerEventMessage(
        { ...back(), messageParams: { count: 3, late: 2 } },
        t,
        exists,
      ),
    ).toBe(
      'printer.msg.recovered({"count":3}) printer.msg.lateCopies({"count":2})',
    );
  });
});
