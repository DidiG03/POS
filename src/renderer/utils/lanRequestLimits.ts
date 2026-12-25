/**
 * How long a request to the till may take, and how often it is tried.
 *
 * The limits follow what the till does for a request. A limit shorter than
 * the work shows an error for something that was done, and people do it
 * again: "Backup now" on a year of sales failed after 4 s, every time.
 */
import {
  heartbeatTimeoutMs,
  isHostUnreachable,
  readRetryAttempts,
} from './netQuality';

/**
 * Copies, checks or rebuilds the whole ledger (minutes on a slow till), or
 * files a correction. Never sent twice: the second run reports a failure.
 */
const LONG_ACTIONS = new Set([
  '/admin/correct-sale',
  '/admin/erase-tickets',
  '/backups/create',
  '/backups/restore',
  '/vault/disable',
  '/vault/enable',
  '/vault/repair',
]);
const LONG_ACTION_MS = 10 * 60_000;

/**
 * The till waits for fiskalizimi, then for the printer.
 *
 * This MUST stay above the till's worst case or we abort a payment it is
 * still working on: `easyPosRequest` allows 3 attempts at a 20s timeout with
 * 1s+2s backoff (~63s) before the receipt is even dispatched. The till's
 * fiscal claim makes an early abort safe rather than duplicating an invoice,
 * but aborting still turns a slow payment into a queued retry the waiter has
 * to wait out.
 */
const OUTSIDE_SERVICE_MS = 90_000;
const ASKS_OUTSIDE = new Set([
  '/admin/z-report',
  '/admin/z-report/reprint',
  '/fiscal/cash-declaration',
  '/settings/fiscal-reviews',
  '/settings/fiscal-test',
  '/settings/fiscal-test-minimal',
]);

/** Add up months of sales: seconds on a slow till. */
const REPORTS = new Set([
  '/admin/bill-events',
  '/admin/overview',
  '/admin/review',
  '/admin/sales-trends',
  '/admin/shifts',
  '/admin/ticket-counts',
  '/admin/tickets-by-user',
  '/admin/top-selling-today',
]);
const REPORT_MS = 30_000;

/** Reads while the till is known to be unreachable. */
const UNREACHABLE_READ_MS = 2_500;

const pathnameOf = (path: string) => String(path || '').split('?')[0];
const isRead = (method: string) => method === 'GET' || method === 'HEAD';
const isReport = (pathname: string) =>
  REPORTS.has(pathname) || pathname.startsWith('/reports/');

/**
 * @param native a phone app. Budget phones are the real constraint, not the
 *   link: a mid-range Android can spend a second or more just parsing a
 *   floor snapshot while four polls are in flight, and a 5s ceiling aborted
 *   reads the till had already answered. Every abort counts as a failure,
 *   so a phone that was merely busy ended up looking offline and serving
 *   stale tables.
 */
export function lanRequestTimeoutMs(
  path: string,
  method: string,
  native: boolean,
): number {
  const pathname = pathnameOf(path);
  if (pathname === '/auth/login' || pathname === '/pairing/verify') {
    return native ? 12_000 : 6_000;
  }
  // Heartbeat: 3 s on a good link, longer on a slow one, so a slow
  // answer is not a miss (`heartbeatTimeoutMs`).
  if (pathname === '/health') return heartbeatTimeoutMs();
  if (LONG_ACTIONS.has(pathname)) return LONG_ACTION_MS;
  if (pathname.startsWith('/admin/updates/')) {
    // Check/download start work on the till and return; still allow GitHub
    // a few seconds. Install may drop the socket when POS restarts.
    return 15_000;
  }
  if (path.includes('/print')) return OUTSIDE_SERVICE_MS;
  if (!isRead(method)) {
    if (ASKS_OUTSIDE.has(pathname)) return OUTSIDE_SERVICE_MS;
    if (isReport(pathname)) return REPORT_MS;
    return native ? 15_000 : 4_000;
  }
  // Once the till has stopped answering, a read fails fast instead of
  // holding the floor plan blank for 10 s per try (`isHostUnreachable`).
  if (isHostUnreachable()) return UNREACHABLE_READ_MS;
  if (isReport(pathname)) return REPORT_MS;
  return native ? 10_000 : 3_000;
}

export function lanRequestAttempts(path: string, method: string): number {
  const pathname = pathnameOf(path);
  if (
    pathname === '/auth/login' ||
    pathname === '/pairing/verify' ||
    pathname === '/health' ||
    LONG_ACTIONS.has(pathname) ||
    // Asked again, a slow till would add up the same months twice at once.
    isReport(pathname)
  ) {
    return 1;
  }
  if (isRead(method)) return isHostUnreachable() ? 1 : readRetryAttempts();
  return 2;
}
