/**
 * Single source of truth for everything that ends up putting ink on
 * paper. Three places used to re-implement the same NETWORK / SYSTEM /
 * SERIAL dispatch (the Electron `tickets:print` IPC, the HTTP
 * `/print/ticket` route used by iOS / web waiters, and the cloud-mode
 * `printerStation` polling loop). Each copy drifted slightly:
 *   - only one passed `forceProtocol` (so `.env` could still hijack
 *     real receipts via PRINTER_PROTOCOL=LPR);
 *   - the HTTP path didn't honour station/category routing at all, so
 *     iOS waiters couldn't split tickets to a kitchen printer;
 *   - the test-print buttons each constructed their own ESC/POS
 *     "Hello world" buffer four different ways.
 *
 * This module replaces all of that. Every print path now calls
 * `dispatchTicket()` (for real receipts/orders) or
 * `testPrintWithProfile()` (for the various test buttons), and protocol
 * resolution is uniform: the saved profile wins, port determines RAW vs
 * LPR, env vars are last-resort fallbacks.
 */

import { prisma } from '@db/client';
import type { PrinterProfileDTO, SettingsDTO } from '@shared/ipc';
import {
  findPrintRouteForCategory,
  normalizePrintRoutes,
} from '@shared/printRoutes';
import {
  buildCategoryDisplayOrder,
  enrichItemsWithCategoryId,
  sortKdsItemsByCategoryOrder,
} from './kdsStationRouting';
import {
  ESC_POS_FONT_A,
  ESC_POS_PC850,
  encodeEscposText,
  layoutFromSettings,
} from '../escposEncode';

import {
  buildEscposTicket,
  buildHtmlReceipt,
  printHtmlToSystemPrinter,
  sendToCupsRawPrinter,
  sendToPrinterVerbose,
  type TicketPrintPayload,
} from '../print';
import {
  notifyNoPrinter,
  notifyStationPrintFailed,
  notifyStationPrintQueued,
} from './printJobNotify';
import { logIgnored } from './logIgnored';

export type PrinterMode = 'NETWORK' | 'SYSTEM' | 'SERIAL';

export type PrintAttemptResult = { ok: boolean; error?: string };

export type DispatchResult = {
  ok: boolean;
  failures: number;
  firstError?: string;
  /** Every slip that failed waits in the retry queue: it prints by itself. */
  willRetry?: boolean;
  // One entry per physical print attempt. Useful for fine-grained
  // notifications ("kitchen printer offline, bar printer ok").
  perPrinter: Array<{ profileId: string; ok: boolean; error?: string }>;
};

// -------- profile selection ------------------------------------------------

export function profileMode(p: any): PrinterMode {
  return (p?.mode ||
    (p?.serialPath
      ? 'SERIAL'
      : p?.deviceName
        ? 'SYSTEM'
        : 'NETWORK')) as PrinterMode;
}

/**
 * Read every printer profile out of settings, normalising the legacy
 * singular `settings.printer` shape into the same array shape the new
 * UI uses. Disabled profiles are filtered out so callers never have to
 * remember.
 */
export function normalizePrinterProfiles(settings: any): PrinterProfileDTO[] {
  const arr = Array.isArray(settings?.printers) ? settings.printers : [];
  if (arr.length) {
    return arr.filter((p: any) => p && p.enabled !== false);
  }
  const legacy = settings?.printer;
  if (legacy && Object.keys(legacy).length) {
    return [
      {
        id: 'default',
        name: 'Default printer',
        enabled: true,
        ...legacy,
      } as PrinterProfileDTO,
    ];
  }
  return [];
}

export function pickPrinterProfile(
  settings: any,
  printerId?: string | null,
): PrinterProfileDTO | null {
  const profiles = normalizePrinterProfiles(settings);
  if (!profiles.length) return null;
  if (printerId) {
    const hit = profiles.find((p) => String(p.id) === String(printerId));
    if (hit) return hit;
  }
  return profiles[0] || null;
}

/**
 * The profile that should print customer receipts and any non-routed
 * ticket. Falls back through:
 *   1. routing.receiptPrinterId
 *   2. profile with id "default"
 *   3. first enabled profile
 */
export function pickActiveReceiptProfile(
  settings: any,
): PrinterProfileDTO | null {
  const receiptId =
    (settings as any)?.printerRouting?.receiptPrinterId || 'default';
  return (
    pickPrinterProfile(settings, receiptId) ||
    pickPrinterProfile(settings, 'default')
  );
}

// -------- core printing ----------------------------------------------------

const TRANSIENT_NET_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  // EHOSTDOWN means the host responded to ARP recently but isn't
  // accepting connections now — exactly the case the queue is for.
  // Without this, unplugging the printer for ~30 s makes the kernel
  // alternate between EHOSTUNREACH (queued, good) and EHOSTDOWN
  // (dropped, bad), so half the receipts disappear.
  'EHOSTDOWN',
]);

