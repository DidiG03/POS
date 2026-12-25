import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../i18n/config';
import { toast, useToastStore } from '../stores/toasts';

type PrinterEvent = {
  level?: 'error' | 'warn' | 'info';
  kind?: string;
  message?: string;
  messageKey?: string;
  messageParams?: Record<string, unknown>;
  detail?: string;
  at?: number;
  context?: any;
};

/** Toast title for a printer event; a recovery is good news, not a problem. */
export function printerEventTitleKey(d: PrinterEvent): string | null {
  if (d.kind === 'fiscal') return null;
  if (d.kind === 'recovered' || d.level === 'info') return 'printer.backTitle';
  // `totals` and `audit` are about the sale; the printer is fine.
  if (d.kind === 'receipt' || d.kind === 'totals' || d.kind === 'audit') {
    return 'printer.receiptTitle';
  }
  if (d.kind) return 'printer.problemTitle';
  return 'printer.title';
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

const OFFLINE_GROUP = 'printer-offline:';
const OFFLINE_QUIET_MS = 5 * 60_000;
const NO_PRINTER_QUIET_MS = 30 * 60_000;

/**
 * What a notice is about, so the next one takes its place on screen. Every
 * Send and payment of an evening's outage tells every screen; without this
 * they stacked up until a phone had five of them over its buttons. Whoever
 * closed "printer offline" has read it, so it stays away for a while.
 *
 * A kitchen slip nobody will print stays a notice of its own: each one is
 * an order the kitchen has to be told about.
 */
export function printerEventGroup(d: PrinterEvent): {
  group?: string;
  quietMs?: number;
} {
  const printer = String(
    d.context?.printerId || d.messageParams?.printerName || '',
  );
  switch (d.messageKey) {
    case 'printer.msg.queued':
      return { group: OFFLINE_GROUP + printer, quietMs: OFFLINE_QUIET_MS };
    case 'printer.msg.noPrinter':
      return { group: 'printer-none', quietMs: NO_PRINTER_QUIET_MS };
    case 'printer.msg.failed':
      return d.messageParams?.guestSlip === true
        ? { group: `printer-failed:${printer}` }
        : {};
    default:
      return {};
  }
}

/** The offline notices a "printer back" event answers. */
export function answersOfflineNotice(d: PrinterEvent): (g: string) => boolean {
  const ids = d.context?.printerIds;
  // An older till does not say which printer: take it as all of them.
  if (!Array.isArray(ids)) return (g) => g.startsWith(OFFLINE_GROUP);
  const back = new Set(ids.map((id) => OFFLINE_GROUP + String(id)));
  return (g) => back.has(g);
}

/** English the till sends without a key (older hosts, `main/index.ts`). */
const KNOWN_MESSAGES: Record<string, string> = {
  'Payment recorded. Receipt will print when the printer is back.':
    'printer.msg.receiptLater',
  'Order sent. Kitchen printer will retry.': 'printer.msg.orderRetry',
};

/** Error kinds from `classifyPrinterError`, which only sends English. */
const ERROR_KINDS = new Set([
  'PAPER_OUT',
  'OFFLINE',
  'COVER_OPEN',
  'JAM',
  'PERMISSION',
]);

/**
 * The toast text in the screen's language. The till's main process has no
 * translations, so it sends English plus, where it can, a key and the
 * parts (printer name, table) to build the sentence here. Anything
 * unknown falls back to the English it sent.
 */
export function printerEventMessage(
  d: PrinterEvent,
  t: Translate,
  exists: (key: string) => boolean,
): string {
  const english = d.message ? String(d.message) : '';
  const p = (d.messageParams || {}) as Record<string, unknown>;
  const key = d.messageKey || KNOWN_MESSAGES[english];
  if (key === 'printer.msg.recovered') {
    const late = Number(p.late || 0);
    return [
      t(key, { count: Number(p.count || 1) }),
      late > 0 ? t('printer.msg.lateCopies', { count: late }) : '',
    ]
      .filter(Boolean)
      .join(' ');
  }
  if (key === 'printer.msg.queued' || key === 'printer.msg.failed') {
    const name = String(p.printerName || '').trim();
    const guest = p.guestSlip === true;
    const printer = name
      ? t('printer.msg.namedPrinter', { name })
      : t(guest ? 'printer.msg.receiptPrinter' : 'printer.msg.kitchenPrinter');
    if (key === 'printer.msg.queued') {
      return t(
        guest ? 'printer.msg.queuedReceipts' : 'printer.msg.queuedSlips',
        { printer },
      );
    }
    const slipKey = `printer.msg.slip.${String(p.slip || 'ORDER')}`;
    const slip = t(exists(slipKey) ? slipKey : 'printer.msg.slip.ORDER');
    const where = String(p.where || '').trim() || t('printer.msg.aTable');
    return t(guest ? 'printer.msg.failedGuest' : 'printer.msg.failedStation', {
      printer,
      slip,
      where,
    });
  }
  if (key && exists(key)) return t(key);
  const kind = String(d.kind || '');
  if (english && ERROR_KINDS.has(kind)) return t(`printer.error.${kind}`);
  return english;
}

/** Puts a printer event on screen, or takes down what it answers. */
export function showPrinterEvent(
  d: PrinterEvent,
  t: Translate,
  exists: (key: string) => boolean,
): void {
  const message = printerEventMessage(d, t, exists);
  if (d.kind === 'recovered') {
    useToastStore.getState().settleGroups(answersOfflineNotice(d));
  }
  if (!message) return;
  const titleKey = printerEventTitleKey(d);
  const opts = {
    title: titleKey ? t(titleKey) : 'Fiskalizimi',
    detail: d.detail ? String(d.detail) : undefined,
    ...printerEventGroup(d),
  };
  if (d.level === 'info') toast.success(message, opts);
  else if (d.level === 'warn') toast.warn(message, opts);
  else toast.error(message, opts);
}

export function PrinterNotification() {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const lastRef = useRef({ key: '', at: 0 });

  useEffect(() => {
    const handle = (e: CustomEvent<PrinterEvent>) => {
      const d = e.detail || {};
      // One failure can be reported several times within a moment; a phone
      // would buzz for each.
      const key = [d.kind, d.message, d.detail].map((x) => x || '').join('|');
      const at = Date.now();
      if (key === lastRef.current.key && at - lastRef.current.at < 1500) return;
      lastRef.current = { key, at };
      showPrinterEvent(
        d,
        (k, o) => String(tRef.current(k, o as any)),
        (k) => i18n.exists(k),
      );
    };
    window.addEventListener('printer:event', handle as EventListener);
    return () =>
      window.removeEventListener('printer:event', handle as EventListener);
  }, []);

  // We now render printer errors via the shared toast system.
  return null;
}
