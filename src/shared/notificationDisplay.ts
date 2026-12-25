/**
 * Turn stored notification text into a grouped, scannable card.
 *
 * Rows are plain English sentences written by the host over years of
 * features. The dropdown cannot wait for a schema migration, so this
 * classifies the strings already in the database and leaves unknown
 * copy as a fallback card.
 */

import { formatDateTimeShort } from './dateText';
import { formatMoney } from './paymentDisplay';

export const NOTIFICATION_KINDS = [
  'fiscal',
  'security',
  'ticket',
  'shift',
  'request',
  'other',
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

export type NotificationTone = 'danger' | 'warn' | 'neutral';

export type ParsedNotification = {
  kind: NotificationKind;
  titleKey: string;
  summaryKey?: string;
  titleParams?: Record<string, string>;
  summaryParams?: Record<string, string>;
  where?: string;
  area?: string;
  tableLabel?: string;
  docId?: string;
  nslf?: string;
  saleId?: string;
  detail?: string;
  tone: NotificationTone;
};

export type NotificationHref = {
  pathname: string;
  search: string;
};

function text(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim();
}

function clip(value: string, max = 280): string | undefined {
  const s = text(value);
  if (s.length < 12) return undefined;
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1).trimEnd()}…`;
}

/** "Salla Table T7" / "Bar Table 4" → area, table, and a short label. */
export function notificationPlace(message: string): {
  area?: string;
  tableLabel?: string;
  where?: string;
} {
  const named = message.match(
    /\b(?:for|on)\s+([^:·]+?)\s+Table\s+([^\s:·,]+)/i,
  );
  if (named) {
    const area = text(named[1]);
    const tableLabel = text(named[2]);
    return { area, tableLabel, where: `${area} ${tableLabel}` };
  }
  const table = message.match(/\bTable\s+([^\s:·,]+)/i);
  if (table) return { tableLabel: table[1], where: table[1] };
  return {};
}

/** "Salla Table T7" / "Bar Table 4" → "Salla T7". */
export function notificationWhere(message: string): string | undefined {
  return notificationPlace(message).where;
}

function notificationIds(message: string): {
  docId?: string;
  nslf?: string;
  saleId?: string;
} {
  return {
    docId: message.match(/\bdocId\s+([0-9a-f-]{8,})/i)?.[1],
    nslf: message.match(/\bNSLF[:\s]+([A-Z0-9]+)/i)?.[1],
    saleId: message.match(/\bSale #(\d+)/i)?.[1],
  };
}

function withPlace(
  parsed: ParsedNotification,
  message: string,
): ParsedNotification {
  return {
    ...parsed,
    ...notificationPlace(message),
    ...notificationIds(message),
  };
}

function dayQuery(createdAt?: string): { start: string; end: string } | null {
  const t = Date.parse(String(createdAt || ''));
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const end = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    23,
    59,
    59,
    999,
  );
  return { start: start.toISOString(), end: end.toISOString() };
}

function qs(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const out = search.toString();
  return out ? `?${out}` : '';
}

/**
 * Where tapping a notification should take an admin (or a waiter).
 *
 * Fiscal problems open the review queue on Fiskalizimi. Ticket events open
 * that table's tickets for the day of the alert. PIN / staff issues open
 * the admin home where accounts are managed.
 */
export function notificationHref(
  parsed: ParsedNotification,
  opts?: { createdAt?: string; admin?: boolean },
): NotificationHref | null {
  const admin = opts?.admin !== false;
  const day = dayQuery(opts?.createdAt);

  if (!admin) {
    if (parsed.tableLabel || parsed.kind === 'request') {
      return {
        pathname: '/app/tables',
        search: qs({
          area: parsed.area,
          table: parsed.tableLabel,
        }),
      };
    }
    return null;
  }

  if (parsed.kind === 'fiscal') {
    return {
      pathname: '/admin/settings',
      search: qs({
        section: 'fiscal',
        doc: parsed.docId,
        table: parsed.tableLabel,
        area: parsed.area,
        nslf: parsed.nslf,
      }),
    };
  }

  if (parsed.kind === 'ticket' && (parsed.tableLabel || parsed.saleId)) {
    const voided =
      parsed.titleKey === 'inbox.voidTicketTitle' ||
      parsed.titleKey === 'inbox.saleReversedTitle';
    return {
      pathname: '/admin/tickets',
      search: qs({
        area: parsed.area,
        table: parsed.tableLabel,
        start: day?.start,
        end: day?.end,
        open: '1',
        status: voided ? 'VOIDED' : undefined,
        sale: parsed.saleId,
      }),
    };
  }

  if (parsed.kind === 'ticket' || parsed.kind === 'shift') {
    return {
      pathname: '/admin/tickets',
      search: qs({ start: day?.start, end: day?.end }),
    };
  }

  if (parsed.titleKey === 'inbox.unusualTitle') {
    return {
      pathname: '/admin/tickets',
      search: qs({ start: day?.start, end: day?.end }),
    };
  }

  if (parsed.kind === 'security') {
    return { pathname: '/admin', search: qs({ focus: 'staff' }) };
  }

  return null;
}

function afterLabel(message: string, label: RegExp): string | undefined {
  const match = message.match(label);
  if (!match || match.index == null) return undefined;
  return clip(message.slice(match.index + match[0].length));
}

export function parseNotification(
  message: string,
  storedType?: string | null,
): ParsedNotification {
  const raw = String(message || '').trim();
  const security = String(storedType || '').toUpperCase() === 'SECURITY';
  const finish = (parsed: ParsedNotification) => withPlace(parsed, raw);

  if (/wrong pin attempt/i.test(raw)) {
    const run = raw.match(/\((\d+) in the last (\d+) minutes\)/i);
    return finish({
      kind: 'security',
      titleKey: 'inbox.pinTitle',
      summaryKey: run ? 'inbox.pinSummaryCount' : 'inbox.pinSummary',
      ...(run ? { summaryParams: { count: run[1], minutes: run[2] } } : null),
      tone: 'danger',
    });
  }

  if (/unusual activity \(auto-check\)/i.test(raw)) {
    return finish({
      kind: 'security',
      titleKey: 'inbox.unusualTitle',
      summaryKey: 'inbox.unusualSummary',
      detail: clip(raw),
      tone: 'warn',
    });
  }

  if (/fiskalizimi is unreachable/i.test(raw)) {
    return finish({
      kind: 'fiscal',
      titleKey: 'inbox.fiscalUnreachableTitle',
      summaryKey: 'inbox.fiscalUnreachableSummary',
      detail:
        afterLabel(raw, /48-hour window\)\.\s*/i) ||
        afterLabel(raw, /48 hours\)\.\s*/i),
      tone: 'warn',
    });
  }

  if (/48-hour window missed/i.test(raw)) {
    return finish({
      kind: 'fiscal',
      titleKey: 'inbox.fiscalOverdueTitle',
      summaryKey: 'inbox.fiscalOverdueSummary',
      detail: clip(raw),
      tone: 'danger',
    });
  }

  if (/fiskalizimi still pending/i.test(raw)) {
    return finish({
      kind: 'fiscal',
      titleKey: 'inbox.fiscalPendingTitle',
      summaryKey: 'inbox.fiscalPendingSummary',
      detail: clip(raw),
      tone: 'warn',
    });
  }

  if (
    /cancellation was not filed|needs a cancellation|cancellation invoice required/i.test(
      raw,
    )
  ) {
    return finish({
      kind: 'fiscal',
      titleKey: 'inbox.fiscalCancelTitle',
      summaryKey: 'inbox.fiscalCancelSummary',
      detail:
        afterLabel(raw, /cancellation was not filed:\s*/i) ||
        afterLabel(raw, /:\s*/) ||
        clip(raw),
      tone: 'danger',
    });
  }

  if (
    /corrective fiscal invoice required|needs a corrective invoice|corrective invoice required/i.test(
      raw,
    )
  ) {
    return finish({
      kind: 'fiscal',
      titleKey: 'inbox.fiscalCorrectiveTitle',
      summaryKey: 'inbox.fiscalCorrectiveSummary',
      detail: afterLabel(raw, /:\s*/) || clip(raw),
      tone: 'danger',
    });
  }

  if (
    /fiskalizimi needs review|fiskalizimi failed|deferred fiskalizimi is now refused/i.test(
      raw,
    )
  ) {
    return finish({
      kind: 'fiscal',
      titleKey: 'inbox.fiscalReviewTitle',
      summaryKey: 'inbox.fiscalReviewSummary',
      detail: afterLabel(raw, /:\s*/) || clip(raw),
      tone: 'danger',
    });
  }

  const discount = raw.match(
    /^Discount applied \(([^)]+)\) on .+?: -([\d.]+) \(total ([\d.]+) → ([\d.]+)\)(.*)$/i,
  );
  if (discount) {
    const tail = discount[5] || '';
    const method = tail.match(/method\s+([^·]+)/i)?.[1]?.trim();
    const reason = tail.match(/reason:\s*([^·]+)/i)?.[1]?.trim();
    const approved = tail.match(/approved by:\s*([^·]+)/i)?.[1]?.trim();
    const extras = [method, reason, approved].filter(Boolean).join(' · ');
    return finish({
      kind: 'ticket',
      titleKey: 'inbox.discountTitle',
      summaryKey: 'inbox.discountSummary',
      summaryParams: {
        amount: discount[2],
        before: discount[3],
        after: discount[4],
        extras,
      },
      tone: 'neutral',
    });
  }

  if (/^voided item\b/i.test(raw)) {
    return finish({
      kind: 'ticket',
      titleKey: 'inbox.voidItemTitle',
      detail: clip(raw.replace(/^voided item on [^:]+:\s*/i, '')),
      tone: 'warn',
    });
  }

  if (/^voided ticket\b/i.test(raw)) {
    return finish({
      kind: 'ticket',
      titleKey: 'inbox.voidTicketTitle',
      detail: clip(raw),
      tone: 'warn',
    });
  }

  if (/^sale #\d+ reversed/i.test(raw)) {
    return finish({
      kind: 'ticket',
      titleKey: 'inbox.saleReversedTitle',
      detail: clip(raw),
      tone: 'warn',
    });
  }

  if (/your request #\d+.+\bapproved\b/i.test(raw)) {
    return finish({
      kind: 'request',
      titleKey: 'inbox.requestApprovedTitle',
      detail: clip(raw),
      tone: 'neutral',
    });
  }

  if (/your request #\d+.+\brejected\b/i.test(raw)) {
    return finish({
      kind: 'request',
      titleKey: 'inbox.requestRejectedTitle',
      detail: clip(raw),
      tone: 'warn',
    });
  }

  if (/shift auto-closed|auto-closed shift/i.test(raw)) {
    return finish({
      kind: 'shift',
      titleKey: 'inbox.shiftClosedTitle',
      detail: clip(raw),
      tone: 'neutral',
    });
  }

  if (
    /receipt audit row could not be saved|receipt record could not be saved/i.test(
      raw,
    )
  ) {
    return finish({
      kind: 'ticket',
      titleKey: 'inbox.receiptAuditTitle',
      detail: clip(raw),
      tone: 'danger',
    });
  }

  // main/services/overdueTables.ts: a table left open too long.
  const overdue = raw.match(
    /^Table (.+?) has been open for more than (\d+) hours with (?:nothing unpaid|(.+?) unpaid)/i,
  );
  if (overdue) {
    // "900.00 ALL" → "900 L", the app's own money format.
    const money = overdue[3]?.match(/^([\d.,]+)\s*([A-Za-z€$]*)$/);
    const amount = money
      ? formatMoney(Number(money[1].replace(/,/g, '')), money[2] || 'ALL')
      : overdue[3];
    const parsed = finish({
      kind: 'ticket',
      titleKey: 'inbox.overdueTitle',
      summaryKey: overdue[3]
        ? 'inbox.overdueSummary'
        : 'inbox.overdueSummaryNothing',
      summaryParams: {
        where: overdue[1],
        hours: overdue[2],
        ...(amount ? { amount } : {}),
      },
      detail: clip(raw),
      tone: 'warn',
    });
    // The message says "Table Salla T6": the whole place, not just the room.
    return { ...parsed, where: overdue[1] };
  }

  // Printing (main/services/printJobNotify.ts and the print dispatcher).
  const notPrinted = raw.match(/could not print the .+? for (.+?)\./i);
  if (notPrinted) {
    return finish({
      kind: 'other',
      titleKey: 'inbox.printFailedTitle',
      summaryKey: 'inbox.printFailedSummary',
      summaryParams: { where: notPrinted[1] },
      detail: clip(raw),
      tone: 'danger',
    });
  }
  const queued = raw.match(
    /is offline: the .+? for (.+?) has not printed yet/i,
  );
  if (queued) {
    return finish({
      kind: 'other',
      titleKey: 'inbox.printQueuedTitle',
      summaryKey: 'inbox.printQueuedSummary',
      summaryParams: { where: queued[1] },
      detail: clip(raw),
      tone: 'warn',
    });
  }
  const printerKind: Array<[RegExp, string]> = [
    [/^printer is out of paper/i, 'PAPER_OUT'],
    [/^printer has a paper jam/i, 'JAM'],
    [/^printer cover is open/i, 'COVER_OPEN'],
    [/^printer is offline\/unreachable/i, 'OFFLINE'],
    [/^printing is blocked by system permissions/i, 'PERMISSION'],
  ];
  const kindHit = printerKind.find(([re]) => re.test(raw));
  if (kindHit || /^printer (failed|error)/i.test(raw)) {
    return finish({
      kind: 'other',
      titleKey: 'inbox.printerProblemTitle',
      summaryKey: kindHit ? `printer.error.${kindHit[1]}` : undefined,
      detail: clip(raw),
      tone: 'danger',
    });
  }

  // main/services/managerPin.ts: phones locked out after wrong PINs.
  const paused = raw.match(
    /manager pin approvals from phones are paused for (\d+) minutes after (\d+) wrong pins/i,
  );
  if (paused) {
    return finish({
      kind: 'security',
      titleKey: 'inbox.pinPausedTitle',
      summaryKey: 'inbox.pinPausedSummary',
      summaryParams: { minutes: paused[1], count: paused[2] },
      tone: 'danger',
    });
  }

  const firstLine = raw.split(/[.\n]/)[0]?.trim() || raw;
  return finish({
    kind: security ? 'security' : 'other',
    titleKey: 'inbox.fallbackTitle',
    titleParams: { text: firstLine.slice(0, 80) },
    detail: clip(raw),
    tone: security ? 'warn' : 'neutral',
  });
}

export function groupNotifications<
  T extends { message: string; type?: string },
>(items: T[]): Array<{ kind: NotificationKind; items: T[] }> {
  const buckets = new Map<NotificationKind, T[]>();
  for (const item of items) {
    const kind = parseNotification(item.message, item.type).kind;
    const list = buckets.get(kind) || [];
    list.push(item);
    buckets.set(kind, list);
  }
  return NOTIFICATION_KINDS.filter((kind) => buckets.has(kind)).map((kind) => ({
    kind,
    items: buckets.get(kind)!,
  }));
}

export function formatNotificationTime(
  iso: string,
  tr: (key: string, opt?: Record<string, unknown>) => string,
  now = Date.now(),
  /** "6 orë" instead of "6 orë më parë", for tight rows. */
  short = false,
): string {
  const createdAt = new Date(iso).getTime();
  const diffMs = Math.max(
    0,
    now - (Number.isFinite(createdAt) ? createdAt : now),
  );
  const minuteMs = 60 * 1000;
  const hourMs = 60 * minuteMs;
  const dayMs = 24 * hourMs;
  const weekMs = 7 * dayMs;
  if (diffMs < hourMs) {
    return tr(short ? 'time.minutesShort' : 'time.minutesAgo', {
      count: Math.max(1, Math.floor(diffMs / minuteMs)),
    });
  }
  if (diffMs < dayMs) {
    return tr(short ? 'time.hoursShort' : 'time.hoursAgo', {
      count: Math.max(1, Math.floor(diffMs / hourMs)),
    });
  }
  if (diffMs < weekMs) {
    return tr(short ? 'time.daysShort' : 'time.daysAgo', {
      count: Math.max(1, Math.floor(diffMs / dayMs)),
    });
  }
  return formatDateTimeShort(iso);
}

export type NotificationDay = 'today' | 'yesterday' | 'earlier';

/** One line in the inbox: the newest of a run of identical notifications. */
export type FoldedNotification<T> = {
  row: T;
  /** How many identical ones this line stands for (1 = just itself). */
  count: number;
  /** Any of them still unread. */
  unread: boolean;
};

function dayOf(iso: string, now: number): NotificationDay {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return 'earlier';
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const t = d.getTime();
  if (t >= start.getTime()) return 'today';
  if (t >= start.getTime() - 24 * 60 * 60 * 1000) return 'yesterday';
  return 'earlier';
}

/**
 * The inbox by day (today, yesterday, earlier), newest first, with the
 * same notification for the same place folded into one line with a count:
 * five "did not print at Salla T6" rows read as one line "×5".
 */
export function foldNotificationsByDay<
  T extends {
    message: string;
    type?: string;
    createdAt: string;
    readAt: string | null;
  },
>(
  items: T[],
  now = Date.now(),
): Array<{ day: NotificationDay; items: Array<FoldedNotification<T>> }> {
  const sorted = [...items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
  const days = new Map<NotificationDay, Map<string, FoldedNotification<T>>>();
  for (const row of sorted) {
    const day = dayOf(row.createdAt, now);
    const p = parseNotification(row.message, row.type);
    const key = [
      p.titleKey,
      JSON.stringify(p.titleParams || {}),
      p.summaryKey || '',
      JSON.stringify(p.summaryParams || {}),
      p.where || '',
      // Two invoices of one table are two problems, not a repeat.
      p.docId || '',
      p.kind === 'fiscal' ? p.detail || '' : '',
    ].join('|');
    const bucket = days.get(day) || new Map<string, FoldedNotification<T>>();
    const hit = bucket.get(key);
    if (hit) {
      hit.count += 1;
      hit.unread = hit.unread || !row.readAt;
    } else {
      bucket.set(key, { row, count: 1, unread: !row.readAt });
    }
    days.set(day, bucket);
  }
  return (['today', 'yesterday', 'earlier'] as const)
    .filter((d) => days.has(d))
    .map((d) => ({ day: d, items: [...days.get(d)!.values()] }));
}