/**
 * Best-effort detection of "this might come back if we wait" errors,
 * working purely from the human-readable message string. Used by the
 * retry queue (PR 3) — `printWithProfile` already has a stricter
 * error-CODE check for in-flight retries; this looser one operates on
 * what the dispatcher actually exposes upward (a string).
 *
 * Examples we want to match:
 *   "Send failed (to 10.0.0.5:9100): connect ECONNREFUSED"
 *   "LPR connect timeout"
 *   "fetch failed"
 *   "socket hang up"
 *   "Address: 10.0.0.5:9100 — ETIMEDOUT"
 */
export function isTransientPrintError(err?: string | null): boolean {
  if (!err) return false;
  const e = String(err).toLowerCase();
  return /econnrefused|econnreset|etimedout|ehostunreach|ehostdown|enetunreach|enetdown|epipe|timeout|timed out|socket hang up|fetch failed|network|unreachable|unable to connect|host is down/.test(
    e,
  );
}

/**
 * Printers that just failed with a transient error, by profile id.
 *
 * A receipt printer that is out of paper or unplugged costs every payment
 * a 5s connect timeout plus one retry. During a rush that held each waiter
 * on the pay screen for ~10s, and the table lock with them. Payments skip
 * a printer marked here; any successful print (usually the retry loop's)
 * clears the mark. Once the hold runs out, ONE payment probes the printer
 * while the rest keep skipping — otherwise every waiter paying at that
 * moment sat through the timeout together.
 */
const printerDown = new Map<string, { since: number; probing: boolean }>();
export const PRINTER_DOWN_HOLD_MS = 60_000;

export function markPrinterResult(
  profileId: string,
  ok: boolean,
  error?: string,
) {
  if (!ok && isTransientPrintError(error)) {
    printerDown.set(profileId, { since: Date.now(), probing: false });
  } else {
    // Printed, or answered with an error waiting cannot fix (paper,
    // cover): either way the printer is reachable.
    printerDown.delete(profileId);
  }
}

/**
 * Whether a payment should skip this printer. Past the hold the first
 * caller gets `false` and becomes the probe; its result re-marks or
 * clears the printer.
 */
export function printerRecentlyDown(
  profileId: string,
  now: number = Date.now(),
): boolean {
  const st = printerDown.get(profileId);
  if (!st) return false;
  if (now - st.since <= PRINTER_DOWN_HOLD_MS || st.probing) return true;
  st.probing = true;
  return false;
}

/** Tests only. */
export function resetPrinterDownForTests(): void {
  printerDown.clear();
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Print a payload to a single, known profile. This is intentionally
 * "dumb" — no routing, no notifications, no DB writes. Caller decides
 * those.
 *
 * Protocol resolution for NETWORK printers:
 *   - `opts.forceProtocol` wins if provided (used by the per-profile
 *     Test print button so a stale env var can never hijack the test);
 *   - otherwise port 515 → LPR, anything else → RAW/JetDirect;
 *   - the legacy PRINTER_PROTOCOL env var is no longer honoured.
 */
export async function printWithProfile(
  payload: TicketPrintPayload,
  settings: SettingsDTO,
  profile: PrinterProfileDTO,
  opts: { forceProtocol?: 'RAW' | 'LPR'; retries?: number } = {},
): Promise<PrintAttemptResult> {
  // A throw (serial module missing, bad port path, temp dir, a payload the
  // encoder chokes on) must come back as a failed print. Thrown, it took
  // down a routed dispatch with every other printer's result, queued no
  // retry, and left a probing printer marked down for good.
  try {
    return await printWithProfileUnsafe(payload, settings, profile, opts);
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e || 'Print failed') };
  }
}

async function printWithProfileUnsafe(
  payload: TicketPrintPayload,
  settings: SettingsDTO,
  profile: PrinterProfileDTO,
  opts: { forceProtocol?: 'RAW' | 'LPR'; retries?: number },
): Promise<PrintAttemptResult> {
  const mode = profileMode(profile);
  const retries = Math.max(0, Number(opts.retries ?? 0));

  if (mode === 'SYSTEM') {
    const raw = (profile as any)?.systemRawEscpos !== false;
    if (raw) {
      const data = buildEscposTicket(payload, settings);
      return await sendToCupsRawPrinter({
        deviceName: profile?.deviceName,
        data,
      });
    }
    const html = buildHtmlReceipt(payload, settings);
    return await printHtmlToSystemPrinter({
      html,
      deviceName: profile?.deviceName,
      silent: profile?.silent !== false,
    });
  }

  if (mode === 'SERIAL') {
    const path = String(profile?.serialPath || '').trim();
    if (!path) return { ok: false, error: 'Serial port not configured' };
    const cfg = {
      path,
      baudRate: Number(profile?.baudRate || 19200),
      dataBits: (Number(profile?.dataBits || 8) === 7 ? 7 : 8) as 7 | 8,
      stopBits: (Number(profile?.stopBits || 1) === 2 ? 2 : 1) as 1 | 2,
      parity: String(profile?.parity || 'none') as 'none' | 'even' | 'odd',
    };
    const data = buildEscposTicket(payload, settings);
    const { sendToSerialPrinter } = await import('../serial');
    return await sendToSerialPrinter(cfg as any, data);
  }

  // NETWORK
  // Saved profile wins; env vars only kick in if the UI was never
  // touched (true headless installs).
  const ip = profile?.ip || process.env.PRINTER_IP;
  const port = Number(profile?.port || process.env.PRINTER_PORT || 9100);
  if (!ip) return { ok: false, error: 'Printer IP not configured' };
  const data = buildEscposTicket(payload, settings);
  const forceProtocol =
    opts.forceProtocol ?? (port === 515 ? ('LPR' as const) : ('RAW' as const));

  let lastErr: string | undefined;
  let lastCode: string | undefined;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(250 * Math.pow(2, attempt - 1));
    const r = await sendToPrinterVerbose(ip, port, data, { forceProtocol });
    if (r.ok) return { ok: true };
    lastErr = r.error;
    lastCode = (r as any).code;
    // Only retry on transient network blips; "out of paper" etc. won't
    // recover by waiting 250ms.
    if (!lastCode || !TRANSIENT_NET_CODES.has(lastCode)) break;
  }
  return { ok: false, error: lastErr || `Send failed (to ${ip}:${port})` };
}

// -------- order routing ----------------------------------------------------

type OrderBucket = {
  printerId: string;
  payload: TicketPrintPayload;
};

function printerNamesFromSettings(settings: any): Record<string, string> {
  const names: Record<string, string> = {};
  const arr = Array.isArray(settings?.printers) ? settings.printers : [];
  for (const p of arr) {
    const id = String(p?.id || '').trim();
    if (!id) continue;
    names[id] = String(p?.name || '').trim();
  }
  return names;
}

/**
 * Align printed lines with the admin menu category order. SKU-only lines
 * get `categoryId` filled from the live menu first so they still sort.
 */
async function orderPayloadItemsForPrint(
  items: any[] | undefined,
): Promise<any[]> {
  const list = Array.isArray(items) ? items : [];
  if (list.length === 0) return list;
  const skus = Array.from(
    new Set(list.map((it) => String(it?.sku || '')).filter(Boolean)),
  );
  const [menuRows, categories] = await Promise.all([
    skus.length
      ? prisma.menuItem
          .findMany({
            where: { sku: { in: skus } },
            select: { sku: true, categoryId: true },
          } as any)
          .catch(logIgnored('printDispatcher:354', []))
      : [],
    prisma.category
      .findMany({ select: { id: true, sortOrder: true } } as any)
      .catch(logIgnored('printDispatcher:358', [])),
  ]);
  const categoryOrder = buildCategoryDisplayOrder(categories as any[]);
  const skuToCategoryId: Record<string, number> = {};
  for (const m of menuRows as any[]) {
    const categoryId = Number(m.categoryId);
    if (Number.isFinite(categoryId) && categoryId > 0) {
      skuToCategoryId[String(m.sku)] = categoryId;
    }
  }
  return sortKdsItemsByCategoryOrder(
    enrichItemsWithCategoryId(list, skuToCategoryId),
    categoryOrder,
  );
}

/**
 * For routed ORDER tickets: one slip per named routing whose categories
 * appear on the order. Two routings that share a printer still produce
 * two tickets. Items whose category is on no routing fall through to
 * `printerRouting.fallbackPrinterId` (or `station.ALL` for back-compat)
 * as a single leftover slip.
 *
 * SKUs without `categoryId`/`categoryName` on the line item itself get
 * filled in from a single batched menu lookup so the renderer doesn't
 * have to thread that info through.
 */
async function buildOrderBuckets(
  payload: TicketPrintPayload,
  settings: any,
): Promise<OrderBucket[]> {
  const routing = (settings as any)?.printerRouting || {};
  const stationRouting = (routing?.station || {}) as Record<string, string>;
  const fallbackPrinterId = String(
    routing?.fallbackPrinterId || stationRouting?.ALL || '',
  ).trim();
  const routes = normalizePrintRoutes(routing, {
    printerNames: printerNamesFromSettings(settings),
  });

  const items: any[] = Array.isArray(payload?.items) ? payload.items : [];
  const skus = Array.from(
    new Set(items.map((it) => String(it?.sku || '')).filter(Boolean)),
  );
  const [menuRows, categories] = await Promise.all([
    skus.length
      ? prisma.menuItem
          .findMany({
            where: { sku: { in: skus } },
            select: { sku: true, station: true, categoryId: true },
          } as any)
          .catch(logIgnored('printDispatcher:409', []))
      : [],
    prisma.category
      .findMany({ select: { id: true, sortOrder: true } } as any)
      .catch(logIgnored('printDispatcher:413', [])),
  ]);
  const categoryOrder = buildCategoryDisplayOrder(categories as any[]);
  const bySku = new Map<string, { station?: string; categoryId?: number }>();
  const skuToCategoryId: Record<string, number> = {};
  for (const m of menuRows as any[]) {
    const sku = String(m.sku);
    const categoryId = Number(m.categoryId);
    bySku.set(sku, {
      station: String(m.station || ''),
      categoryId,
    });
    if (Number.isFinite(categoryId) && categoryId > 0) {
      skuToCategoryId[sku] = categoryId;
    }
  }

  const FALLBACK_KEY = '__fallback__';
  const groups = new Map<
    string,
    { printerId: string; routeLabel: string; items: any[] }
  >();
  // Enrich before sort so SKU-only lines still follow admin category order.
  const orderedItems = sortKdsItemsByCategoryOrder(
    enrichItemsWithCategoryId(items, skuToCategoryId),
    categoryOrder,
  );
  for (const it of orderedItems) {
    const sku = String(it?.sku || '');
    const info = sku ? bySku.get(sku) : undefined;
    const categoryId = Number.isFinite(Number(it?.categoryId))
      ? Number(it.categoryId)
      : info?.categoryId;
    const route = findPrintRouteForCategory(routes, {
      categoryId,
      categoryName: it?.categoryName,
    });
    const groupKey = route?.id || FALLBACK_KEY;
    const printerId = String(
      route?.printerId || fallbackPrinterId || '',
    ).trim();
    const routeLabel = String(route?.name || '').trim();
    if (!groups.has(groupKey)) {
      groups.set(groupKey, { printerId, routeLabel, items: [] });
    }
    groups.get(groupKey)!.items.push({ ...it, station: 'ALL', categoryId });
  }

  return Array.from(groups.values()).map((g) => {
    const meta = {
      ...((payload as any)?.meta || {}),
      kind: 'ORDER',
      station: 'ALL',
      hidePrices: true,
    } as Record<string, unknown>;
    if (g.routeLabel) meta.routeLabel = g.routeLabel;
    else delete meta.routeLabel;
    return {
      printerId: g.printerId,
      payload: {
        ...payload,
        items: g.items,
        meta,
      },
    };
  });
}

// -------- printer-offline retry queue (PR 3) -----------------------------

/**
 * Backoff schedule for the persisted retry queue. The first element is
 * the wait BEFORE the SECOND attempt (because attempt 1 is the
 * synchronous live one), and so on.
 *
 * Receipts give up after ~4 minutes (the payment is recorded either way).
 * Kitchen and bar slips used to give up on the same schedule: a printer
 * that was off for five minutes lost every order sent meanwhile, nothing
 * printed when it came back, and nobody was told. They now keep trying
 * every {@link STATION_RETRY_EVERY_MS} for {@link STATION_RETRY_WINDOW_MS},
 * so they print within seconds of the printer coming back, marked late.
 */
const RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 180_000];
export const RETRY_MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1; // 5 incl. the live one
const STATION_RETRY_DELAYS_MS = [5_000, 15_000];
export const STATION_RETRY_EVERY_MS = 30_000;
export const STATION_RETRY_WINDOW_MS = 2 * 60 * 60_000;

/** Kitchen/bar slips (orders and voids), as opposed to guest receipts. */
export function isStationSlip(payload: unknown): boolean {
  const kind = String((payload as any)?.meta?.kind || '').toUpperCase();
  return kind === 'ORDER';
}

/**
 * A slip for the guest: the receipt, the bill before paying, a corrective
 * slip. Given up on, it used to go FAILED in silence and stay out of
 * Printer jobs (QA round 6, #9): it is listed and alerted now, like a
 * kitchen slip, and can be printed again.
 */
export function isGuestReceipt(payload: unknown): boolean {
  const kind = String((payload as any)?.meta?.kind || '').toUpperCase();
  return kind === 'PAYMENT' || kind === 'TICKET' || kind === 'CORRECTION';
}

/** Jobs staff are told about and shown under Printer jobs. */
export function printJobIsWatched(payload: unknown): boolean {
  return isStationSlip(payload) || isGuestReceipt(payload);
}

/**
 * What happens after `attempts` failed physical attempts of one job:
 * wait `delayMs` and try again, or give up.
 */
export function printRetryPlan(input: {
  attempts: number;
  station: boolean;
  /** When the job first failed (its row's createdAt). */
  firstFailedAt: number;
  now?: number;
}): { status: 'RETRY'; delayMs: number } | { status: 'FAILED' } {
  const attempts = Math.max(1, Number(input.attempts) || 1);
  const now = input.now ?? Date.now();
  if (input.station) {
    if (now - input.firstFailedAt >= STATION_RETRY_WINDOW_MS) {
      return { status: 'FAILED' };
    }
    return {
      status: 'RETRY',
      delayMs: STATION_RETRY_DELAYS_MS[attempts - 1] ?? STATION_RETRY_EVERY_MS,
    };
  }
  if (attempts >= RETRY_MAX_ATTEMPTS) return { status: 'FAILED' };
  return {
    status: 'RETRY',
    delayMs: RETRY_DELAYS_MS[attempts - 1] ?? RETRY_DELAYS_MS.at(-1)!,
  };
}

export type RetryWakeup = (dueAtMs: number) => void;
let retryWakeup: RetryWakeup | null = null;

/**
 * Register a callback invoked every time a new RETRY row is persisted.
 * The printer-station loop uses this to wake up early instead of
 * waiting for its idle interval to elapse.
 */
export function setRetryWakeup(fn: RetryWakeup | null): void {
  retryWakeup = fn;
}

function ticketTypeFor(payload: TicketPrintPayload): string {
  // PrintJob.type is constrained to RECEIPT / X_REPORT / Z_REPORT / TEST.
  // Real customer/order prints all map to RECEIPT — the retry queue
  // never carries reports.
  void payload;
  return 'RECEIPT';
}

type UnprintedSlip = {
  payload: TicketPrintPayload;
  /** Null when it failed before a printer was picked. */
  printerProfileId: string | null;
  error: string;
  priorAttempts: number;
  printerName?: string;
};

/**
 * A slip nothing will retry: kept as FAILED, so it is listed under Printer
 * jobs and can be printed again, and people are told.
 */
async function recordUnprintedSlip(slip: UnprintedSlip): Promise<void> {
  try {
    await prisma.printJob.create({
      data: {
        type: ticketTypeFor(slip.payload) as any,
        payloadJson: slip.payload as any,
        status: 'FAILED' as any,
        attempts: slip.priorAttempts,
        lastError: slip.error || null,
        printerProfileId: slip.printerProfileId || null,
      } as any,
    });
    console.warn(
      `[PrinterRetry] Not printed after ${slip.priorAttempts} attempt(s) (printer=${slip.printerProfileId}): ${slip.error}`,
    );
  } catch (e: any) {
    // DB write failure is a real problem — surface it so we don't
    // silently lose the retry state. A common cause is the migration
    // not having been applied (missing `attempts` column).
    console.error(
      `[PrinterRetry] FAILED row write rejected: ${e?.message || e}`,
    );
  }
  if (printJobIsWatched(slip.payload)) {
    await notifyStationPrintFailed({
      payload: slip.payload,
      printerName: slip.printerName,
      printerId: slip.printerProfileId,
      error: slip.error,
    });
  }
}

/**
 * Persist a failed print as a RETRY row (or FAILED if exhausted). One row
 * per job: the printer-station loop updates this row on every later
 * attempt (see `printerStation.ts`), so the print log shows one line with
 * its attempt count and final status instead of a FAILED row per try.
 *
 * `priorAttempts` is "how many physical attempts have already been made
 * including the one that just failed", so a first failure passes 1.
 *
 * A kitchen slip entering the queue tells the till, every phone and the
 * waiter who sent it (see `printJobNotify.ts`).
 */
export async function enqueuePrintRetry(
  args: UnprintedSlip,
): Promise<{ status: 'RETRY' | 'FAILED'; nextAttemptAt?: Date }> {
  const attempts = Math.max(1, Number(args.priorAttempts || 0));
  const station = isStationSlip(args.payload);
  // When the order was sent, so a late print can say so.
  const payload = {
    ...args.payload,
    meta: {
      ...((args.payload as any)?.meta || {}),
      sentAtIso:
        (args.payload as any)?.meta?.sentAtIso || new Date().toISOString(),
    },
  } as TicketPrintPayload;
  const plan = printRetryPlan({
    attempts,
    station,
    firstFailedAt: Date.now(),
  });
  if (plan.status === 'FAILED') {
    await recordUnprintedSlip({ ...args, payload, priorAttempts: attempts });
    return { status: 'FAILED' };
  }

  const nextAttemptAt = new Date(Date.now() + plan.delayMs);
  try {
    await prisma.printJob.create({
      data: {
        type: ticketTypeFor(payload) as any,
        payloadJson: payload as any,
        status: 'RETRY' as any,
        attempts,
        lastError: args.error || null,
        nextAttemptAt,
        printerProfileId: args.printerProfileId || null,
      } as any,
    });
    console.log(
      `[PrinterRetry] Queued attempt #${attempts + 1} for printer=${args.printerProfileId} in ${Math.round(
        plan.delayMs / 1000,
      )}s (error: ${args.error})`,
    );
  } catch (e: any) {
    console.error(
      `[PrinterRetry] RETRY row write rejected: ${e?.message || e}`,
    );
    // Nothing will retry it now, so somebody has to know.
    if (printJobIsWatched(payload)) {
      await notifyStationPrintFailed({
        payload,
        printerName: args.printerName,
        printerId: args.printerProfileId,
        error: args.error,
      });
    }
    return { status: 'FAILED' };
  }
  if (printJobIsWatched(payload)) {
    await notifyStationPrintQueued({
      payload,
      printerName: args.printerName,
      printerId: args.printerProfileId,
    });
  }

  // Wake the loop early so it doesn't snooze through this retry.
  try {
    retryWakeup?.(nextAttemptAt.getTime());
  } catch (e: any) {
    console.warn(`[PrinterRetry] wakeup callback threw: ${e?.message || e}`);
  }
  return { status: 'RETRY', nextAttemptAt };
}

/**
 * Read every RETRY row whose `nextAttemptAt` has passed. Capped so a
 * massive backlog doesn't block the loop.
 */
export async function loadDuePrintRetries(limit = 10) {
  const now = new Date();
  return await prisma.printJob
    .findMany({
      where: {
        status: 'RETRY' as any,
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      orderBy: { nextAttemptAt: 'asc' },
      take: limit,
    })
    .catch(logIgnored('printDispatcher:692', []));
}

/**
 * When the earliest RETRY row is due — in the past when rows are already
 * overdue. The printer-station loop uses this to schedule its next
 * wake-up exactly on time instead of polling blindly.
 *
 * It used to look only at rows due in the future, so a backlog bigger
 * than one batch (an outage with 20+ receipts and kitchen chits) left the
 * overdue remainder to the 5-minute idle nap after each batch.
 */
export async function nextPendingRetryAt(): Promise<Date | null> {
  const row = await prisma.printJob
    .findFirst({
      where: { status: 'RETRY' as any },
      orderBy: { nextAttemptAt: 'asc' },
      select: { nextAttemptAt: true },
    })
    .catch(logIgnored('printDispatcher:711', null));
  if (!row) return null;
  return row.nextAttemptAt ?? new Date(0);
}

/**
 * The high-level entry point used by every receipt/order handler.
 *
 * Behaviour:
 *   - PAYMENT / RECEIPT / unspecified: print one slip to the receipt
 *     profile.
 *   - ORDER + routing enabled: split items by category, print one slip
 *     per destination printer in parallel (one TCP connection each).
 *     A slow or dead kitchen must not delay the bar slip.
 *   - ORDER + routing disabled: print one slip to the receipt profile,
 *     same as a regular receipt.
 *
 * Returns a per-printer breakdown so callers can produce useful
 * notifications.
 *
 * `persistRetryOnTransientFailure` (PR 3) opts the caller into the
 * retry queue: any per-destination failure with a transient-looking
 * error gets enqueued for the printer-station loop to keep retrying
 * (~4 min total). One that waiting cannot fix (paper, a wrong cable) is
 * kept under Printer jobs instead. Either way the people who need to know
 * are told from here, once, so callers only report their own outcome.
 * Kitchen/station callers should not await this — use
 * {@link fireDispatchTicket} so a 5s connect timeout cannot freeze the
 * waiter. Payments still wait because fiscalization + `printed: false`
 * need a definite answer.
 */
export type DispatchTicketOpts = {
  retries?: number;
  persistRetryOnTransientFailure?: boolean;
  /**
   * Payments: when the receipt printer failed a moment ago, queue the
   * receipt for the retry loop instead of waiting on another connect
   * timeout. The retry loop itself never sets this, so it keeps probing.
   */
  skipIfPrinterDown?: boolean;
  /**
   * For the printer-station loop: how many attempts the row already
   * has. Used to compute the next backoff if THIS attempt also
   * fails.
   */
  priorAttempts?: number;
};

export function paymentPrintWaitsForPrinters(kind: unknown): boolean {
  return String(kind || '').toUpperCase() === 'PAYMENT';
}

/**
 * Start ESC/POS dispatch and return immediately.
 *
 * Kitchen Send used to `await dispatchTicket()` over LAN, so every
 * destination's connect timeout (default 5s + one retry) stacked on the
 * waiter's button — and `/print/*` allows 90s. Failures still land on
 * the retry queue via `persistRetryOnTransientFailure`.
 */
export function fireDispatchTicket(
  payload: TicketPrintPayload,
  settings: SettingsDTO,
  opts: DispatchTicketOpts | undefined,
  onDone?: (result: DispatchResult) => void,
): void {
  void dispatchTicket(payload, settings, opts)
    .then((result) => {
      try {
        onDone?.(result);
      } catch (e) {
        console.error('[print] dispatch onDone threw:', e);
      }
    })
    .catch(async (e) => {
      console.error('[print] background dispatch failed:', e);
      if (opts?.persistRetryOnTransientFailure) {
        const profile = pickActiveReceiptProfile(settings);
        await recordUnprintedSlip({
          payload,
          printerProfileId: profile?.id ?? null,
          printerName: profile?.name,
          error: String((e as Error)?.message || e),
          priorAttempts: 1,
        });
      }
      try {
        onDone?.({
          ok: false,
          failures: 1,
          firstError: String((e as Error)?.message || e),
          perPrinter: [],
        });
      } catch {
        // ignore
      }
    });
}

export async function dispatchTicket(
  payload: TicketPrintPayload,
  settings: SettingsDTO,
  opts: DispatchTicketOpts = {},
): Promise<DispatchResult> {
  // Default to ONE silent retry for transient TCP errors. Empirically
  // this is the single highest-impact reliability tweak: most Wi-Fi
  // blips and printer half-second hiccups recover well within 250ms,
  // and a single retry hides them entirely from the waiter. If a print
  // is still failing on the second attempt it's almost certainly a
  // real outage (paper, power, network) — let the user see the error.
  const retries = opts.retries ?? 1;

  const fallback = pickActiveReceiptProfile(settings);
  if (!fallback) {
    if (opts.persistRetryOnTransientFailure) notifyNoPrinter();
    return {
      ok: false,
      failures: 1,
      firstError: 'No printer configured',
      perPrinter: [],
    };
  }

  const meta: any = (payload as any)?.meta || {};
  const kind = String(meta?.kind || '').toUpperCase();
  const routingEnabled = Boolean((settings as any)?.printerRouting?.enabled);

  // priorAttempts defaults to 1 (this very call IS attempt #1). The
  // retry-loop path overrides it with the row's running attempt count
  // so the backoff schedule advances correctly across restarts.
  const priorAttempts = Math.max(1, Number(opts.priorAttempts ?? 1));

  // Helper: keep one destination's failed slip, if asked. True when it
  // waits in the retry queue, so it will print by itself. Swallows its own
  // DB errors so a retry-table problem can't break a real print.
  const keepFailedSlip = async (
    bucketPayload: TicketPrintPayload,
    profileId: string,
    error?: string,
  ): Promise<boolean> => {
    if (!opts.persistRetryOnTransientFailure) {
      console.log(
        `[PrinterRetry] Not persisting (caller didn't opt in): ${error}`,
      );
      return false;
    }
    const slip: UnprintedSlip = {
      payload: bucketPayload,
      printerProfileId: profileId,
      error: error || 'print failed',
      priorAttempts,
      printerName: pickPrinterProfile(settings, profileId)?.name,
    };
    if (isTransientPrintError(error)) {
      return (await enqueuePrintRetry(slip)).status === 'RETRY';
    }
    // Paper out, a wrong cable: waiting does not fix it, so nothing retries
    // it. Such a slip used to be dropped here; reports (not watched) answer
    // the person who asked for them instead.
    if (printJobIsWatched(bucketPayload)) await recordUnprintedSlip(slip);
    return false;
  };

  if (!routingEnabled || kind !== 'ORDER') {
    const orderedPayload = {
      ...payload,
      items: await orderPayloadItemsForPrint(payload.items),
    };
    if (opts.skipIfPrinterDown && printerRecentlyDown(fallback.id)) {
      // Reads as transient so the receipt joins the retry queue.
      const error = 'Printer offline (timeout on the last attempt)';
      return {
        ok: false,
        failures: 1,
        firstError: error,
        willRetry: await keepFailedSlip(orderedPayload, fallback.id, error),
        perPrinter: [{ profileId: fallback.id, ok: false, error }],
      };
    }
    const r = await printWithProfile(orderedPayload, settings, fallback, {
      retries,
    });
    markPrinterResult(fallback.id, r.ok, r.error);
    const willRetry =
      !r.ok && (await keepFailedSlip(orderedPayload, fallback.id, r.error));
    return {
      ok: r.ok,
      failures: r.ok ? 0 : 1,
      firstError: r.error,
      willRetry,
      perPrinter: [{ profileId: fallback.id, ok: r.ok, error: r.error }],
    };
  }

  const buckets = await buildOrderBuckets(payload, settings);
  // Different printers still fire in parallel. Slips that share a
  // printer (Grill + Cold Starters on Kitchen) must go out one after
  // another so ESC/POS jobs do not interleave on the same socket.
  const byPrinter = new Map<string, typeof buckets>();
  for (const bucket of buckets) {
    const key = String(bucket.printerId || '');
    if (!byPrinter.has(key)) byPrinter.set(key, []);
    byPrinter.get(key)!.push(bucket);
  }
  let allWillRetry = true;
  const perPrinter = (
    await Promise.all(
      Array.from(byPrinter.values()).map(async (list) => {
        const out: DispatchResult['perPrinter'] = [];
        for (const bucket of list) {
          const prof =
            pickPrinterProfile(settings, bucket.printerId) || fallback;
          const r = await printWithProfile(bucket.payload, settings, prof, {
            retries,
          });
          markPrinterResult(prof.id, r.ok, r.error);
          if (
            !r.ok &&
            // Keep THIS bucket only — a routed order whose food slip went
            // through but whose drinks slip didn't should only retry the
            // drinks slip.
            !(await keepFailedSlip(bucket.payload, prof.id, r.error))
          ) {
            allWillRetry = false;
          }
          out.push({ profileId: prof.id, ok: r.ok, error: r.error });
        }
        return out;
      }),
    )
  ).flat();
  const failures = perPrinter.filter((p) => !p.ok).length;
  const firstError = perPrinter.find((p) => !p.ok)?.error;
  return {
    ok: failures === 0,
    failures,
    firstError,
    willRetry: failures > 0 && allWillRetry,
    perPrinter,
  };
}

// -------- test prints ------------------------------------------------------

/**
 * "Hello world" ESC/POS slip used by every test-print path. Header is
 * double-size so it stands out from real tickets at a glance.
 */
export function buildTestPrintBuffer(
  opts: {
    title?: string;
    printerName?: string;
    mode?: PrinterMode;
    detail?: string;
    paperWidthMm?: 58 | 80;
  } = {},
): Buffer {
  const title = opts.title || 'OneTap POS Test Print';
  const layout = layoutFromSettings({
    printers: [{ id: 'default', paperWidthMm: opts.paperWidthMm }],
  });
  const body: string[] = [`${layout.sep}\n`];
  if (opts.printerName) body.push(`Printer: ${opts.printerName}\n`);
  if (opts.mode) body.push(`Mode:    ${opts.mode}\n`);
  if (opts.detail) body.push(`${opts.detail}\n`);
  body.push(`Time:    ${new Date().toISOString()}\n`);
  return Buffer.concat([
    Buffer.from([0x1b, 0x40]), // ESC @
    ESC_POS_FONT_A,
    ESC_POS_PC850,
    Buffer.from([0x1b, 0x61, 0x01]), // center
    Buffer.from([0x1b, 0x21, 0x30]), // double size
    encodeEscposText(` ${title}\n`),
    Buffer.from([0x1b, 0x21, 0x00]),
    Buffer.from([0x1b, 0x61, 0x00]),
    encodeEscposText(body.join('')),
    Buffer.from([0x0a]),
    Buffer.from([0x1d, 0x56, 0x41, 0x10]), // GS V A partial cut
  ]);
}

/**
 * Send a hello-world test slip to a specific profile. Used by the per-
 * profile "Test print" button in Admin Settings AND by the older
 * settings:testPrint / testPrintVerbose IPC handlers (which now resolve
 * to the active receipt profile and call this).
 *
 * For NETWORK printers the protocol is forced from the typed port so a
 * stale `.env` can't hijack the test.
 */
export async function testPrintWithProfile(
  profile: PrinterProfileDTO,
  settings: SettingsDTO,
): Promise<PrintAttemptResult> {
  const mode = profileMode(profile);
  const detail =
    mode === 'NETWORK'
      ? `Address: ${profile?.ip || '?'}:${profile?.port || 9100}`
      : mode === 'SYSTEM'
        ? `Device:  ${profile?.deviceName || '(default)'}`
        : `Serial:  ${profile?.serialPath || '(none)'}`;
  const data = buildTestPrintBuffer({
    printerName: profile?.name,
    mode,
    detail,
    paperWidthMm: profile?.paperWidthMm === 58 ? 58 : 80,
  });

  if (mode === 'SYSTEM') {
    const raw = (profile as any)?.systemRawEscpos !== false;
    if (raw) {
      return await sendToCupsRawPrinter({
        deviceName: profile?.deviceName,
        data,
      });
    }
    // Non-raw drivers (PostScript / PCL) need real HTML, not ESC/POS
    // bytes — otherwise they print the control codes verbatim.
    const html = buildHtmlReceipt(
      {
        area: 'TEST',
        tableLabel: profile?.name || 'USB',
        covers: null,
        items: [{ name: 'Hello, world!', qty: 1, unitPrice: 0, vatRate: 0 }],
        note: null,
        userName: 'POS',
        meta: { vatEnabled: false },
      } as any,
      settings,
    );
    return await printHtmlToSystemPrinter({
      html,
      deviceName: profile?.deviceName,
      silent: profile?.silent !== false,
    });
  }

  if (mode === 'SERIAL') {
    const path = String(profile?.serialPath || '').trim();
    if (!path) return { ok: false, error: 'Serial port not selected.' };
    const cfg = {
      path,
      baudRate: Number(profile?.baudRate || 19200),
      dataBits: (Number(profile?.dataBits || 8) === 7 ? 7 : 8) as 7 | 8,
      stopBits: (Number(profile?.stopBits || 1) === 2 ? 2 : 1) as 1 | 2,
      parity: String(profile?.parity || 'none') as 'none' | 'even' | 'odd',
    };
    const { sendToSerialPrinter } = await import('../serial');
    return await sendToSerialPrinter(cfg as any, data);
  }

  // NETWORK
  const ip = String(profile?.ip || '').trim() || process.env.PRINTER_IP;
  const port = Number(profile?.port || process.env.PRINTER_PORT || 9100);
  if (!ip) return { ok: false, error: 'Printer IP is empty.' };
  const forceProtocol = port === 515 ? ('LPR' as const) : ('RAW' as const);
  const r = await sendToPrinterVerbose(ip, port, data, { forceProtocol });
  return r.ok
    ? { ok: true }
    : { ok: false, error: r.error || 'Network print failed' };
}
