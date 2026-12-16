import http from 'http';
import https from 'https';
import fs from 'fs';
import url from 'url';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { onModelWrite, prisma } from '@db/client';
import {
  decodeLanSessionToken,
  issueLanSessionToken,
  issueManagerApprovalToken,
} from './services/lanSessionToken';
import {
  eventStreamsToClose,
  tokenAllowedInQuery,
  isJsonContentType,
  isWriteMethod,
  parseOptionalIsoDate,
  webAppServedTo,
} from './services/lanRequestGuards';
import bcrypt from 'bcryptjs';
import {
  CreateMenuCategoryInputSchema,
  CreateUserInputSchema,
  DeleteUserInputSchema,
  UpdateMenuCategoryInputSchema,
  UpdateUserInputSchema,
} from '@shared/ipc';
import { categoryIconOrNull } from '@shared/categoryIcon';
import { salaryFromUser, salaryWriteData } from '@shared/staffSalary';
import { resolveHostIntent } from '@shared/tableIntent';
import { isStoreCounterArea } from '@shared/editionCapabilities';
import { saleCorrectionHttpStatus } from '@shared/saleCorrection';
import {
  DEVICE_TOKEN_HEADER,
  PAIRED_DEVICE_PATHS,
  PAIRING_REQUIRED,
  PAIRING_REQUIRED_MESSAGE,
  bootSettingsForSignIn,
  issueDeviceToken,
  verifyDeviceToken,
} from './services/lanPreAuth';
import {
  APP_UPDATE_REQUIRED,
  APP_VERSION_HEADER,
  MIN_WAITER_APP_VERSION,
  appUpdateRequiredMessage,
  appVersionTooOld,
} from '@shared/appVersion';
import { recordTicketSend, ticketCapturedAt } from './services/ticketSend';
import { checkOrderSlip } from './services/orderSlip';
import { currentSittingCovers } from './services/sittingCovers';
import {
  itemVoidReplay,
  voidTicketItem,
  voidWholeTicket,
} from './services/ticketVoid';
import { printFiscalReceiptForSale } from './services/fiscalReceiptReprint';
import { revokeSessionsForUser } from './services/ipcSession';
import { resolveLanTokenSubject } from './services/lanAuth';
import { coreServices } from './services/core';
import { checkManagerPinFromLan } from './services/managerPinLan';
import { classifyPrinterError } from './print';
import {
  approvalScope,
  claimApprovalUse,
  releaseApprovalUse,
  voidLineIdentity,
} from './services/approvalUse';
import { applyOpenAtLogin, isOpenAtLoginEnabled } from './services/hostRuntime';
import {
  dispatchTicket,
  fireDispatchTicket,
  isTransientPrintError,
  paymentPrintWaitsForPrinters,
  pickActiveReceiptProfile,
  testPrintWithProfile,
} from './services/printDispatcher';
import {
  fiscalizePaymentOnce,
  sittingFiscalGate,
  flagVoidAfterFiscalization,
  getFiscalTokenHint,
  testFiscalConnection,
  testMinimalCloudInvoice,
  warmFiscalConnection,
} from './services/fiscal';
import {
  notifyAdminsAndActor,
  notifyPaymentDiscount,
  reportAuditWriteFailure,
} from './services/adminAlerts';
import { stripTransferTagsFromNote } from '@shared/utils/transferNote';
import { captureException } from './services/sentry';
import {
  VOID_ITEM_PREFIX,
  VOID_TICKET_PREFIX,
  checkPaymentForAlerts,
  checkVoidForAlerts,
} from './services/fraudAlerts';
import * as reservationsService from './services/reservations';
import {
  assertDiningFloorEnabled,
  assertStaffRoleAllowed,
  assertStoreCounterAllowed,
  storePlanBlocksKds,
  storePlanBlocksReservations,
  storePlanBlocksTables,
  withLicenseEdition,
} from './services/license';
import {
  broadcastTicketsChanged,
  broadcastLayoutChanged,
  broadcastSettingsChanged,
  broadcastUsersChanged,
  broadcastPrinterEvent,
  broadcastNotificationsChanged,
  ensureSseKeepAlive,
  sseCatchupIfMissed,
} from './services/realtime';
import { getFloorSnapshot } from './services/floorSnapshot';
import { asTicketLogItems, ticketCreatedAtIso } from '@shared/ticketLogItems';
import { readTableMerges, writeTableMerges } from './services/tableMerges';
import { transferTableLocal } from './services/tableTransfer';
import { checkFloorTable } from './services/floorTables';
import { markRepeatedKitchenSlip } from './services/slipRepeat';
import { countLowStockMenuItems } from './services/menuStock';
import {
  checkPaymentOwnership,
  notifyOwnerOfPayment,
} from './services/paymentOwnership';
import {
  listStationPrintJobs,
  reprintStationPrintJob,
} from './services/printJobs';
import { notifyOwnerOfVoid, printVoidSlip } from './services/voidFollowUp';
import {
  describeFloorLayoutProblem,
  floorLayoutProblem,
} from '@shared/floorLayoutCheck';
import {
  settleTableAfterPayment,
  answerRecordedRequest,
  isPaymentReprint,
  paymentPrintAccepted,
  paymentShouldCloseTable,
  tableAlreadyPaidResult,
  tableIsOpenForPayment,
  afterPaymentLock,
  finishAfterPaymentLock,
  withPaymentLockThen,
} from './services/paymentSettle';
import { findStaleBillPayment } from './services/staleBill';
import { checkPaymentApproval } from './services/paymentApproval';
import { checkPaymentLines } from './services/paymentLines';
import { noticeShortPin } from './services/shortPinNotice';
import { INVALID_SPLIT, normalizePaymentSplit } from '@shared/paymentSplits';
import { checkCashLimit, preparePaymentAnswer } from '@shared/cashLimit';
import { noteClientVersion } from './services/clientVersions';
import { noteDatabaseBusy } from './services/dbBusy';
import {
  paymentReceiptPrints,
  voidTicketWithoutBill,
} from './services/routeGuards';
import {
  isDatabaseError,
  staffSafeMessage,
  TILL_BUSY,
  TILL_BUSY_MESSAGE,
  TILL_BUSY_MESSAGE_GENERIC,
} from '@shared/staffError';
import { INVALID_TIP, normalizeTip } from '@shared/tips';
import { withCashTender } from '@shared/cashTender';
import {
  CASH_COUNT_REQUIRED,
  cashCountAtClockOut,
  parseCountedCash,
} from '@shared/cashCount';
import { stampPaymentForSession } from './services/paymentStamp';
import { checkBillSlip, UNKNOWN_SLIP_KIND } from './services/billSlip';
import { appLogTail } from './services/appLog';

/** How much of the till's log an admin downloads at once. */
const TILL_LOG_DOWNLOAD_BYTES = 3 * 1024 * 1024;
import {
  billEventLines,
  billEventLinesAmount,
  listBillEvents,
  recordBillEvent,
} from './services/billEvents';
import { getTableTooltip, listPaidTablesForDay } from './services/tableTooltip';
import {
  bumpKdsItem,
  bumpKdsTicket,
  type KdsBumpOutcome,
} from './services/kdsBump';
import { createKdsTicketFromLog } from './services/kdsCreateTicket';
import { recordWrongPinAttempt } from './services/wrongPinAlert';
import { applyKdsVoidItem, applyKdsVoidTicket } from './services/kdsVoid';
import { ensureKdsLocalSchema } from './services/kdsSchema';
import { isClockOnlyRole } from '@shared/utils/roles';
import { isClockCaptureEnabled } from '@shared/clockCapture';
import { shiftReopenBlockedUntil } from '@shared/shiftReopen';
import { settingsChangeFromHost } from '@shared/settingsChange';
import {
  auditFiscalToggle,
  fiscalEnabledOf,
} from './services/fiscalToggleAudit';
import { waiterFiscalHold, manageWaiterFiscal } from './services/waiterFiscal';
import {
  TILL_ONLY,
  TILL_ONLY_MESSAGE,
  authorizeLanRoute,
  lanRouteNeedsTill,
} from './services/lanPolicy';
import {
  authorizeCreateUser,
  isFirstAdminLanBootstrap,
} from './services/createUserAuth';
import { syncTableAreasToDb } from './services/tableAreasSync';
import { presentSettingsForClient } from './services/settingsPresent';
import {
  disableDiskProtection,
  enableDiskProtectionOnRestart,
  getVaultPrefs,
  repairLedger,
  setVaultUnlockMode,
} from './services/vault/lifecycle';
import { relaunchTillSoon } from './services/vault/relaunch';
import {
  createMenuItemFromInput,
  listMenuCategoriesForClient,
  updateMenuItemFromInput,
} from './services/menuAdmin';
import {
  listHostSystemPrinters,
  listLanIpv4Addresses,
} from './services/lanHost';
import {
  createDbBackupNow,
  listDbBackups,
  restoreDbBackup,
} from './services/dbBackups';
import {
  listFiscalReviewsForAdmin,
  resolveFiscalReviewForAdmin,
} from './services/fiscalReviews';
import { lanLoginRequiresPairingCode } from './services/lanLoginPairing';
import {
  ACCOUNT_LOCK_MS,
  IP_LOCK_MS,
  beginLanLoginAttempt,
  rememberLanLoginSuccess,
  lanLoginDeviceLockedFor,
  lanLoginIpLockedFor,
  type LanLoginFailure,
} from './services/lanLoginThrottle';
import {
  listAdminTicketCounts,
  listAdminTicketsByUser,
} from './services/adminTickets';
import {
  eraseAllTicketsAfterBackup,
  eraseTicketsConfirmMatches,
} from './services/eraseTickets';
import { isThisMachineAddress } from '@shared/localPosHost';
import os from 'node:os';
import {
  checkHostAndClients,
  downloadHostAndClients,
  getHostUpdateStatus,
  installHostAndClients,
} from './services/appUpdates';
import {
  logSecurityEvent,
  sanitizeString,
  validatePin,
  validatePinUpdate,
} from './services/security';
import { normalizePin } from '@shared/staffPin';
import { allowLanCorsOrigin, isTrustedLanClient } from './services/lanCors';
import {
  activeLanTls,
  ensureTlsMaterial,
  setActiveLanTls,
} from './services/lanTls';
import {
  lanHostHeaderAllowed,
  parseAllowedHostsEnv,
} from './services/lanHostHeader';
import { planTicketVoid } from '@shared/voidPaid';
import { applySaleCorrection } from './services/saleCorrection';
import { setTableOpenGuarded } from './services/tableClose';
import {
  parsePaymentApprovalPurpose,
  paymentApprovalFingerprint,
  purposeAllowsPayment,
  type PaymentApprovalPurpose,
} from '@shared/approvalPurpose';
import {
  resolveDeviceReprint,
  stripClientFiscalMeta,
} from './services/receiptReprint';
import {
  gzipBodyIfAccepted,
  gzipHtmlIfAccepted,
  resolveStaticFilePath,
  staticAssetCacheControl,
} from './services/staticPath';
import { ifNoneMatchHits, weakEtag } from './services/lanConditional';
import { enforceAuthoritativePaymentTotals } from './services/paymentTotals';
import { clockOutForceAllowed, withShiftLock } from './services/shiftClock';
import { validCoversCount } from '@shared/coversCount';
import {
  LAST_ADMIN_ERROR,
  wouldRemoveLastActiveAdmin,
} from './services/lastAdmin';
import {
  ensureSettledSaleFromPrintJob,
  markReceiptPrintFailed,
  persistReceiptAudit,
} from './services/salesLedger';
import {
  buildSalesTrendBuckets,
  fetchPaidSales,
  fetchServedSales,
  fillTrendPoints,
  getAdminReview,
  sumPaidRevenue,
  topSellingFromSales,
} from './services/paidAnalytics';
import { app } from 'electron';
import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';
import {
  KDS_LIST_MAX,
  formatKdsTicketListRows,
  getKdsTicketDetail,
  listWaiterFloorOrders,
} from './services/kdsList';
import {
  enabledStationsFromSettings,
  kdsMasterEnabledFromSettings,
} from './services/kdsStationRouting';
import {
  kdsStationListWhere,
  purgeKdsDoneTicketsForStation,
} from './services/kdsRetention';
import {
  findLatestTicketLogForCurrentSession,
  getCurrentSessionOwnerId,
  type CurrentSitting,
} from './services/tableSession';
import { voidBlockedByOtherOwner } from './services/voidOwnership';
import {
  createTicketRequest,
  decideTicketRequest,
  listRequesterTicketRequests,
  markTicketRequestsApplied,
} from './services/ticketRequests';
import { stockLinesFromPayload } from './services/ticketLogWrite';
import { compactTicketLogSession } from './services/ticketLogCompact';
import { compactCoversForTable } from './services/coversCompact';
import {
  finalizeShiftAfterClockOut,
  printMyDaySummary,
} from './services/shiftSummary';
import {
  listMyActiveTickets,
  listMyPaidTickets,
  listMyVoidedTickets,
} from './services/staffReports';
import { recallKdsTicket } from './services/kdsRecall';
import {
  KDS_MANAGER_REQUIRED,
  kdsClearAllowedWithoutPin,
  listKdsActions,
  recordKdsAction,
} from './services/kdsPermissions';
import { isTwoStageKitchen } from '@shared/kdsCooker';

/**
 * KITCHEN always runs the two-stage cook → pass (cooker) flow — it's the
 * product default and no longer configurable from the UI.
 */
async function getCookerEnabledFromSettings(): Promise<boolean> {
  return true;
}

/** Shown to a browser that opens the till's address. No script, no links. */
const BROWSER_ACCESS_REMOVED_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>OneTap POS</title>
    <style>
      body { font-family: system-ui, sans-serif; background: #0b1220; color: #e5e7eb; margin: 0; padding: 24px; }
      .card { max-width: 560px; margin: 10vh auto 0; background: #111827; border: 1px solid #374151; border-radius: 12px; padding: 20px; }
      h1 { font-size: 20px; margin: 0 0 12px; }
      p { line-height: 1.5; margin: 0 0 10px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>OneTap POS</h1>
      <p>This till is used through the OneTap apps, not a web browser. Install the OneTap app on this device and connect it to the till from there.</p>
      <p>Kjo arkë përdoret me aplikacionet OneTap, jo me shfletues. Instalo aplikacionin OneTap në këtë pajisje dhe lidhe me arkën prej aty.</p>
    </div>
  </body>
</html>`;

type CorsPolicy = {
  allowOrigin: (
    origin: string | undefined,
    hostHeader: string | undefined,
  ) => string | null;
};

type AuthContext = { userId: number; role?: string } | null;

function send(
  res: http.ServerResponse,
  code: number,
  data: any,
  corsOrigin?: string | null,
) {
  // Set security headers first
  setSecurityHeaders(res, corsOrigin || null);

  const body = typeof data === 'string' ? data : JSON.stringify(data);
  const contentType =
    typeof data === 'string'
      ? 'text/plain; charset=utf-8'
      : 'application/json; charset=utf-8';

  // Override Content-Type (security headers function doesn't set it for flexibility)
  res.setHeader('Content-Type', contentType);

  res.writeHead(code);
  res.end(body);
}

/** Who a kitchen request came from, for the kitchen action log. */
function kdsActor(auth: AuthContext): {
  actorUserId: number | null;
  via: 'display' | 'staff';
} {
  const role = String((auth as any)?.role || '').toUpperCase();
  const userId = Number((auth as any)?.userId || 0) || null;
  return role === 'KDS' || !userId
    ? { actorUserId: null, via: 'display' }
    : { actorUserId: userId, via: 'staff' };
}

/**
 * A kitchen bump's answer. `locked`: the pass tried to finish a line the
 * cook has not (423, as before). An already-done card is `ok`.
 */
function sendKdsBumpOutcome(
  res: http.ServerResponse,
  outcome: KdsBumpOutcome,
  corsOrigin?: string | null,
) {
  if (outcome === 'ok') return send(res, 200, { ok: true }, corsOrigin);
  if (outcome === 'locked')
    return send(res, 423, { ok: false, error: 'locked' }, corsOrigin);
  if (outcome === 'not-found')
    return send(res, 404, { ok: false, error: 'not found' }, corsOrigin);
  return send(res, 400, { ok: false, error: 'invalid' }, corsOrigin);
}

/**
 * Waiter-hot JSON: gzip when asked, and optional ETag so a phone can
 * skip JSON.parse when occupancy / menu / kitchen board did not change.
 */
function sendJson(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  code: number,
  data: any,
  corsOrigin?: string | null,
  opts?: { etag?: boolean },
) {
  setSecurityHeaders(res, corsOrigin || null);
  const body = typeof data === 'string' ? data : JSON.stringify(data);
  const contentType =
    typeof data === 'string'
      ? 'text/plain; charset=utf-8'
      : 'application/json; charset=utf-8';

  if (opts?.etag) {
    const tag = weakEtag(body);
    res.setHeader('ETag', tag);
    if (!res.getHeader('Cache-Control')) {
      res.setHeader('Cache-Control', 'private, no-cache');
    }
    if (code === 200 && ifNoneMatchHits(req.headers['if-none-match'], tag)) {
      res.writeHead(304);
      res.end();
      return;
    }
  }

  const packed = gzipBodyIfAccepted(
    Buffer.from(body),
    contentType,
    String(req.headers['accept-encoding'] || ''),
  );
  res.setHeader('Content-Type', contentType);
  if (packed.contentEncoding) {
    res.setHeader('Content-Encoding', packed.contentEncoding);
    res.setHeader('Vary', 'Accept-Encoding');
  }
  res.writeHead(code);
  res.end(packed.body);
}

function sendPlanError(
  res: http.ServerResponse,
  err: unknown,
  corsOrigin?: string | null,
) {
  const e = err as { statusCode?: number; message?: string };
  send(
    res,
    Number(e?.statusCode) || 403,
    { error: String(e?.message || err) },
    corsOrigin,
  );
}

function allowStoreCounterArea(
  area: unknown,
  res: http.ServerResponse,
  corsOrigin?: string | null,
): boolean {
  try {
    assertStoreCounterAllowed(area == null ? '' : String(area));
    return true;
  } catch (err) {
    sendPlanError(res, err, corsOrigin);
    return false;
  }
}

// Hard cap on inbound JSON bodies to prevent OOM / DoS. 1 MB is plenty for
// every documented LAN-API payload; backups & menu uploads use dedicated streaming routes.
const MAX_JSON_BYTES = 1024 * 1024;

/** How long a phone's kitchen-slip print waits for the printers' answer. */
const LAN_STATION_PRINT_ANSWER_MS = 2_500;

/** Past this, an oversized upload is cut off instead of drained. */
const MAX_DRAIN_BYTES = 64 * 1024 * 1024;

async function parseJson(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    let aborted = false;
    req.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (aborted) {
        // Keep reading (and discarding) so the client gets the 413 below.
        // Cutting the connection looked like a Wi-Fi drop to a phone,
        // which then retried the same oversized order forever.
        if (size > MAX_DRAIN_BYTES) {
          try {
            req.destroy();
          } catch {
            // ignore
          }
        }
        return;
      }
      if (size > MAX_JSON_BYTES) {
        aborted = true;
        chunks.length = 0;
        reject(
          Object.assign(new Error('payload too large'), { statusCode: 413 }),
        );
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (aborted) return;
      try {
        const body = Buffer.concat(chunks).toString('utf8');
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(Object.assign(new Error('invalid JSON'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function lanStaffDto(u: {
  id: number;
  displayName: string;
  role: string;
  active: boolean;
  createdAt: Date | string;
  salaryAmount?: unknown;
  salaryPeriod?: unknown;
}) {
  const salary = salaryFromUser(u);
  return {
    id: u.id,
    displayName: u.displayName,
    role: u.role,
    active: u.active,
    createdAt:
      u.createdAt instanceof Date
        ? u.createdAt.toISOString()
        : String(u.createdAt),
    salaryAmount: salary.salaryAmount,
    salaryPeriod: salary.salaryPeriod,
  };
}

function base64url(input: Buffer | string) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buf
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function hmacSha256(secret: string, input: string) {
  return crypto.createHmac('sha256', secret).update(input).digest();
}

let sessionApiSecret: string | null = null;

async function getOrCreateApiSecret(): Promise<string> {
  try {
    const current = await coreServices.readSettings();
    const existing = (current as any)?.security?.apiSecret;
    if (typeof existing === 'string' && existing.length >= 32) return existing;
    const created = base64url(crypto.randomBytes(32));
    await coreServices.updateSettings({
      security: { ...(current as any)?.security, apiSecret: created },
    });
    sessionApiSecret = created;
    return created;
  } catch (e) {
    console.warn('[lan] api secret from DB failed:', e);
    if (!sessionApiSecret) sessionApiSecret = base64url(crypto.randomBytes(32));
    return sessionApiSecret;
  }
}

async function getOrCreatePairingCode(): Promise<string> {
  const current = await coreServices.readSettings();
  const existing = (current as any)?.security?.pairingCode;
  if (typeof existing === 'string' && existing.trim().length >= 4)
    return existing.trim();
  // 6 digits
  const created = String(crypto.randomInt(100000, 1000000));
  await coreServices.updateSettings({
    security: { ...(current as any)?.security, pairingCode: created },
  });
  return created;
}

function pairingCodesMatch(provided: unknown, expected: string): boolean {
  const a = Buffer.from(String(provided || '').trim(), 'utf8');
  const b = Buffer.from(String(expected || '').trim(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function sendLoginLocked(
  res: http.ServerResponse,
  lockedForMs: number,
  corsOrigin?: string | null,
) {
  res.setHeader(
    'Retry-After',
    String(Math.max(1, Math.ceil(lockedForMs / 1000))),
  );
  return send(
    res,
    429,
    {
      error: 'Too many failed login attempts. Try again later.',
      code: 'LOGIN_LOCKED',
      retryAfterMs: lockedForMs,
    },
    corsOrigin,
  );
}

/**
 * A wrong PIN: 401 with how many tries this device has left and, once it
 * is locked, for how long. It used to be a 200 with a null body (attempts
 * only for clients that asked), which scripts and older screens read as
 * "no user" rather than a refusal.
 */
function sendWrongPin(
  res: http.ServerResponse,
  info: { attemptsLeft?: number; lockedForMs?: number },
  corsOrigin?: string | null,
) {
  const lockedForMs = Math.max(0, Number(info.lockedForMs) || 0);
  if (lockedForMs > 0) {
    res.setHeader('Retry-After', String(Math.ceil(lockedForMs / 1000)));
  }
  return send(
    res,
    401,
    {
      ok: false,
      error: 'Wrong PIN',
      code: 'WRONG_PIN',
      attemptsLeft: info.attemptsLeft ?? null,
      locked: lockedForMs > 0,
      retryAfterMs: lockedForMs > 0 ? lockedForMs : null,
    },
    corsOrigin,
  );
}

/**
 * Report a failed LAN login or pairing attempt (already counted by its
 * reservation), slow the answer down, and tell admins when a device or an
 * account gets locked out.
 */
async function failLanLogin(
  remoteIp: string,
  outcome: LanLoginFailure,
  opts: {
    reason: 'pin' | 'pairing' | 'user';
    userId?: number | null;
    targetName?: string;
  },
): Promise<void> {
  logSecurityEvent('lan_login_failed', {
    remoteIp,
    reason: opts.reason,
    userId: opts.userId ?? null,
    ipLocked: outcome.ipLocked,
    accountLocked: outcome.accountLocked,
    deviceLocked: outcome.deviceLocked,
  });
  const who = opts.targetName || (opts.userId ? `#${opts.userId}` : '');
  const what = outcome.accountLocked
    ? `LAN sign-in for "${who}" is locked on every device for ${Math.round(ACCOUNT_LOCK_MS / 60_000)} minutes`
    : outcome.deviceLocked
      ? `LAN sign-in from ${remoteIp || 'an unknown device'} is locked for ${Math.round(IP_LOCK_MS / 60_000)} minutes`
      : outcome.ipLocked
        ? who
          ? `LAN sign-in for "${who}" from ${remoteIp || 'an unknown device'} is locked for ${Math.round(IP_LOCK_MS / 60_000)} minutes`
          : `LAN sign-in from ${remoteIp || 'an unknown device'} is locked for ${Math.round(IP_LOCK_MS / 60_000)} minutes`
        : '';
  if (what) {
    await notifyAdminsAndActor({
      message: `Unusual activity: repeated failed sign-ins over Wi-Fi. ${what}. Sign-in at the till itself still works.`,
      type: 'SECURITY',
    }).catch(() => undefined);
  }
  await new Promise((resolve) => setTimeout(resolve, outcome.delayMs));
}

function hostInterfaceAddresses(): string[] {
  const out: string[] = [];
  try {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const ni of list || []) {
        if (ni?.address) out.push(ni.address);
      }
    }
  } catch {
    // ignore
  }
  return out;
}

function isLoopback(remoteAddress: string | undefined) {
  // Same-machine Admin often hits http://192.168.x.x:3333, which is not
  // 127.0.0.1 — still this till, so pairing must not apply.
  return isThisMachineAddress(remoteAddress, hostInterfaceAddresses());
}

/**
 * True when the request is coming from the native iOS/Android shell (the
 * Capacitor build sets `X-POS-Client: native` on every fetch, and adds
 * `?client=native` to the SSE URL because EventSource can't carry headers).
 * Browsers do not set this marker, so the LAN "Allow Web access" toggle
 * continues to gate them as before.
 *
 * The marker is a *hint*, not authentication — pairing-code and PIN login
 * are still required for the native app to actually do anything.
 */
function pickBearerToken(
  req: http.IncomingMessage,
  parsedUrl: url.UrlWithParsedQuery,
): string | null {
  const auth = String(req.headers.authorization || '');
  if (auth.toLowerCase().startsWith('bearer '))
    return auth.slice(7).trim() || null;
  // EventSource can't send headers, so the live-update stream takes its
  // token from the address. Nothing else may: an address ends up in logs,
  // history and proxies, and every other client sends the header.
  if (!tokenAllowedInQuery(parsedUrl.pathname)) return null;
  const q = (parsedUrl.query as any) || {};
  const t = typeof q.token === 'string' ? q.token : null;
  return t || null;
}

function createCorsPolicy(): CorsPolicy {
  const extra = (process.env.POS_CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    allowOrigin(origin: string | undefined, hostHeader: string | undefined) {
      return allowLanCorsOrigin(origin, hostHeader, extra);
    },
  };
}

// Issued in `lanSessionToken.ts`, with the check that tells them apart.
const issueToken = async (
  secret: string,
  ctx: { userId: number; role?: string },
  ttlSeconds?: number,
) => issueLanSessionToken(secret, ctx, ttlSeconds);
const issueApprovalToken = async (
  secret: string,
  ctx: { userId: number; role?: string; approves?: unknown },
  ttlSeconds?: number,
) => issueManagerApprovalToken(secret, ctx, ttlSeconds);

type ApprovalContext = {
  userId: number;
  role?: string;
  /** What the manager approved, when the screen said. */
  approves: PaymentApprovalPurpose | null;
  /** Signature part: unique per token, the key its one use is claimed on. */
  tokenId: string;
  expiresAtMs: number;
} | null;

async function verifyApprovalToken(
  secret: string,
  token: string,
): Promise<ApprovalContext> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const expected = base64url(hmacSha256(secret, `${h}.${p}`));
  if (s.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(s)))
    return null;
  let payload: any;
  try {
    const b64 = p.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    payload = JSON.parse(Buffer.from(b64 + pad, 'base64').toString('utf8'));
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (String(payload?.purpose || '') !== 'manager_approval') return null;
  if (!payload?.sub || typeof payload.sub !== 'number') return null;
  if (typeof payload.exp === 'number' && payload.exp < now) return null;
  // Only admins can approve.
  if (String(payload.role || '').toUpperCase() !== 'ADMIN') return null;
  return {
    userId: payload.sub,
    role: payload.role,
    approves: parsePaymentApprovalPurpose(payload.approves),
    tokenId: s,
    expiresAtMs:
      typeof payload.exp === 'number'
        ? payload.exp * 1000
        : Date.now() + 5 * 60_000,
  };
}

/**
 * A verified approval by admin `adminId`, claimed for `scope` so the same
 * token cannot approve a second action (see `approvalUse.ts`).
 */
async function claimLanApproval(
  secret: string,
  token: unknown,
  adminId: unknown,
  scope: string,
  idempotencyKey?: string | null,
  opts: { anyKeyInScope?: boolean } = {},
): Promise<boolean> {
  const tok = String(token || '').trim();
  const aid = Number(adminId) || 0;
  if (!tok || !aid) return false;
  const approved = await verifyApprovalToken(secret, tok);
  if (!approved || approved.userId !== aid) return false;
  return claimApprovalUse({
    tokenId: approved.tokenId,
    scope,
    idempotencyKey,
    expiresAt: approved.expiresAtMs,
    anyKeyInScope: opts.anyKeyInScope,
  });
}

/**
 * " (approved by: Ana)" for a void's audit line, from the verified
 * approval and this database, never from the name or id the phone sent
 * (an absent name used to print as "admin#1"). Empty when the actor is an
 * admin or no valid approval came with the request.
 */
async function verifiedApproverSuffix(
  secret: string,
  auth: AuthContext,
  token: unknown,
): Promise<string> {
  if (auth?.role === 'ADMIN') return '';
  const tok = String(token || '').trim();
  if (!tok) return '';
  const approved = await verifyApprovalToken(secret, tok);
  if (!approved) return '';
  const admin = await prisma.user
    .findUnique({ where: { id: approved.userId } })
    .catch(() => null);
  const name = String((admin as any)?.displayName || '').trim();
  return ` (approved by: ${name || `admin #${approved.userId}`})`;
}

/** The admin a void was approved by: the signed-in admin, or the PIN's. */
async function verifiedApproverId(
  secret: string,
  auth: AuthContext,
  token: unknown,
): Promise<number | null> {
  if (auth?.role === 'ADMIN') return Number(auth.userId) || null;
  const tok = String(token || '').trim();
  if (!tok) return null;
  const approved = await verifyApprovalToken(secret, tok);
  return approved ? Number(approved.userId) || null : null;
}

async function releaseLanApproval(
  secret: string,
  token: unknown,
  scope: string,
): Promise<void> {
  const approved = await verifyApprovalToken(secret, String(token || ''));
  if (approved) releaseApprovalUse(approved.tokenId, scope);
}

async function verifyToken(
  secret: string,
  token: string,
): Promise<AuthContext> {
  // Signature, expiry, and that it is a session token at all: an approval
  // or device token is refused (`lanSessionToken.ts`).
  const claims = decodeLanSessionToken(secret, token);
  if (!claims) return null;
  // The signature proves the till issued this token, not that the user is
  // still allowed in. Role and active state come from the database now.
  return resolveLanTokenSubject(claims);
}

/**
 * Credential a kitchen display gets for entering the pairing code once.
 *
 * Kitchen displays have no PIN screen, so `/kds/*` used to be open to
 * anything on the Wi-Fi: anyone could bump tickets off the board or change
 * KDS settings. The token carries a fingerprint of the pairing code it was
 * issued for, so changing the code in Admin un-pairs every display.
 */
function issueKdsDeviceToken(secret: string, pairingCode: string): string {
  return issueDeviceToken(secret, pairingCode, 'kds_device');
}

async function verifyKdsDeviceToken(
  secret: string,
  token: string,
): Promise<boolean> {
  const code = await getOrCreatePairingCode().catch(() => '');
  return verifyDeviceToken(secret, token, code, ['kds_device']);
}

/**
 * A paired phone, tablet or kitchen display (`lanPreAuth.ts`): its device
 * token comes in `X-POS-Device`, or `?device=` on an EventSource.
 */
async function isPairedDevice(
  secret: string,
  req: http.IncomingMessage,
  parsed: url.UrlWithParsedQuery,
): Promise<boolean> {
  const header = req.headers[DEVICE_TOKEN_HEADER];
  const query = parsed.query?.device;
  const token = String(
    (Array.isArray(header) ? header[0] : header) ||
      (Array.isArray(query) ? query[0] : query) ||
      '',
  ).trim();
  if (!token) return false;
  const code = await getOrCreatePairingCode().catch(() => '');
  return verifyDeviceToken(secret, token, code, ['lan_device', 'kds_device']);
}

/**
 * A waiter may void only the table they opened. An admin, or a verified
 * manager approval, may void anyone's table. Same rule as the till.
 */
async function phoneVoidBlockedByOwnership(opts: {
  secret: string;
  auth: AuthContext;
  userId: number;
  area: string;
  tableLabel: string;
  approvedByAdminId: unknown;
  approvedByAdminToken: unknown;
}): Promise<boolean> {
  const actorIsAdmin = opts.auth?.role === 'ADMIN';
  let approvalLifts = false;
  const aid =
    opts.approvedByAdminId != null ? Number(opts.approvedByAdminId) : 0;
  const tok = String(opts.approvedByAdminToken || '').trim();
  if (!actorIsAdmin && aid && tok) {
    const approved = await verifyApprovalToken(opts.secret, tok);
    approvalLifts = Boolean(
      approved &&
        approved.userId === aid &&
        String(approved.role || '').toUpperCase() === 'ADMIN',
    );
  }
  const ownerId =
    actorIsAdmin || approvalLifts
      ? null
      : await getCurrentSessionOwnerId(opts.area, opts.tableLabel);
  return voidBlockedByOtherOwner({
    actorIsAdmin,
    actorUserId: opts.userId,
    ownerId,
    approvalLifts,
  });
}

/**
 * Set security headers on HTTP responses
 */
function setSecurityHeaders(
  res: http.ServerResponse,
  corsOrigin: string | null,
): void {
  // Content Security Policy (CSP) - strict for API responses
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none';",
  );

  // Prevent MIME type sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // XSS Protection (legacy, but still useful)
  res.setHeader('X-XSS-Protection', '1; mode=block');

  // Prevent clickjacking
  res.setHeader('X-Frame-Options', 'DENY');

  // Referrer policy
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // CORS headers (if origin is allowed)
  if (corsOrigin) {
    res.setHeader('Access-Control-Allow-Origin', corsOrigin);
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, DELETE, OPTIONS',
    );
    res.setHeader(
      'Access-Control-Allow-Headers',
      // `X-POS-Client` is set by the Capacitor iOS/Android shell so the
      // backend can recognise the native app and bypass the browser-only
      // "Allow Web access" gate. The WebView's CORS preflight will refuse
      // to send the actual request unless this header is listed here.
      // `X-POS-App-Version` lets the till tell an outdated app to update.
      // `X-POS-Device` is the pairing token for the pre-login reads.
      'Content-Type, Authorization, Idempotency-Key, X-POS-Client, X-POS-App-Version, X-POS-Device, If-None-Match',
    );
    res.setHeader('Access-Control-Expose-Headers', 'ETag, Content-Encoding');
    res.setHeader('Access-Control-Max-Age', '86400'); // 24 hours
    // Admin/KDS Vite (localhost) fetching a private LAN IP is a Chromium
    // Private Network Access request. Without this the preflight fails as
    // "Failed to fetch" even though Scan (main process) already found the till.
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }

  // HSTS (HTTP Strict Transport Security) - only for HTTPS
  if (process.env.HTTPS_ENABLED === 'true') {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
  }
}

/**
 * Where an operator installs the LAN HTTPS certificate.
 *
 * Deliberately outside the repo and outside the app bundle. A previous
 * build read `key.pem` from the working directory, and the key that
 * satisfied it had been committed to source control — so anyone with
 * repo access held the private key for every deployment.
 */
export function tlsCertDir(): string {
  try {
    return join(app.getPath('userData'), 'certs');
  } catch {
    // `app` is unavailable outside Electron (unit tests, tooling).
    return join(process.cwd(), 'certs');
  }
}

export async function startApiServer(httpPort = 3333, httpsPort = 3443) {
  // Phones refresh their notification badge on this event instead of
  // polling every 20 s (any writer of a Notification row triggers it).
  onModelWrite((model) => {
    if (model === 'Notification') broadcastNotificationsChanged();
  });
  const CURRENT_FILE = fileURLToPath(import.meta.url);
  const CURRENT_DIR = dirname(CURRENT_FILE);
  // When bundled, api runs from dist/main/chunks/* — renderer is at dist/renderer
  const RUNTIME_DIR =
    basename(CURRENT_DIR) === 'chunks' ? join(CURRENT_DIR, '..') : CURRENT_DIR;
  const RENDERER_DIR = join(RUNTIME_DIR, '../renderer');
  const RENDERER_ORIGIN =
    process.env.RENDERER_ORIGIN || process.env.ELECTRON_RENDERER_URL || '';
  // Native tablets must reach this process on the LAN even when "Allow Web
  // access" is off — that toggle only gates browsers.
  const bindHost = process.env.POS_BIND_HOST || '0.0.0.0';
  const secret = await getOrCreateApiSecret();
  const cors = createCorsPolicy();
  const allowedHosts = {
    ownHostnames: [os.hostname()],
    extra: parseAllowedHostsEnv(process.env.POS_ALLOWED_HOSTS),
  };

  function getContentType(pathname: string) {
    if (pathname.endsWith('.html')) return 'text/html; charset=utf-8';
    if (pathname.endsWith('.css')) return 'text/css; charset=utf-8';
    if (pathname.endsWith('.js'))
      return 'application/javascript; charset=utf-8';
    if (pathname.endsWith('.json')) return 'application/json; charset=utf-8';
    if (pathname.endsWith('.svg')) return 'image/svg+xml';
    if (pathname.endsWith('.png')) return 'image/png';
    if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg'))
      return 'image/jpeg';
    if (pathname.endsWith('.woff2')) return 'font/woff2';
    if (pathname.endsWith('.map')) return 'application/octet-stream';
    return 'text/plain; charset=utf-8';
  }

  const handler = async (
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) => {
    // Outside the try: error replies need it too, or a browser client
    // cannot read them and sees a network failure (audit 2026-11, M4).
    let corsOrigin: ReturnType<typeof cors.allowOrigin> = null;
    try {
      const parsed = url.parse(req.url || '', true);
      const pathname = parsed.pathname || '';
      const origin =
        typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
      corsOrigin = cors.allowOrigin(
        origin,
        typeof req.headers.host === 'string' ? req.headers.host : undefined,
      );

      // Before anything else, the preflight included: a page that reached
      // this port under its own domain name gets no answer it can use.
      if (!lanHostHeaderAllowed(req.headers.host, allowedHosts)) {
        logSecurityEvent('lan_host_refused', {
          host: String(req.headers.host || '').slice(0, 120),
          remoteIp: String((req.socket as any)?.remoteAddress || ''),
          pathname,
        });
        return send(res, 421, { error: 'unknown host' }, null);
      }

      if (req.method === 'OPTIONS') {
        // Only respond with CORS headers when origin is allowed.
        send(
          res,
          corsOrigin ? 200 : 403,
          corsOrigin ? 'ok' : 'forbidden',
          corsOrigin,
        );
        return;
      }

      // The till's own machine is trusted more than the network (kitchen
      // routes without a token, unthrottled PIN sign-in). A web page open in
      // a browser there can POST "simple" text/plain bodies to 127.0.0.1
      // without a CORS preflight, and every body here is parsed as JSON
      // whatever its type. Writes from this machine must declare JSON (all
      // OneTap apps do), which makes a browser ask first, and CORS refuses
      // foreign pages.
      if (
        isWriteMethod(req.method) &&
        !isJsonContentType(req.headers['content-type']) &&
        isLoopback(String((req.socket as any)?.remoteAddress || ''))
      ) {
        return send(
          res,
          415,
          { error: 'Content-Type must be application/json' },
          corsOrigin,
        );
      }

      // An app too old for this till is told to update, not served half a
      // feature set (`appVersion.ts`). `/health` still answers so it can
      // learn the minimum.
      {
        const reported = req.headers[APP_VERSION_HEADER.toLowerCase()];
        // For till health: which app versions are in use (`clientVersions`).
        noteClientVersion(
          Array.isArray(reported) ? reported[0] : reported,
          String(
            req.headers['x-pos-device'] ||
              (req.socket as any)?.remoteAddress ||
              '',
          ),
        );
        if (
          pathname !== '/health' &&
          appVersionTooOld(Array.isArray(reported) ? reported[0] : reported)
        ) {
          return send(
            res,
            426,
            {
              ok: false,
              code: APP_UPDATE_REQUIRED,
              error: appUpdateRequiredMessage(),
              minVersion: MIN_WAITER_APP_VERSION,
              permanent: true,
            },
            corsOrigin,
          );
        }
      }

      // Live LAN gate: if web access is disabled, reject any non-loopback
      // requests immediately. This lets the admin toggle "Allow Web access"
      // on/off without restarting the app — the desktop app (loopback) is
      // always allowed, while *browsers* (tablets/phones/laptops on the LAN)
      // are blocked until the toggle is re-enabled.
      //
      // The native iOS/Android shell identifies itself with
      //   `X-POS-Client: native`
      // (or `?client=native` for SSE, which can't set custom headers via
      // EventSource). The toggle is a browser-only gate — the native app
      // still has its own pairing-code + login flow, so we let it through
      // regardless of the web-access setting. Treat the marker as a hint:
      // pairing / auth remain authoritative for who actually gets in.
      try {
        const remoteIp = String((req.socket as any)?.remoteAddress || '');
        if (!isLoopback(remoteIp) && !isTrustedLanClient(req, parsed, origin)) {
          const liveSettings = await coreServices.readSettings();
          const lanEnabledLive =
            Boolean((liveSettings as any)?.security?.allowLan) ||
            process.env.POS_ALLOW_LAN === 'true';
          if (!lanEnabledLive) {
            return send(res, 403, { error: 'web access disabled' }, corsOrigin);
          }
        }
      } catch {
        // If the settings read fails, fall through to default behavior.
      }

      // Active receipt-printer resolution is owned by the
      // `printDispatcher` module — see `pickActiveReceiptProfile()`.
      // Endpoints below call it directly; no helper needed here.

      const isStaticGet =
        req.method === 'GET' &&
        (pathname === '/' ||
          pathname === '/renderer' ||
          pathname === '/renderer/' ||
          pathname.startsWith('/renderer/') ||
          pathname === '/index.html' ||
          pathname.startsWith('/assets/') ||
          pathname.startsWith('/favicon'));

      // The web app is no longer served to other devices: phones, tablets
      // and kitchen screens use the OneTap apps, which carry their own
      // copy and can pin the till's certificate (a browser cannot). This
      // machine still gets it, and so does a developer's unpackaged run.
      if (
        req.method === 'GET' &&
        isStaticGet &&
        !webAppServedTo({
          packaged: app.isPackaged,
          thisMachine: isLoopback(
            String((req.socket as any)?.remoteAddress || ''),
          ),
        })
      ) {
        setSecurityHeaders(res, null);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.writeHead(410);
        res.end(BROWSER_ACCESS_REMOVED_HTML);
        return;
      }

      // Static site (serve built renderer or proxy to remote origin)
      if (req.method === 'GET' && isStaticGet) {
        // Every branch below goes through `resolveStaticFilePath`, which keeps
        // the result inside the renderer directory. These GETs are
        // unauthenticated, so an unchecked join would expose the whole disk.
        let filePath: string | null = '';
        if (
          pathname === '/' ||
          pathname === '/renderer' ||
          pathname === '/renderer/'
        ) {
          filePath = resolveStaticFilePath(RENDERER_DIR, 'index.html');
        } else if (pathname.startsWith('/renderer/')) {
          filePath = resolveStaticFilePath(
            RENDERER_DIR,
            pathname.slice('/renderer/'.length),
          );
        } else if (
          pathname === '/index.html' ||
          pathname.startsWith('/assets/') ||
          pathname.startsWith('/favicon')
        ) {
          filePath = resolveStaticFilePath(RENDERER_DIR, pathname);
        }
        if (filePath === null) {
          return send(res, 404, { error: 'not found' }, corsOrigin);
        }
        if (filePath) {
          // If proxy origin configured, fetch from it and stream through
          if (RENDERER_ORIGIN) {
            try {
              const upstreamPath =
                pathname === '/' ||
                pathname === '/renderer' ||
                pathname === '/renderer/'
                  ? '/'
                  : pathname.replace('/renderer/', '/');
              const upstreamUrl = new URL(
                upstreamPath,
                RENDERER_ORIGIN,
              ).toString();
              const upstream = await fetch(upstreamUrl);
              const buf = Buffer.from(await upstream.arrayBuffer());
              const contentType =
                upstream.headers.get('content-type') ||
                getContentType(upstreamPath);
              const packed = gzipHtmlIfAccepted(
                buf,
                contentType,
                req.headers['accept-encoding'],
              );
              const headers: Record<string, string> = {
                'Content-Type': contentType,
                'Cache-Control': staticAssetCacheControl(upstreamPath),
                'Content-Length': String(packed.body.length),
              };
              if (packed.contentEncoding) {
                headers['Content-Encoding'] = packed.contentEncoding;
                headers.Vary = 'Accept-Encoding';
              }
              if (corsOrigin)
                headers['Access-Control-Allow-Origin'] = corsOrigin;
              res.writeHead(upstream.status, headers);
              res.end(packed.body);
              return;
            } catch {
              // fall back to local files
            }
          }
          try {
            if (
              !fs.existsSync(filePath) ||
              fs.statSync(filePath).isDirectory()
            ) {
              filePath = join(RENDERER_DIR, 'index.html');
            }
            const contentType = getContentType(filePath);
            const headers: Record<string, string> = {
              'Content-Type': contentType,
              'Cache-Control': staticAssetCacheControl(filePath),
            };
            if (corsOrigin) headers['Access-Control-Allow-Origin'] = corsOrigin;
            if (contentType.includes('text/html')) {
              const packed = gzipHtmlIfAccepted(
                fs.readFileSync(filePath),
                contentType,
                req.headers['accept-encoding'],
              );
              headers['Content-Length'] = String(packed.body.length);
              if (packed.contentEncoding) {
                headers['Content-Encoding'] = packed.contentEncoding;
                headers.Vary = 'Accept-Encoding';
              }
              res.writeHead(200, headers);
              res.end(packed.body);
              return;
            }
            const stream = fs.createReadStream(filePath);
            res.writeHead(200, headers);
            stream.pipe(res);
            return;
          } catch {
            // fall through
          }
        }
      }

      // Dev-mode proxy: forward Vite dev resource requests to the Vite dev server
      // (handles /@vite/client, /@react-refresh, /src/..., /node_modules/... etc.)
      const isViteDevResource =
        RENDERER_ORIGIN &&
        req.method === 'GET' &&
        !isStaticGet &&
        (pathname.startsWith('/@') ||
          pathname.startsWith('/node_modules/') ||
          pathname.startsWith('/src/') ||
          /\.(tsx?|jsx?|css|mjs|json|vue|svelte|wasm)(\?.*)?$/.test(pathname));
      if (isViteDevResource) {
        try {
          const upstreamUrl = new URL(
            pathname + (parsed.search || ''),
            RENDERER_ORIGIN,
          ).toString();
          const upstream = await fetch(upstreamUrl);
          const buf = new Uint8Array(await upstream.arrayBuffer());
          const ct =
            upstream.headers.get('content-type') || getContentType(pathname);
          const headers: Record<string, string> = { 'Content-Type': ct };
          if (corsOrigin) headers['Access-Control-Allow-Origin'] = corsOrigin;
          res.writeHead(upstream.status, headers);
          res.end(Buffer.from(buf));
          return;
        } catch {
          return send(
            res,
            502,
            {
              error: 'vite_dev_unreachable',
              message:
                'Renderer dev server proxy failed — is Vite running? For tablets / LAN browsers use a production POS build so /renderer serves dist/renderer without Vite.',
            },
            corsOrigin,
          );
        }
      }

      // SSE events
      if (req.method === 'GET' && pathname === '/events') {
        const token = pickBearerToken(req, parsed);
        const auth = token ? await verifyToken(secret, token) : null;
        if (!auth) return send(res, 401, { error: 'unauthorized' }, corsOrigin);
        // Set security headers for SSE (except CSP which interferes with SSE)
        setSecurityHeaders(res, corsOrigin || null);
        // Override CSP for SSE (it needs to connect)
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; connect-src 'self'",
        );
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.writeHead(200);
        res.write('retry: 2000\n\n');
        const lastEventHeader = req.headers['last-event-id'];
        const lastEventQuery = parsed.query.lastEventId;
        const lastEventRaw = Array.isArray(lastEventHeader)
          ? lastEventHeader[0]
          : lastEventHeader ||
            (Array.isArray(lastEventQuery)
              ? lastEventQuery[0]
              : lastEventQuery) ||
            '';
        const lastEventId = Number(lastEventRaw);
        const catchup = sseCatchupIfMissed(lastEventId);
        if (catchup) res.write(catchup);
        // `userId` lets a revocation close this stream (see `lanAuth`).
        const streamIp = String((req.socket as any)?.remoteAddress || '');
        const client = {
          res,
          userId: auth.userId,
          remoteIp: streamIp,
        } as any;
        (globalThis as any).__SSE_CLIENTS__ =
          (globalThis as any).__SSE_CLIENTS__ || new Set();
        const clients: Set<any> = (globalThis as any).__SSE_CLIENTS__;
        // A stream per reconnect with no limit let one device (or a leaked
        // token) pile up open sockets on the till. Close the oldest streams
        // of this user on this address instead.
        for (const stale of eventStreamsToClose(
          clients,
          auth.userId,
          streamIp,
        )) {
          clients.delete(stale);
          try {
            stale.res.end();
          } catch {
            // already closed
          }
        }
        clients.add(client);
        ensureSseKeepAlive();
        req.on('close', () => clients.delete(client));
        return;
      }

      // PIN screen on iOS/Android has no JWT yet. Same staff names as
      // GET /auth/users, live, without exposing tables/tickets.
      // The staff list and its live updates: a paired device, a signed-in
      // session, or the till itself (`lanPreAuth.ts`). They were open to
      // anyone on the Wi-Fi.
      if (req.method === 'GET' && PAIRED_DEVICE_PATHS.has(pathname)) {
        const remoteIp = String((req.socket as any)?.remoteAddress || '');
        if (
          !isLoopback(remoteIp) &&
          !(await isPairedDevice(secret, req, parsed))
        ) {
          const token = pickBearerToken(req, parsed);
          const session = token ? await verifyToken(secret, token) : null;
          if (!session) {
            return send(
              res,
              401,
              {
                ok: false,
                code: PAIRING_REQUIRED,
                error: PAIRING_REQUIRED_MESSAGE,
              },
              corsOrigin,
            );
          }
        }
      }

      if (req.method === 'GET' && pathname === '/events/login') {
        setSecurityHeaders(res, corsOrigin || null);
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'self'; connect-src 'self'",
        );
        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');
        res.writeHead(200);
        res.write('retry: 2000\n\n');
        const client = { res } as any;
        (globalThis as any).__SSE_LOGIN_CLIENTS__ =
          (globalThis as any).__SSE_LOGIN_CLIENTS__ || new Set();
        const loginClients: Set<any> = (globalThis as any)
          .__SSE_LOGIN_CLIENTS__;
        loginClients.add(client);
        ensureSseKeepAlive();
        req.on('close', () => loginClients.delete(client));
        return;
      }

      if (req.method === 'GET' && pathname === '/health') {
        res.setHeader('Cache-Control', 'no-store');
        return send(
          res,
          200,
          {
            ok: true,
            t: Date.now(),
            appVersion: app.getVersion(),
            minAppVersion: MIN_WAITER_APP_VERSION,
            // Where HTTPS is served and the pin to remember (`lanTls.ts`).
            ...(activeLanTls()
              ? {
                  httpsPort: activeLanTls()!.port,
                  tlsPin: activeLanTls()!.pin,
                }
              : {}),
          },
          corsOrigin,
        );
      }

      // Auth
      // Verify pairing code (used by tablets before login)
      if (req.method === 'POST' && pathname === '/pairing/verify') {
        const remoteIp = String(
          (req.socket as any)?.remoteAddress || 'unknown',
        );
        const { pairingCode } = await parseJson(req);
        try {
          const s = await coreServices.readSettings();
          const requirePairing = Boolean(
            (s as any)?.security?.requirePairingCode,
          );
          const lanEnabled =
            Boolean((s as any)?.security?.allowLan) ||
            process.env.POS_ALLOW_LAN === 'true';
          // Native app bypasses the browser-only "Allow Web access" gate.
          if (!lanEnabled && !isTrustedLanClient(req, parsed, origin))
            return send(
              res,
              403,
              { ok: false, error: 'lan disabled' },
              corsOrigin,
            );
          // A paired device gets a token for the pre-sign-in reads
          // (`lanPreAuth.ts`), bound to the current pairing code.
          const paired = async () => ({
            ok: true,
            deviceToken: issueDeviceToken(
              secret,
              await getOrCreatePairingCode(),
              'lan_device',
            ),
          });
          if (!requirePairing)
            return send(res, 200, await paired(), corsOrigin);
          if (isLoopback(remoteIp))
            return send(res, 200, await paired(), corsOrigin);
          const attempt = beginLanLoginAttempt(remoteIp, 0);
          if (!attempt.ok)
            return sendLoginLocked(res, attempt.lockedForMs, corsOrigin);
          try {
            const code = await getOrCreatePairingCode();
            if (!pairingCodesMatch(pairingCode, code)) {
              // Without a budget this route is a free oracle for the code.
              await failLanLogin(remoteIp, attempt.fail(), {
                reason: 'pairing',
              });
              return send(
                res,
                403,
                { ok: false, error: 'pairing code required' },
                corsOrigin,
              );
            }
            attempt.succeed();
            return send(res, 200, await paired(), corsOrigin);
          } finally {
            attempt.release();
          }
        } catch {
          if (!isLoopback(remoteIp))
            return send(
              res,
              403,
              { ok: false, error: 'pairing code required' },
              corsOrigin,
            );
          return send(res, 200, { ok: true }, corsOrigin);
        }
      }
      if (req.method === 'POST' && pathname === '/auth/login') {
        // Failed logins over HTTP are throttled (see `lanLoginThrottle`): a
        // short delay per miss, then a lockout per IP and per account.
        // Admin logins skip the pairing code, so without this the admin PIN
        // was the only barrier and it could be walked in minutes. This
        // machine is throttled like any other: the till's own screen signs
        // in over IPC (with its own throttle), so nothing at the counter
        // depends on unlimited HTTP attempts.
        const body = await parseJson(req);
        const { pin, userId, pairingCode } = body || {};
        const remoteIp = String((req.socket as any)?.remoteAddress || '');
        const loopback = isLoopback(remoteIp);
        {
          const lockedFor = lanLoginIpLockedFor(remoteIp);
          if (lockedFor > 0) {
            // Refused unchecked, but still an attempt: keep it in the log.
            logSecurityEvent('lan_login_while_locked', {
              remoteIp,
              userId: Number(userId) || null,
            });
            return sendLoginLocked(res, lockedFor, corsOrigin);
          }
        }
        let requirePairing = false;
        // If this is a LAN client (not loopback), gate web access first.
        try {
          const s = await coreServices.readSettings();
          requirePairing = Boolean((s as any)?.security?.requirePairingCode);
          const lanEnabled =
            Boolean((s as any)?.security?.allowLan) ||
            process.env.POS_ALLOW_LAN === 'true';
          // Native app bypasses the browser-only "Allow Web access" gate,
          // but the pairing-code check below still applies to staff when
          // pairing is required.
          const gateForBrowsers =
            lanEnabled || isTrustedLanClient(req, parsed, origin);
          if (!gateForBrowsers && !isLoopback(remoteIp)) {
            return send(res, 403, { error: 'web access disabled' }, corsOrigin);
          }
        } catch {
          // fail closed for LAN clients if we can't read settings
          if (!isLoopback(remoteIp)) {
            return send(
              res,
              403,
              { error: 'pairing code required' },
              corsOrigin,
            );
          }
        }
        // Local auth. Every sign-in screen picks a person first. Without an
        // id this used to check the PIN against whichever active user came
        // first, so a guessed PIN landed on an account nobody chose.
        const loginId = Number(userId);
        if (!Number.isInteger(loginId) || loginId <= 0) {
          return send(res, 400, { error: 'userId required' }, corsOrigin);
        }
        const where: any = { id: loginId, active: true };
        const user = await prisma.user.findFirst({ where });
        if (!user) {
          const attempt = beginLanLoginAttempt(remoteIp, 0);
          if (!attempt.ok)
            return sendLoginLocked(res, attempt.lockedForMs, corsOrigin);
          const outcome = attempt.fail();
          const attemptsLeft = outcome.attemptsLeft;
          await failLanLogin(remoteIp, outcome, { reason: 'user' });
          // Same answer as a wrong PIN: an unknown account is not revealed.
          return sendWrongPin(res, { attemptsLeft }, corsOrigin);
        }
        // Pairing is checked BEFORE the PIN. Checking it after made the
        // answer differ between a wrong PIN (null) and a right PIN with no
        // code (403), so the PIN could be guessed without the code. Admin —
        // the issuer of the code — is still exempt. A pairing miss counts
        // against the device, not the account: a phone without the code
        // must not be able to lock a waiter out everywhere.
        if (
          lanLoginRequiresPairingCode({
            requirePairing,
            loopback,
            role: user.role,
          })
        ) {
          const pairingAttempt = beginLanLoginAttempt(remoteIp, 0);
          if (!pairingAttempt.ok)
            return sendLoginLocked(res, pairingAttempt.lockedForMs, corsOrigin);
          try {
            const code = await getOrCreatePairingCode();
            if (!pairingCodesMatch(pairingCode, code)) {
              await failLanLogin(remoteIp, pairingAttempt.fail(), {
                reason: 'pairing',
              });
              return send(
                res,
                403,
                { error: 'pairing code required' },
                corsOrigin,
              );
            }
          } finally {
            pairingAttempt.release();
          }
        }
        // Reserved before the (slow) PIN check, so parallel guesses cannot
        // all pass the lock check before the first miss is counted.
        const attempt = beginLanLoginAttempt(remoteIp, user.id);
        if (!attempt.ok) {
          logSecurityEvent('lan_login_while_locked', {
            remoteIp,
            userId: Number(user.id),
          });
          return sendLoginLocked(res, attempt.lockedForMs, corsOrigin);
        }
        try {
          const ok = await bcrypt.compare(normalizePin(pin), user.pinHash);
          if (!ok) {
            await recordWrongPinAttempt(user.id);
            let attemptsLeft: number | undefined;
            if (attempt?.ok) {
              const outcome = attempt.fail();
              attemptsLeft = outcome.attemptsLeft;
              await failLanLogin(remoteIp, outcome, {
                reason: 'pin',
                userId: Number(user.id),
                targetName: String(user.displayName || ''),
              });
            }
            return sendWrongPin(
              res,
              {
                attemptsLeft,
                lockedForMs: lanLoginDeviceLockedFor(remoteIp, user.id),
              },
              corsOrigin,
            );
          }
          // Not `succeed`: a right PIN must not wipe this device's earlier
          // misses (pairing, unknown accounts) from the shared budget.
          if (attempt?.ok) attempt.release();
          rememberLanLoginSuccess(remoteIp, Number(user.id));
          void noticeShortPin({
            userId: Number(user.id),
            displayName: String(user.displayName || ''),
            role: user.role,
            pin,
          });
        } finally {
          if (attempt?.ok) attempt.release();
        }
        const token = await issueToken(secret, {
          userId: user.id,
          role: String(user.role || '').toUpperCase(),
        });
        return send(
          res,
          200,
          {
            user: {
              id: user.id,
              displayName: user.displayName,
              role: user.role,
              active: user.active,
              createdAt: user.createdAt.toISOString(),
            },
            token,
            // Signing in pairs the device: it may list staff afterwards.
            deviceToken: issueDeviceToken(
              secret,
              await getOrCreatePairingCode(),
              'lan_device',
            ),
          },
          corsOrigin,
        );
      }
      // Switch fiskalizimi off or on for one person (`waiterFiscal.ts`).
      // Same reach as the staff list (paired device, session, or the till)
      // plus an admin's PIN, checked there with the manager-PIN lockouts.
      if (req.method === 'POST' && pathname === '/auth/user-fiscal') {
        const remoteIp = String((req.socket as any)?.remoteAddress || '');
        const loopback = isLoopback(remoteIp);
        if (!loopback && !(await isPairedDevice(secret, req, parsed))) {
          const token = pickBearerToken(req, parsed);
          const session = token ? await verifyToken(secret, token) : null;
          if (!session) {
            return send(
              res,
              401,
              {
                ok: false,
                code: PAIRING_REQUIRED,
                error: PAIRING_REQUIRED_MESSAGE,
              },
              corsOrigin,
            );
          }
        }
        const body = (await parseJson(req)) || {};
        const result = await manageWaiterFiscal({
          userId: body.userId,
          managerPin: body.managerPin,
          enabled: body.enabled,
          source: loopback ? 'till' : 'lan',
          requester: remoteIp,
        });
        if (
          !result.ok &&
          (result.code === 'WRONG_PIN' || result.code === 'LOCKED')
        ) {
          return send(
            res,
            result.code === 'LOCKED' ? 429 : 403,
            result,
            corsOrigin,
          );
        }
        return send(res, result.ok ? 200 : 400, result, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/auth/users') {
        // Local-first: always use local DB for users
        const users = await prisma.user.findMany({ orderBy: { id: 'asc' } });
        return send(
          res,
          200,
          users.map((u: any) => ({
            id: u.id,
            externalId: u.externalId ? String(u.externalId) : undefined,
            displayName: u.displayName,
            role: u.role,
            active: u.active,
            createdAt: u.createdAt.toISOString(),
          })),
          corsOrigin,
        );
      }

      // Pair a kitchen display: the till's pairing code buys a device token
      // for the `/kds/*` routes. Always needs the code (kitchen displays
      // have no PIN), except from the till itself. Misses are throttled
      // like pairing on the login screen.
      if (req.method === 'POST' && pathname === '/kds/pair') {
        const remoteIp = String((req.socket as any)?.remoteAddress || '');
        const { pairingCode } = (await parseJson(req)) || {};
        const code = await getOrCreatePairingCode();
        if (isLoopback(remoteIp)) {
          return send(
            res,
            200,
            { ok: true, token: issueKdsDeviceToken(secret, code) },
            corsOrigin,
          );
        }
        const attempt = beginLanLoginAttempt(remoteIp, 0);
        if (!attempt.ok)
          return sendLoginLocked(res, attempt.lockedForMs, corsOrigin);
        try {
          if (!pairingCodesMatch(pairingCode, code)) {
            await failLanLogin(remoteIp, attempt.fail(), {
              reason: 'pairing',
            });
            return send(
              res,
              403,
              { ok: false, error: 'pairing code required' },
              corsOrigin,
            );
          }
          attempt.succeed();
          return send(
            res,
            200,
            { ok: true, token: issueKdsDeviceToken(secret, code) },
            corsOrigin,
          );
        } finally {
          attempt.release();
        }
      }

      // All non-public endpoints require a valid token when serving LAN clients.
      // (Electron renderer uses IPC and never hits this for privileged operations.)
      const publicPaths = new Set<string>([
        '/pairing/verify',
        '/auth/login',
        '/auth/users',
        '/auth/user-fiscal',
        '/events/login',
        '/menu/categories',
        // Kitchen displays sign in with a device token from `/kds/pair`
        // (or a kitchen staff session); only the reachability probe and
        // the pairing step itself are open.
        '/kds/pair',
        '/kds/debug',
        '/shifts/open',
        '/settings',
        '/offline/status',
        '/billing/status',
        '/health',
      ]);
      const isPublic = publicPaths.has(pathname) || isStaticGet;
      const createUserCount =
        req.method === 'POST' && pathname === '/auth/create-user'
          ? await prisma.user.count().catch(() => -1)
          : undefined;
      const firstAdminBootstrap = isFirstAdminLanBootstrap(
        req.method || 'GET',
        pathname,
        createUserCount ?? -1,
      );
      // Before the session check, so another device learns nothing about
      // its token from the answer.
      if (
        lanRouteNeedsTill(req.method || 'GET', pathname, {
          userCount: createUserCount,
        }) &&
        !isLoopback(String((req.socket as any)?.remoteAddress || ''))
      ) {
        logSecurityEvent('lan_till_only_refused', {
          method: req.method,
          pathname,
          remoteIp: String((req.socket as any)?.remoteAddress || ''),
        });
        return send(
          res,
          403,
          { ok: false, code: TILL_ONLY, error: TILL_ONLY_MESSAGE },
          corsOrigin,
        );
      }
      let auth: AuthContext = null;
      if (!isPublic) {
        const token = pickBearerToken(req, parsed);
        auth = token ? await verifyToken(secret, token) : null;
        // A paired kitchen display (no staff account) on a kitchen route.
        // The till itself (the KDS app on the same machine) needs no token.
        if (
          !auth &&
          pathname.startsWith('/kds/') &&
          ((token && (await verifyKdsDeviceToken(secret, token))) ||
            isLoopback(String((req.socket as any)?.remoteAddress || '')))
        ) {
          auth = { userId: 0, role: 'KDS' };
        }
        // Empty database: OneTap Admin has no JWT yet. Ignore leftover tokens
        // from a previous till so clock-only / role checks cannot 401/403 the
        // bootstrap admin create.
        if (firstAdminBootstrap) {
          auth = null;
        } else if (!auth) {
          return send(res, 401, { error: 'unauthorized' }, corsOrigin);
        }
      } else if (pathname === '/settings') {
        // Public locale/currency read, but an admin bearer may also fetch
        // credentials such as the pairing code — same rule as IPC settings:get.
        const token = pickBearerToken(req, parsed);
        if (token) auth = await verifyToken(secret, token);
      }

      // Positive authorization gate. Until this existed, a route was only as
      // protected as whatever `auth.role` check its own handler remembered to
      // make — and four privileged routes made none, so any logged-in tablet
      // could read business-wide revenue or rewrite printer and fiscal config.
      // The per-handler checks below are finer-grained (mostly "your own data
      // unless admin") and still apply; this runs first.
      {
        const verdict = authorizeLanRoute(
          req.method || 'GET',
          pathname,
          auth?.role,
          { userCount: createUserCount },
        );
        if (verdict !== 'allow') {
          console.warn('[lan] denied', {
            method: req.method,
            pathname,
            verdict,
            role: auth?.role ?? null,
            userId: auth?.userId ?? null,
          });
          logSecurityEvent('lan_denied', {
            method: req.method,
            pathname,
            verdict,
            role: auth?.role ?? null,
            userId: auth?.userId ?? null,
          });
          // `unknown` means no policy exists for the route. Deny it: a route
          // nobody decided about should not be reachable from the network.
          const status = verdict === 'unauthenticated' ? 401 : 403;
          return send(
            res,
            status,
            { error: status === 401 ? 'unauthorized' : 'forbidden' },
            corsOrigin,
          );
        }
      }

      // Clock-only roles (KP/CHEF/HEAD_CHEF/HOST/...) are allowed to use ONLY
      // shift endpoints. This enforces "can only clock in/out" for LAN browser
      // clients. HOST is technically clock-only, but the reservation panel
      // legitimately needs the reservation endpoints (and also `/auth/users`
      // for the staff list and `/settings` for the area selector). We only
      // ever expose those to HOSTs because every reservation route still goes
      // through `assertHostOrAdmin` against the local DB.
      if (auth && isClockOnlyRole((auth as any).role)) {
        const role = String((auth as any).role || '').toUpperCase();
        const allowed = new Set<string>([
          '/shifts/open',
          '/shifts/get-open',
          '/shifts/clock-in',
          '/shifts/clock-out',
          '/shifts/public-open',
          // AppLayout fetches these on every shell, including /app/clock.
          '/billing/status',
          '/notifications',
          '/notifications/mark-all-read',
          '/layout/merges',
          '/reservations/merges',
          // HOST may read open POS tickets to paint the reservations floor.
          // POST /tables/open stays POS-only via authorizeLanRoute.
          '/tables/open',
          '/tickets/tooltip',
          '/tickets/paid-tables',
        ]);
        const reservationsOnThisPlan = !storePlanBlocksReservations();
        const isHostReservationsPath =
          (role === 'HOST' || role === 'ADMIN') &&
          (pathname === '/auth/users' ||
            pathname === '/settings' ||
            pathname === '/auth/verify-manager-pin' ||
            pathname === '/tables/open' ||
            pathname === '/tickets/tooltip' ||
            pathname === '/tickets/paid-tables' ||
            (reservationsOnThisPlan && pathname.startsWith('/reservations')) ||
            pathname.startsWith('/layout') ||
            pathname.startsWith('/notifications'));
        // Kitchen staff signed in on a phone use the kitchen board.
        const isKitchenBoardPath =
          pathname.startsWith('/kds/') && pathname !== '/kds/floor-orders';
        if (
          !allowed.has(pathname) &&
          !isHostReservationsPath &&
          !isKitchenBoardPath
        )
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
      }

      // Verify manager/admin PIN for approvals (requires staff to be logged in).
      if (req.method === 'POST' && pathname === '/auth/verify-manager-pin') {
        // For LAN host API, do not trust x-forwarded-for (clients can spoof it).
        const remoteIp = String(req.socket.remoteAddress || '').trim();
        const lan = !isLoopback(remoteIp);
        const { pin, approves } = await parseJson(req);
        // Answered like `/auth/login`, on the same attempt budget
        // (`managerPinLan.ts`). It used to be 200 `{ ok: false }`.
        const answer = await checkManagerPinFromLan({
          pin,
          remoteIp,
          lan,
          onLocked: () =>
            logSecurityEvent('manager_pin_while_locked', { remoteIp }),
          onFail: (outcome) =>
            failLanLogin(remoteIp, outcome, { reason: 'pin' }),
        });
        if (answer.kind === 'locked') {
          return sendLoginLocked(res, answer.lockedForMs, corsOrigin);
        }
        if (answer.kind === 'wrong-pin') {
          return sendWrongPin(
            res,
            {
              attemptsLeft: answer.attemptsLeft ?? undefined,
              lockedForMs: answer.lockedForMs,
            },
            corsOrigin,
          );
        }
        const result = { admin: answer.admin };
        const approvalToken = await issueApprovalToken(secret, {
          userId: result.admin.id,
          role: 'ADMIN',
          approves: parsePaymentApprovalPurpose(approves),
        });
        return send(
          res,
          200,
          {
            ok: true,
            userId: result.admin.id,
            userName: result.admin.displayName,
            approvalToken,
          },
          corsOrigin,
        );
      }

      // Menu
      if (req.method === 'GET' && pathname === '/menu/categories') {
        res.setHeader('Cache-Control', 'private, no-cache');
        try {
          const token = pickBearerToken(req, parsed);
          const menuAuth = token ? await verifyToken(secret, token) : auth;
          const role = String(menuAuth?.role || '').toUpperCase();
          const adminMenu = role === 'ADMIN';
          return sendJson(
            req,
            res,
            200,
            await listMenuCategoriesForClient({
              includeCost: adminMenu || role === 'CASHIER',
              includeInactiveItems: adminMenu,
            }),
            corsOrigin,
            { etag: true },
          );
        } catch (e: any) {
          return send(
            res,
            500,
            { error: String(e?.message || e || 'menu failed') },
            corsOrigin,
          );
        }
      }

      if (req.method === 'POST' && pathname === '/menu/create-category') {
        try {
          const input = CreateMenuCategoryInputSchema.parse(
            await parseJson(req),
          );
          const created = await prisma.category.create({
            data: {
              name: input.name.trim(),
              sortOrder: Number(input.sortOrder ?? 0),
              active: input.active ?? true,
              color: (input as any).color ?? null,
              icon: categoryIconOrNull(input.icon),
              kdsStation: (input as any).kdsStation ?? null,
            } as any,
          });
          return send(res, 200, { id: created.id }, corsOrigin);
        } catch (e: any) {
          return send(
            res,
            400,
            { error: String(e?.message || e || 'create failed') },
            corsOrigin,
          );
        }
      }
      if (req.method === 'POST' && pathname === '/menu/update-category') {
        try {
          const input = UpdateMenuCategoryInputSchema.parse(
            await parseJson(req),
          );
          const data: any = {
            ...(typeof input.name === 'string'
              ? { name: input.name.trim() }
              : {}),
            ...(typeof input.sortOrder === 'number'
              ? { sortOrder: input.sortOrder }
              : {}),
            ...((input as any).color !== undefined
              ? { color: (input as any).color }
              : {}),
            ...(input.icon !== undefined
              ? { icon: categoryIconOrNull(input.icon) }
              : {}),
            ...(typeof input.active === 'boolean'
              ? { active: input.active }
              : {}),
            ...((input as any).kdsStation !== undefined
              ? { kdsStation: (input as any).kdsStation }
              : {}),
          };
          await prisma.category.update({ where: { id: input.id }, data });
          if ((input as any).kdsStation) {
            await prisma.menuItem.updateMany({
              where: { categoryId: input.id },
              data: { station: (input as any).kdsStation },
            });
          }
          return send(res, 200, true, corsOrigin);
        } catch (e: any) {
          return send(
            res,
            400,
            { error: String(e?.message || e || 'update failed') },
            corsOrigin,
          );
        }
      }
      if (req.method === 'POST' && pathname === '/menu/delete-category') {
        const id = Number((await parseJson(req))?.id || 0);
        if (!id) return send(res, 400, { error: 'invalid id' }, corsOrigin);
        await prisma.category
          .update({ where: { id }, data: { active: false } as any })
          .catch(() => null);
        await prisma.menuItem
          .updateMany({
            where: { categoryId: id },
            data: { active: false } as any,
          })
          .catch(() => null);
        return send(res, 200, true, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/menu/create-item') {
        try {
          const created = await createMenuItemFromInput(await parseJson(req));
          return send(res, 200, created, corsOrigin);
        } catch (e: any) {
          return send(
            res,
            Number(e?.statusCode) === 409 ? 409 : 400,
            {
              error: String(e?.message || e || 'create failed'),
              code: e?.code ? String(e.code) : undefined,
            },
            corsOrigin,
          );
        }
      }
      if (req.method === 'POST' && pathname === '/menu/update-item') {
        try {
          await updateMenuItemFromInput(await parseJson(req));
          return send(res, 200, true, corsOrigin);
        } catch (e: any) {
          return send(
            res,
            Number(e?.statusCode) === 409 ? 409 : 400,
            {
              error: String(e?.message || e || 'update failed'),
              code: e?.code ? String(e.code) : undefined,
            },
            corsOrigin,
          );
        }
      }
      if (req.method === 'POST' && pathname === '/menu/delete-item') {
        const id = Number((await parseJson(req))?.id || 0);
        if (!id) return send(res, 400, { error: 'invalid id' }, corsOrigin);
        await prisma.menuItem
          .update({ where: { id }, data: { active: false } as any })
          .catch(() => null);
        return send(res, 200, true, corsOrigin);
      }

      // Tickets
      if (req.method === 'POST' && pathname === '/tickets') {
        const body = await parseJson(req);
        const { userId, area, tableLabel, covers, items, note } = body;
        if (!userId || !area || !tableLabel)
          return send(
            res,
            400,
            { ok: false, error: 'invalid payload' },
            corsOrigin,
          );
        if (auth && Number(userId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { ok: false, error: 'forbidden' }, corsOrigin);
        if (!Array.isArray(items) || items.length === 0)
          return send(
            res,
            400,
            { ok: false, error: 'invalid items' },
            corsOrigin,
          );

        const sanitizedArea = String(area).trim().slice(0, 50);
        const sanitizedTableLabel = String(tableLabel).trim().slice(0, 50);
        if (!allowStoreCounterArea(sanitizedArea, res, corsOrigin)) return;
        const sanitizedNote = note ? String(note).trim().slice(0, 500) : null;
        const sanitizedCovers =
          covers != null && Number.isFinite(Number(covers))
            ? Math.min(999, Math.max(1, Number(covers)))
            : null;
        const idempotencyKey = String(body?.idempotencyKey || '').trim();

        // Dedupe, closed-table check, ownership and the merge with the bill
        // already there all happen in one place for the till and phones.
        const result = await recordTicketSend({
          userId: Number(userId),
          area: sanitizedArea,
          tableLabel: sanitizedTableLabel,
          covers: sanitizedCovers,
          items,
          note: sanitizedNote,
          idempotencyKey,
          stockConsumeLines: stockLinesFromPayload(body?.stockConsumeLines),
          capturedAt: ticketCapturedAt(body),
          addedItems: Array.isArray(body?.addedItems) ? body.addedItems : null,
        });

        if (!result.ok) {
          // `permanent` tells the client's offline queue that a retry cannot
          // change this outcome. Without it a LAN client treated a closed or
          // re-owned table as a transport blip and replayed the order forever.
          return send(res, 409, { ...result, permanent: true }, corsOrigin);
        }

        if ('written' in result && result.written) {
          try {
            broadcastTicketsChanged({
              area: sanitizedArea,
              tableLabel: sanitizedTableLabel,
              userId: Number(userId),
            });
          } catch (e) {
            void e;
          }
          void compactTicketLogSession(result.sessionKey);
          if (!storePlanBlocksKds()) {
            // What became new on the bill, so a replay never cooks twice;
            // older phones without Send keys keep their own fire list.
            const kdsFireItems = result.firedNow
              ? result.firedNow
              : Array.isArray(body?.kdsFireItems)
                ? body.kdsFireItems
                : undefined;
            void createKdsTicketFromLog({
              userId: Number(userId),
              area: sanitizedArea,
              tableLabel: sanitizedTableLabel,
              items: items ?? [],
              fireItems: kdsFireItems,
              note: sanitizedNote,
              courseLabel:
                typeof body?.kdsCourseLabel === 'string'
                  ? body.kdsCourseLabel
                  : null,
            }).catch(() => undefined);
          }
        }
        // The Send key its kitchen slip is printed under (`orderSlip.ts`);
        // made up by the till when the Send came without one.
        return send(
          res,
          201,
          'written' in result && result.written
            ? { ok: true, sendKey: result.sendKey }
            : { ok: true },
          corsOrigin,
        );
      }
      if (req.method === 'GET' && pathname === '/tickets/line-status') {
        // Where each sent line is in the kitchen (`lineKitchenStatus.ts`).
        const { kitchenStatusForTable } = await import(
          './services/lineKitchenStatus'
        );
        return send(
          res,
          200,
          await kitchenStatusForTable(
            String(parsed.query.area || ''),
            String(parsed.query.table || ''),
          ),
          corsOrigin,
        );
      }
      if (req.method === 'GET' && pathname === '/tickets/latest') {
        const area = String(parsed.query.area || '');
        const tableLabel = String(parsed.query.table || '');
        if (!area || !tableLabel) return send(res, 400, 'invalid', corsOrigin);
        // Current sitting only. An unoccupied table has no bill.
        const last = await findLatestTicketLogForCurrentSession(
          area,
          tableLabel,
        );
        if (!last) {
          return send(res, 200, null, corsOrigin);
        }
        const items = asTicketLogItems(last.itemsJson);
        return send(
          res,
          200,
          {
            items,
            note: stripTransferTagsFromNote(last.note) || null,
            covers: last.covers ?? null,
            createdAt: ticketCreatedAtIso(last.createdAt),
            userId: last.userId,
          },
          corsOrigin,
        );
      }
      if (req.method === 'GET' && pathname === '/tickets/tooltip') {
        const area = String(parsed.query.area || '');
        const tableLabel = String(
          parsed.query.table || parsed.query.tableLabel || '',
        );
        if (!area || !tableLabel) return send(res, 400, 'invalid', corsOrigin);
        const tip = await getTableTooltip(area, tableLabel);
        return send(res, 200, tip, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/tickets/paid-tables') {
        const dateIso = String(parsed.query.dateIso || parsed.query.date || '');
        const paid = await listPaidTablesForDay(dateIso);
        return send(res, 200, paid, corsOrigin);
      }

      // KDS endpoints should be usable by dedicated kitchen devices without login.
      // (Bump attribution is optional and best-effort.)
      // Store tills have no kitchen; keep /kds/debug as a LAN reachability ping.
      if (
        pathname.startsWith('/kds') &&
        pathname !== '/kds/debug' &&
        storePlanBlocksKds()
      ) {
        return send(
          res,
          403,
          { error: 'Kitchen display is not available on the Store plan.' },
          corsOrigin,
        );
      }

      if (storePlanBlocksTables()) {
        if (
          pathname === '/tables/transfer' ||
          (pathname === '/tables/floor-snapshot' &&
            !isStoreCounterArea(String(parsed.query.area || ''))) ||
          pathname.startsWith('/layout') ||
          pathname.startsWith('/requests')
        ) {
          try {
            assertDiningFloorEnabled();
          } catch (err) {
            return sendPlanError(res, err, corsOrigin);
          }
        }
      }

      // KDS (LAN): list station tickets and bump
      if (req.method === 'GET' && pathname === '/kds/tickets') {
        const ok = await ensureKdsLocalSchema();
        if (!ok) return send(res, 503, { error: 'kds not ready' }, corsOrigin);
        const settings: any = await coreServices
          .readSettings()
          .catch(() => ({}));
        if (!kdsMasterEnabledFromSettings(settings)) {
          return send(res, 200, [], corsOrigin);
        }
        const station = String(
          (parsed.query.station as any) || 'KITCHEN',
        ).toUpperCase();
        const status = String(
          (parsed.query.status as any) || 'NEW',
        ).toUpperCase();
        // Only these exist (KdsStationStatus). Anything else, such as the
        // "IN_PROGRESS" an older KDS build sent, reached Prisma and came back
        // as a 500 (Sentry JAVASCRIPT-R).
        if (status !== 'NEW' && status !== 'DONE') {
          return send(
            res,
            400,
            { error: 'status must be NEW or DONE' },
            corsOrigin,
          );
        }
        const limit = Math.min(
          KDS_LIST_MAX,
          Math.max(1, Number((parsed.query.limit as any) || 100)),
        );
        const withTotal = String(parsed.query.withTotal ?? '') === '1';
        const cooker = String(parsed.query.cooker ?? '') === '1';
        const cookerEnabled = await getCookerEnabledFromSettings();
        // The cooker screen always reads OPEN (NEW) tickets — its "Done" tab
        // shows cooked-but-not-picked-up lines that still live on open tickets.
        const cookerView = cooker && isTwoStageKitchen(station, cookerEnabled);
        const queryStatus = cookerView ? 'NEW' : status;
        const rows = await (prisma as any).kdsTicketStation.findMany({
          where: kdsStationListWhere(station, queryStatus),
          include: { ticket: { include: { order: true } } },
          orderBy:
            queryStatus === 'NEW'
              ? { ticket: { firedAt: 'asc' } }
              : { bumpedAt: 'desc' },
          take: limit,
        });
        const out = await formatKdsTicketListRows(rows, station, status, {
          cooker,
          cookerEnabled,
        });
        if (!withTotal) return send(res, 200, out, corsOrigin);
        const total =
          rows.length < limit
            ? rows.length
            : await (prisma as any).kdsTicketStation
                .count({ where: kdsStationListWhere(station, queryStatus) })
                .catch(() => rows.length);
        return send(
          res,
          200,
          { rows: out, total, fetched: rows.length },
          corsOrigin,
        );
      }
      if (req.method === 'GET' && pathname === '/kds/floor-orders') {
        const ok = await ensureKdsLocalSchema();
        if (!ok) return send(res, 503, { error: 'kds not ready' }, corsOrigin);
        const settings: any = await coreServices
          .readSettings()
          .catch(() => ({}));
        if (!kdsMasterEnabledFromSettings(settings)) {
          return send(res, 200, [], corsOrigin);
        }
        const stations = Array.from(enabledStationsFromSettings(settings));
        const out = await listWaiterFloorOrders(stations, {
          waiterUserId: Number(auth?.userId || 0),
        });
        return sendJson(req, res, 200, out, corsOrigin, { etag: true });
      }
      if (req.method === 'GET' && pathname === '/kds/ticket-detail') {
        const ok = await ensureKdsLocalSchema();
        if (!ok) return send(res, 503, { error: 'kds not ready' }, corsOrigin);
        const ticketId = Number((parsed.query.ticketId as any) || 0);
        if (!ticketId)
          return send(res, 400, { error: 'invalid ticketId' }, corsOrigin);
        const detail = await getKdsTicketDetail(ticketId);
        if (!detail) return send(res, 404, { error: 'not found' }, corsOrigin);
        return send(res, 200, detail, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/kds/bump') {
        const ok = await ensureKdsLocalSchema();
        if (!ok) return send(res, 503, { error: 'kds not ready' }, corsOrigin);
        const { station, ticketId, cooker } = await parseJson(req);
        const outcome = await bumpKdsTicket({
          station,
          ticketId,
          cooker: Boolean(cooker),
          bumpedById: auth?.userId,
        });
        void recordKdsAction({
          action: 'bump',
          station: String(station || 'KITCHEN'),
          ticketId: Number(ticketId) || null,
          itemIdx: null,
          ...kdsActor(auth),
          result: outcome,
        });
        return sendKdsBumpOutcome(res, outcome, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/kds/recall') {
        const ok = await ensureKdsLocalSchema();
        if (!ok) return send(res, 503, { error: 'kds not ready' }, corsOrigin);
        const { station, ticketId, itemIdx, cooker } = await parseJson(req);
        const result = await recallKdsTicket(prisma, {
          station: String(station || 'KITCHEN'),
          ticketId,
          itemIdx,
          cooker: Boolean(cooker),
        });
        void recordKdsAction({
          action: 'recall',
          station: String(station || 'KITCHEN'),
          ticketId: Number(result?.ticketId || ticketId) || null,
          itemIdx: itemIdx != null ? Number(itemIdx) : null,
          ...kdsActor(auth),
          result: result?.ok ? 'ok' : 'nothing',
        });
        return send(res, 200, result, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/kds/clear-done') {
        const ok = await ensureKdsLocalSchema();
        if (!ok) return send(res, 503, { error: 'kds not ready' }, corsOrigin);
        const { station, managerPin } = await parseJson(req);
        // Deleting a station's finished cards needs a manager: signed in,
        // or their PIN entered on the display (QA round 6, #8).
        let approvedById: number | null = null;
        if (!kdsClearAllowedWithoutPin(auth?.role)) {
          const remoteIp = String(req.socket.remoteAddress || '').trim();
          const answer = String(managerPin ?? '').trim()
            ? await checkManagerPinFromLan({
                pin: managerPin,
                remoteIp,
                lan: !isLoopback(remoteIp),
                onFail: (outcome) =>
                  failLanLogin(remoteIp, outcome, {
                    reason: 'pin',
                  }),
              })
            : null;
          if (answer?.kind !== 'approved') {
            return send(
              res,
              403,
              {
                ok: false,
                code: KDS_MANAGER_REQUIRED,
                error: managerPin
                  ? 'Wrong manager PIN.'
                  : 'A manager has to approve clearing the Done cards.',
                ...(answer?.kind === 'locked'
                  ? { lockedForMs: answer.lockedForMs }
                  : {}),
              },
              corsOrigin,
            );
          }
          approvedById = answer.admin.id;
        }
        const result = await purgeKdsDoneTicketsForStation(
          prisma,
          String(station || 'KITCHEN'),
        );
        void recordKdsAction({
          action: 'clear-done',
          station: String(station || 'KITCHEN'),
          ticketId: null,
          itemIdx: null,
          ...kdsActor(auth),
          approvedById,
          result: `${result.purgedDoneRows} cleared`,
        });
        return send(res, 200, result, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/kds/bump-item') {
        const ok = await ensureKdsLocalSchema();
        if (!ok) return send(res, 503, { error: 'kds not ready' }, corsOrigin);
        const { station, ticketId, itemIdx, cooker } = await parseJson(req);
        const outcome = await bumpKdsItem({
          station,
          ticketId,
          itemIdx,
          cooker: Boolean(cooker),
          bumpedById: auth?.userId,
        });
        void recordKdsAction({
          action: 'bump-item',
          station: String(station || 'KITCHEN'),
          ticketId: Number(ticketId) || null,
          itemIdx: Number(itemIdx),
          ...kdsActor(auth),
          result: outcome,
        });
        return sendKdsBumpOutcome(res, outcome, corsOrigin);
      }
      // Who bumped, recalled and cleared what (admins only).
      if (req.method === 'GET' && pathname === '/kds/action-log') {
        const limit = Number(parsed.query.limit || 200);
        return send(res, 200, await listKdsActions(limit), corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/kds/cooker-mode') {
        const enabled = await getCookerEnabledFromSettings();
        return send(res, 200, { enabled }, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/kds/enabled-stations') {
        const settings: any = await coreServices
          .readSettings()
          .catch(() => ({}));
        return send(
          res,
          200,
          {
            enabled: kdsMasterEnabledFromSettings(settings),
            stations: Array.from(enabledStationsFromSettings(settings)),
          },
          corsOrigin,
        );
      }
      if (req.method === 'POST' && pathname === '/kds/cooker-mode') {
        const body = await parseJson(req);
        const enabled = Boolean(body?.enabled);
        try {
          await coreServices.updateSettings({
            kds: { cookerEnabled: enabled },
          } as any);
          return send(res, 200, { ok: true, enabled }, corsOrigin);
        } catch (e: any) {
          return send(
            res,
            500,
            { ok: false, error: e?.message || 'failed' },
            corsOrigin,
          );
        }
      }
      if (req.method === 'GET' && pathname === '/kds/debug') {
        // Anyone on the Wi-Fi may learn that this is a till and its name:
        // kitchen displays find tills that way before they are paired. Row
        // counts and schema state are for a paired display, staff or the
        // till itself only.
        const settings: any = await coreServices
          .readSettings()
          .catch(() => ({}));
        const probe = {
          app: 'code-orbit-pos',
          restaurantName:
            String(settings?.restaurantName || '').trim() || undefined,
        };
        const token = pickBearerToken(req, parsed);
        const trusted =
          isLoopback(String((req.socket as any)?.remoteAddress || '')) ||
          Boolean(
            token &&
              ((await verifyToken(secret, token)) ||
                (await verifyKdsDeviceToken(secret, token))),
          );
        if (!trusted) return send(res, 200, probe, corsOrigin);
        const ok = await ensureKdsLocalSchema();
        const counts: any = {
          ticketLog: await prisma.ticketLog.count().catch(() => 0),
        };
        if (ok) {
          counts.kdsOrders = await (prisma as any).kdsOrder
            .count()
            .catch(() => 0);
          counts.kdsTickets = await (prisma as any).kdsTicket
            .count()
            .catch(() => 0);
          counts.kdsStations = await (prisma as any).kdsTicketStation
            .count()
            .catch(() => 0);
        }
        return send(
          res,
          200,
          { ...probe, schemaReady: ok, counts },
          corsOrigin,
        );
      }

      // Printing: test and ticket (for browser clients on LAN). All
      // printer dispatch + routing lives in `printDispatcher.ts`; this
      // route is just a thin HTTP shim around it.
      if (req.method === 'POST' && pathname === '/print/test') {
        const settings = await coreServices.readSettings();
        const profile = pickActiveReceiptProfile(settings as any);
        if (!profile)
          return send(
            res,
            400,
            { ok: false, error: 'No printer configured' },
            corsOrigin,
          );
        const r = await testPrintWithProfile(profile, settings as any);
        return send(
          res,
          r.ok ? 200 : 500,
          { ok: r.ok, error: r.error },
          corsOrigin,
        );
      }
      if (req.method === 'POST' && pathname === '/print/test-profile') {
        const body = await parseJson(req);
        const profile = (body as any)?.profile ?? body;
        if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
          return send(
            res,
            400,
            { ok: false, error: 'Missing printer profile.' },
            corsOrigin,
          );
        }
        const settings = await coreServices.readSettings();
        const r = await testPrintWithProfile(profile as any, settings as any);
        return send(
          res,
          r.ok ? 200 : 500,
          { ok: r.ok, error: r.error },
          corsOrigin,
        );
      }
      if (req.method === 'POST' && pathname === '/print/scan-network') {
        try {
          const { scanNetworkPrinters } = await import(
            './services/networkPrinterScan'
          );
          const rows = await scanNetworkPrinters();
          return send(res, 200, Array.isArray(rows) ? rows : [], corsOrigin);
        } catch (e: any) {
          console.warn('[lan] printer scan failed:', e?.message || e);
          return send(res, 200, [], corsOrigin);
        }
      }
      // Kitchen slips that have not printed, and printing one again.
      if (req.method === 'GET' && pathname === '/print/jobs') {
        return send(
          res,
          200,
          await listStationPrintJobs({
            userId: Number(auth?.userId || 0),
            role: auth?.role,
          }),
          corsOrigin,
        );
      }
      if (req.method === 'POST' && pathname === '/print/jobs/reprint') {
        const body = await parseJson(req);
        const id = Number(body?.id || 0);
        if (!id)
          return send(res, 400, { ok: false, error: 'invalid id' }, corsOrigin);
        const reprinted = await reprintStationPrintJob(id, {
          userId: Number(auth?.userId || 0),
          role: auth?.role,
        });
        if (reprinted.ok) {
          logSecurityEvent('print_job_reprinted', {
            jobId: id,
            userId: auth?.userId ?? null,
          });
        }
        return send(res, reprinted.ok ? 200 : 403, reprinted, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/print/list') {
        return send(res, 200, await listHostSystemPrinters(), corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/print/serial-ports') {
        try {
          const { listSerialPorts } = await import('./serial');
          return send(res, 200, await listSerialPorts(), corsOrigin);
        } catch (e: any) {
          console.warn('[lan] listSerialPorts failed:', e?.message || e);
          return send(res, 200, [], corsOrigin);
        }
      }
      if (req.method === 'GET' && pathname === '/network/ips') {
        return send(res, 200, listLanIpv4Addresses(), corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/backups') {
        return send(res, 200, listDbBackups(), corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/backups/auto-status') {
        const { readAutoBackupStatus } = await import('./services/autoBackup');
        return send(res, 200, await readAutoBackupStatus(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/backups/create') {
        return send(res, 200, await createDbBackupNow(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/backups/restore') {
        const body = await parseJson(req);
        return send(
          res,
          200,
          await restoreDbBackup(String(body?.name || '')),
          corsOrigin,
        );
      }
      if (req.method === 'GET' && pathname === '/vault/prefs') {
        return send(res, 200, getVaultPrefs(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/vault/prefs') {
        await parseJson(req);
        const result = await setVaultUnlockMode();
        if (!result.ok) {
          return send(res, 200, result, corsOrigin);
        }
        return send(res, 200, { ok: true, ...getVaultPrefs() }, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/vault/repair') {
        await parseJson(req);
        return send(res, 200, await repairLedger(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/vault/disable') {
        await parseJson(req);
        return send(res, 200, await disableDiskProtection(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/vault/enable') {
        await parseJson(req);
        const result = enableDiskProtectionOnRestart();
        relaunchTillSoon();
        return send(res, 200, result, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/settings/fiscal-token-hint') {
        const settings = await coreServices.readSettings();
        return send(res, 200, getFiscalTokenHint(settings as any), corsOrigin);
      }
      // Cash declared to the tax service: the counted opening float, cash
      // put in, cash taken out (admins; `fiscal/cashDrawer.ts`).
      if (req.method === 'POST' && pathname === '/fiscal/cash-declaration') {
        const body = (await parseJson(req)) || {};
        const settings = await coreServices.readSettings();
        const { declareCash, cashDeclarationStatus } = await import(
          './services/fiscal/cashDrawer'
        );
        const result = await declareCash(settings as any, {
          ...body,
          actorUserId: auth?.userId ?? null,
        });
        return send(res, cashDeclarationStatus(result), result, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/settings/fiscal-test') {
        const settings = await coreServices.readSettings();
        return send(
          res,
          200,
          await testFiscalConnection(settings as any),
          corsOrigin,
        );
      }
      if (
        req.method === 'POST' &&
        pathname === '/settings/fiscal-test-minimal'
      ) {
        const settings = await coreServices.readSettings();
        return send(
          res,
          200,
          await testMinimalCloudInvoice(settings as any),
          corsOrigin,
        );
      }
      if (req.method === 'GET' && pathname === '/status/lights') {
        // Header status lights (`statusLightsRead.ts`).
        const { readStatusLights } = await import(
          './services/statusLightsRead'
        );
        return send(res, 200, await readStatusLights(), corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/settings/fiscal-reviews') {
        return send(res, 200, await listFiscalReviewsForAdmin(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/settings/fiscal-reviews') {
        const body = await parseJson(req);
        const result = await resolveFiscalReviewForAdmin(body);
        if (result.ok) {
          logSecurityEvent('fiscal_review_resolved', {
            userId: auth?.userId,
            idempotencyKey: String(body?.idempotencyKey || ''),
            resolution: String(body?.resolution || ''),
            note: String(body?.note || '').slice(0, 500) || undefined,
          });
        }
        return send(res, 200, result, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/tickets/prepare-payment') {
        // A phone opened the payment screen, or is about to charge. See
        // `tickets:preparePayment`.
        const body = await parseJson(req).catch(() => null);
        const settings = await coreServices.readSettings();
        void warmFiscalConnection(settings as any).catch(() => undefined);
        const answer = preparePaymentAnswer(settings, body);
        return send(res, answer.ok ? 200 : 409, answer, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/print/ticket') {
        const body = await parseJson(req);
        const printIdempotencyKey = String(body?.idempotencyKey ?? '').trim();
        // Mirrors the `tickets:print` IPC guard. Without it a tablet
        // replaying a queued payment after a Wi-Fi drop would print and
        // fiscalize the same receipt twice.
        const replyIfAlreadyRecorded = async (
          lockHeld = false,
        ): Promise<boolean> => {
          if (!printIdempotencyKey) return false;
          const existing = await prisma.printJob
            .findFirst({
              where: { idempotencyKey: printIdempotencyKey } as any,
            })
            .catch(() => null);
          if (!existing) return false;
          await ensureSettledSaleFromPrintJob(existing as any).catch(
            () => null,
          );
          // Only what is stored under this key counts (`paymentSettle.ts`).
          const answer = await answerRecordedRequest(
            existing as any,
            { area: body?.area, tableLabel: body?.tableLabel },
            { lockHeld },
          );
          if (!answer.ok) {
            logSecurityEvent('payment_key_reused', {
              userId: auth?.userId ?? null,
              area: String(body?.area || ''),
              tableLabel: String(body?.tableLabel || ''),
            });
          }
          send(res, answer.ok ? 200 : 409, answer, corsOrigin);
          return true;
        };
        if (await replyIfAlreadyRecorded()) return;
        const requested = {
          area: String(body?.area || ''),
          tableLabel: String(body?.tableLabel || ''),
          covers: body?.covers ?? null,
          items: Array.isArray(body?.items) ? body.items : [],
          note: body?.note ?? null,
          userName: body?.userName || undefined,
          meta: body?.meta ?? undefined,
        } as any;
        if (
          !requested.area ||
          !requested.tableLabel ||
          requested.items.length === 0
        )
          return send(
            res,
            400,
            { ok: false, error: 'invalid payload' },
            corsOrigin,
          );
        // A reprint prints the till's stored receipt of the sale it names;
        // tax codes in any other request are dropped (`receiptReprint.ts`).
        {
          const reprint = await resolveDeviceReprint(requested);
          if (reprint.kind === 'refuse') {
            return send(
              res,
              409,
              {
                ok: false,
                code: reprint.code,
                error: reprint.error,
                permanent: true,
              },
              corsOrigin,
            );
          }
          if (reprint.kind === 'print') {
            requested.area = String(reprint.payload.area || requested.area);
            requested.tableLabel = String(
              reprint.payload.tableLabel || requested.tableLabel,
            );
            requested.items = reprint.payload.items || [];
            requested.covers = reprint.payload.covers ?? null;
            requested.note = reprint.payload.note ?? null;
            requested.meta = reprint.payload.meta;
          } else {
            requested.meta = stripClientFiscalMeta(requested.meta);
          }
        }
        // A kitchen slip prints what its Send put on the bill, or nothing
        // (`orderSlip.ts`).
        const slip = await checkOrderSlip({
          area: requested.area,
          tableLabel: requested.tableLabel,
          meta: requested.meta,
        });
        if (slip.kind === 'refuse') {
          return send(
            res,
            409,
            { ok: false, code: slip.code, error: slip.error, permanent: true },
            corsOrigin,
          );
        }
        if (slip.kind === 'print') requested.items = slip.items;
        // A bill prints the table's own unpaid lines, or nothing; only
        // known kinds print at all (`billSlip.ts`).
        const bill = await checkBillSlip({
          area: requested.area,
          tableLabel: requested.tableLabel,
          meta: requested.meta,
          items: requested.items,
        });
        if (bill.kind === 'refuse') {
          return send(
            res,
            bill.code === UNKNOWN_SLIP_KIND ? 400 : 409,
            { ok: false, code: bill.code, error: bill.error, permanent: true },
            corsOrigin,
          );
        }
        if (bill.kind === 'print') {
          requested.items = bill.items;
          requested.meta = { ...(requested.meta || {}), kind: 'TICKET' };
          await recordBillEvent({
            kind: 'BILL_PRINTED',
            area: requested.area,
            tableLabel: requested.tableLabel,
            actorUserId:
              Number(auth?.userId || 0) ||
              Number(requested.meta?.userId || 0) ||
              null,
            amount: bill.amount,
            source: 'phone',
            details: { lines: billEventLines(bill.items) },
          });
        }
        const payKindHint = String(requested?.meta?.kind || '').toUpperCase();
        const runLanPrint = async () => {
          const settings = await coreServices.readSettings();

          // iOS/Android tablets and LAN browsers are separate devices that
          // may run a stale bundle or be tampered with, so the totals they
          // send are advisory. Recompute from the line items before this
          // becomes a receipt, an audit row, or a fiscal record.
          const enforcedTotals = await enforceAuthoritativePaymentTotals(
            requested,
            settings as any,
            'lan',
          );
          // The sale is credited to the signed-in user and dated by this
          // till's clock (`paymentStamp.ts`).
          const payload = await stampPaymentForSession(
            enforcedTotals.payload,
            auth?.userId,
          );

          // Track last payment time per table + payment adjustment alerts.
          // Run before printing so it works for all printer modes — and
          // even if the print itself fails (so we still detect anomalies).
          try {
            const meta: any = payload?.meta || {};
            const kind = String(meta?.kind || '').toUpperCase();
            if (kind === 'PAYMENT') {
              await notifyPaymentDiscount({
                area: String(payload.area || ''),
                tableLabel: String(payload.tableLabel || ''),
                meta,
              }).catch(() => undefined);
              // Unusual-activity checks, shared with the till
              // (`fraudAlerts.ts`). The actor is the signed-in user.
              await checkPaymentForAlerts({
                actorUserId:
                  Number(auth?.userId || 0) || Number(meta?.userId || 0),
                area: String(payload.area || ''),
                tableLabel: String(payload.tableLabel || ''),
                meta,
              });
            }
          } catch {
            // ignore
          }

          let fiscalPayload = payload;
          let payOwnerId: number | null = null;
          let paySitting: CurrentSitting | undefined;
          let fiscalPending:
            | { fiscalPending: true; fiscalMessage?: string }
            | undefined;
          const payKind = String(payload?.meta?.kind || '').toUpperCase();
          if (payKind === 'PAYMENT' && !isPaymentReprint(payload?.meta)) {
            // A retry of this same payment may have waited on the table lock
            // while the first attempt recorded it. Answer it like any other
            // replay instead of "table already paid".
            if (await replyIfAlreadyRecorded(true)) return;
            const exists = await checkFloorTable(
              payload.area,
              payload.tableLabel,
            );
            if (!exists.ok) {
              return send(
                res,
                409,
                {
                  ok: false,
                  code: exists.code,
                  error: exists.error,
                  permanent: true,
                },
                corsOrigin,
              );
            }
            if (
              !(await tableIsOpenForPayment(payload.area, payload.tableLabel))
            ) {
              return send(res, 409, tableAlreadyPaidResult(), corsOrigin);
            }
            // Owner, cashier or admin only (`paymentOwnership.ts`).
            if (!isStoreCounterArea(payload.area)) {
              const owns = await checkPaymentOwnership({
                area: payload.area,
                tableLabel: payload.tableLabel,
                actorUserId: Number(auth?.userId || 0),
                actorRole: auth?.role,
              });
              if (!owns.ok) return send(res, 409, owns, corsOrigin);
              payOwnerId = owns.ownerId;
              paySitting = owns.sitting;
            }
            const approvalRefused = await checkPaymentApproval({
              settings,
              meta: payload?.meta,
              actorIsAdmin: String(auth?.role || '').toUpperCase() === 'ADMIN',
              // One approval, one bill (see `approvalUse.ts`).
              // Bound to what the manager approved, and to this payment's
              // adjustments and bill (`approvalPurpose.ts`).
              approvalIsValid: async (token, adminId) => {
                const approved = await verifyApprovalToken(secret, token);
                if (
                  approved?.approves &&
                  !purposeAllowsPayment(approved.approves, {
                    settings,
                    area: payload.area,
                    tableLabel: payload.tableLabel,
                    meta: payload.meta,
                  })
                ) {
                  return false;
                }
                return claimLanApproval(
                  secret,
                  token,
                  adminId,
                  approvalScope(
                    'PAYMENT',
                    payload.area,
                    payload.tableLabel,
                    paymentApprovalFingerprint(settings, payload.meta),
                  ),
                  printIdempotencyKey,
                  { anyKeyInScope: true },
                );
              },
            });
            if (approvalRefused) {
              return send(res, 409, approvalRefused, corsOrigin);
            }
            if (payload?.meta) delete payload.meta.managerApprovalToken;
            // Cash and card: exact against the till's total
            // (`@shared/paymentSplits`).
            const splitOk = normalizePaymentSplit(payload.meta || {});
            if (!splitOk.ok) {
              return send(
                res,
                409,
                {
                  ok: false,
                  code: INVALID_SPLIT,
                  error: splitOk.error,
                  permanent: true,
                },
                corsOrigin,
              );
            }
            payload.meta = splitOk.meta;
            // The tip: on the payment, never in the sale (`@shared/tips`).
            const tipOk = normalizeTip(payload.meta || {});
            if (!tipOk.ok) {
              return send(
                res,
                409,
                {
                  ok: false,
                  code: INVALID_TIP,
                  error: tipOk.error,
                  permanent: true,
                },
                corsOrigin,
              );
            }
            // Cash handed over and change, for the record and the receipt.
            payload.meta = withCashTender(tipOk.meta);
            // Albania's cash cap, before anything is taken
            // (`@shared/cashLimit`).
            const cashCap = checkCashLimit(settings, payload.meta);
            if (!cashCap.ok) return send(res, 409, cashCap, corsOrigin);
            // Key present, every line on the menu or the bill, and a
            // seat's share only for what the bill has (`paymentLines.ts`).
            const linesRefused = await checkPaymentLines({
              area: payload.area,
              tableLabel: payload.tableLabel,
              items: payload.items,
              closeTable: paymentShouldCloseTable(payload?.meta),
              idempotencyKey: printIdempotencyKey,
              refusedLines: enforcedTotals.refusedLines,
              sitting: paySitting,
            });
            if (linesRefused) return send(res, 409, linesRefused, corsOrigin);
            if (paymentShouldCloseTable(payload?.meta)) {
              const stale = await findStaleBillPayment({
                ...payload,
                sitting: paySitting,
              });
              if (stale) return send(res, 409, stale, corsOrigin);
            }
            // Same guard as the till: an invoice left by an interrupted
            // attempt for this sitting must not get a sibling.
            // Fiskalizimi can be switched off for one waiter: the sale is
            // then held as not yet fiscalised (`waiterFiscal.ts`).
            const fiscalSettings = settings;
            const waiterHold = await waiterFiscalHold(
              settings,
              Number(auth?.userId || 0) ||
                Number(payload?.meta?.userId || 0) ||
                null,
            );
            const sitting = await sittingFiscalGate({
              settings: fiscalSettings,
              area: payload.area,
              tableLabel: payload.tableLabel,
              meta: payload?.meta,
              idempotencyKey: printIdempotencyKey,
            });
            if (sitting.kind === 'blocked') {
              return send(
                res,
                409,
                {
                  ok: false,
                  code: sitting.code,
                  error: sitting.message,
                  ...(sitting.retryable ? {} : { permanent: true }),
                },
                corsOrigin,
              );
            }
            const outcome = await fiscalizePaymentOnce(
              payload,
              fiscalSettings as any,
              {
                idempotencyKey: printIdempotencyKey || undefined,
                adoptDocId: sitting.adoptDocId,
                holdReason: sitting.holdReason ?? waiterHold,
                ...(!sitting.holdReason && waiterHold
                  ? { holdKind: 'fiscal-off' as const }
                  : {}),
              },
            );
            // 'needs-review': the invoice waits for a person, but the sale
            // is taken and the table closes, as on the till (H1).
            if (outcome.kind === 'rejected') {
              // Refused, and it will be refused identically next time. Same
              // treatment as a review case so the tablet stops retrying.
              return send(
                res,
                409,
                {
                  ok: false,
                  code: 'FISCAL_REJECTED',
                  error: outcome.message,
                  permanent: true,
                },
                corsOrigin,
              );
            }
            if (outcome.kind === 'retryable') {
              // Nothing taken; a retry with this key is deduped.
              if (outcome.message === TILL_BUSY_MESSAGE) {
                return send(
                  res,
                  503,
                  {
                    ok: false,
                    code: TILL_BUSY,
                    error: TILL_BUSY_MESSAGE,
                    message: TILL_BUSY_MESSAGE,
                  },
                  corsOrigin,
                );
              }
              const message = staffSafeMessage(outcome.message, {
                payment: true,
              });
              return send(
                res,
                502,
                {
                  ok: false,
                  code: 'FISCAL_FAILED',
                  error: message,
                  message,
                },
                corsOrigin,
              );
            }
            if (
              outcome.kind === 'deferred' ||
              outcome.kind === 'needs-review'
            ) {
              fiscalPending = {
                fiscalPending: true,
                fiscalMessage: outcome.message,
              };
            }
            fiscalPayload = outcome.payload;
          }

          // Single dispatch: hands off mode selection, profile picking,
          // and ORDER/category routing to `printDispatcher`. Used to be
          // ~150 lines of mode branching here; moving it out also fixed
          // the iOS routing gap (this HTTP route now respects per-station
          // / per-category printer assignments, just like the Electron
          // path does).
          /** The receipt job's id when this call created it (not a replay). */
          const persistLanAudit = async (
            status: 'SENT' | 'FAILED',
          ): Promise<number | null> => {
            try {
              const saved = await persistReceiptAudit({
                payload: fiscalPayload,
                idempotencyKey: printIdempotencyKey || undefined,
                status,
                settings,
                source: 'phone',
              });
              return saved?.duplicate ? null : (saved?.printJobId ?? null);
            } catch (e: any) {
              // P2002 = a concurrent identical payment won the race; its row
              // is the audit record and this one is a duplicate.
              if (!(e?.code === 'P2002' && printIdempotencyKey)) {
                // Without this row the payment is absent from the sales ledger
                // and receipt history, and if it was fiscalized the tax
                // service holds an invoice this POS cannot show.
                await reportAuditWriteFailure({
                  area: String(body?.area || ''),
                  tableLabel: String(body?.tableLabel || ''),
                  actorUserId: Number(body?.meta?.userId || 0) || undefined,
                  error: String(e?.message || e),
                });
              }
              return null;
            }
          };

          const dispatchOpts = { persistRetryOnTransientFailure: true };

          if (paymentPrintWaitsForPrinters(payKind)) {
            if (payKind === 'PAYMENT' && !isPaymentReprint(payload?.meta)) {
              await notifyOwnerOfPayment({
                area: payload.area,
                tableLabel: payload.tableLabel,
                ownerId: payOwnerId,
                actorUserId: Number(auth?.userId || 0),
              });
            }
            // Record the sale and settle the table while holding the table
            // lock, then print once it is released (Audit M3): a slow or
            // unreachable printer no longer keeps other devices off the
            // table. The phone still gets its answer after the print.
            const printJobId = await persistLanAudit('SENT');
            const closeTable = paymentShouldCloseTable(payload?.meta);
            if (payKind === 'PAYMENT' && !isPaymentReprint(payload?.meta)) {
              await settleTableAfterPayment({
                area: payload.area,
                tableLabel: payload.tableLabel,
                closeTable,
                items: payload.items,
                userId: Number(auth?.userId || 0),
                paymentKey: printIdempotencyKey,
              });
            }
            // "Print receipt" off: the sale is recorded above and nothing
            // is printed, as on the till (`tickets:print`, recordOnly).
            if (
              !paymentReceiptPrints({
                recordOnly: body?.recordOnly,
                kind: payKind,
              })
            ) {
              return afterPaymentLock(async () =>
                send(
                  res,
                  200,
                  paymentPrintAccepted(true, closeTable, fiscalPending),
                  corsOrigin,
                ),
              );
            }
            return afterPaymentLock(async () => {
              const r = await dispatchTicket(fiscalPayload, settings as any, {
                ...dispatchOpts,
                skipIfPrinterDown: true,
              });
              if (!r.ok) await markReceiptPrintFailed(printJobId);
              return send(
                res,
                200,
                paymentPrintAccepted(r.ok, closeTable, fiscalPending),
                corsOrigin,
              );
            });
          }

          // Kitchen Send must not sit on TCP to every printer before the
          // tablet gets 200. Claim the idempotency key, then print in the
          // background; a down printer retries via the station loop.
          //
          // The answer waits a moment for the printers, though: it used to
          // be a bare OK even when every slip had failed, so the phone never
          // showed "printer will retry". A printer still connecting after
          // the budget is reported later through the printer event.
          // The same order posted again prints as a copy (`slipRepeat.ts`).
          await markRepeatedKitchenSlip(fiscalPayload);
          await persistLanAudit('SENT');
          const printed = await new Promise<boolean | null>((resolve) => {
            const budget = setTimeout(
              () => resolve(null),
              LAN_STATION_PRINT_ANSWER_MS,
            );
            fireDispatchTicket(
              fiscalPayload,
              settings as any,
              dispatchOpts,
              (result) => {
                clearTimeout(budget);
                // A transient failure went to the retry queue, which already
                // told everyone (`printJobNotify.ts`); anything else is
                // reported here.
                if (!result.ok && !isTransientPrintError(result.firstError)) {
                  const c = classifyPrinterError(result.firstError);
                  broadcastPrinterEvent({
                    level: 'error',
                    kind: c.kind,
                    message: c.userMessage,
                    detail: result.firstError ?? null,
                    at: Date.now(),
                    context: {
                      area: requested.area,
                      tableLabel: requested.tableLabel,
                      failures: result.failures,
                    },
                  });
                }
                resolve(result.ok);
              },
            );
          });
          return send(
            res,
            200,
            printed === null
              ? { ok: true, printPending: true }
              : { ok: true, printed },
            corsOrigin,
          );
        };

        if (payKindHint === 'PAYMENT') {
          // Awaited so a TABLE_BUSY (or any) rejection reaches the catch
          // below; returned bare it escaped as an unhandled rejection and
          // the tablet's request never got an answer.
          return await withPaymentLockThen(
            requested.area,
            requested.tableLabel,
            runLanPrint,
          );
        }
        return await finishAfterPaymentLock(await runLanPrint());
      }
      if (req.method === 'POST' && pathname === '/tickets/void-item') {
        const {
          userId,
          area,
          tableLabel,
          item,
          approvedByAdminId,
          approvedByAdminToken,
          idempotencyKey: voidKey,
        } = await parseJson(req);
        if (
          !userId ||
          !area ||
          !tableLabel ||
          !item ||
          typeof item !== 'object'
        )
          return send(res, 400, 'invalid', corsOrigin);
        // A void names the bill line it takes off (`ticketLineIds.ts`).
        // Picking one by name or item code voided the wrong Espresso.
        if (!String(item.lineId ?? '').trim())
          return send(
            res,
            400,
            {
              error: 'line_id_required',
              code: 'LINE_ID_REQUIRED',
              message: 'Refresh the table and void the line again.',
              permanent: true,
            },
            corsOrigin,
          );
        if (auth && Number(userId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        // Enforce admin approval for voids if enabled.
        try {
          const settings: any = await coreServices
            .readSettings()
            .catch(() => null);
          const requireApproval =
            settings?.security?.approvals?.requireManagerPinForVoid !== false;
          if (requireApproval && (!auth || auth.role !== 'ADMIN')) {
            const aid =
              approvedByAdminId != null ? Number(approvedByAdminId) : 0;
            if (!aid)
              return send(
                res,
                403,
                { error: 'admin_approval_required' },
                corsOrigin,
              );
            const tok = String(approvedByAdminToken || '').trim();
            const approved = tok
              ? await verifyApprovalToken(secret, tok)
              : null;
            if (
              !approved ||
              approved.userId !== aid ||
              String((approved as any).role || '').toUpperCase() !== 'ADMIN'
            )
              return send(
                res,
                403,
                { error: 'admin_approval_required' },
                corsOrigin,
              );
            const approver = await prisma.user
              .findUnique({ where: { id: aid } })
              .catch(() => null);
            const ok =
              approver &&
              (approver as any).active !== false &&
              String((approver as any).role || '').toUpperCase() === 'ADMIN';
            if (!ok)
              return send(
                res,
                403,
                { error: 'admin_approval_required' },
                corsOrigin,
              );
          }
        } catch {
          return send(
            res,
            403,
            { error: 'admin_approval_required' },
            corsOrigin,
          );
        }
        if (
          await phoneVoidBlockedByOwnership({
            secret,
            auth,
            userId: Number(userId),
            area: String(area),
            tableLabel: String(tableLabel),
            approvedByAdminId,
            approvedByAdminToken,
          })
        ) {
          return send(
            res,
            403,
            {
              error: 'forbidden',
              code: 'TABLE_OWNED_BY_OTHER',
              permanent: true,
            },
            corsOrigin,
          );
        }

        // One approval, one void: the PIN a manager typed for this line
        // cannot be replayed for the next one (see `approvalUse.ts`).
        const voidScope = approvalScope(
          'VOID_ITEM',
          String(area),
          String(tableLabel),
          voidLineIdentity(item),
        );
        const usesApproval =
          auth?.role !== 'ADMIN' && Boolean(approvedByAdminToken);
        // A replay of a void that already landed is answered before the
        // approval is looked at: the first delivery used it up. The same
        // key on another line is not a replay, and nothing was voided.
        {
          const replay = await itemVoidReplay(
            voidKey ? String(voidKey) : null,
            item,
          );
          if (replay === 'same') return send(res, 200, 'ok', corsOrigin);
          if (replay === 'other-line') {
            return send(
              res,
              409,
              {
                error: 'void_key_reused',
                code: 'VOID_KEY_REUSED',
                message:
                  'This void request was already used for another line. Nothing was voided.',
                permanent: true,
              },
              corsOrigin,
            );
          }
        }
        if (
          usesApproval &&
          !(await claimLanApproval(
            secret,
            approvedByAdminToken,
            approvedByAdminId,
            voidScope,
            voidKey ? String(voidKey) : null,
          ))
        ) {
          return send(
            res,
            403,
            {
              error: 'admin_approval_required',
              code: 'APPROVAL_ALREADY_USED',
              message:
                'That manager approval was already used. Ask a manager to approve this void.',
            },
            corsOrigin,
          );
        }
        // Settled money is beyond a waiter's reach — only an admin
        // correction can undo a paid (and filed) line. Refuse before the
        // audit notification, so the log never claims a void that the
        // ticket did not take.
        // Locked, versioned and idempotent: see `voidTicketItem`.
        const voidReport: {
          qty?: number;
          name?: string;
          line?: Record<string, unknown>;
        } = {};
        const voided = await voidTicketItem({
          area: String(area),
          tableLabel: String(tableLabel),
          item,
          idempotencyKey: voidKey ? String(voidKey) : null,
          report: voidReport,
        });
        if (voided !== 'ok' && voided !== 'duplicate' && usesApproval) {
          await releaseLanApproval(secret, approvedByAdminToken, voidScope);
        }
        if (voided === 'paid') {
          return send(
            res,
            409,
            {
              error: 'line_already_paid',
              code: 'LINE_ALREADY_PAID',
              permanent: true,
            },
            corsOrigin,
          );
        }
        // A retry of a void that already landed: nothing more to record.
        if (voided === 'duplicate') return send(res, 200, 'ok', corsOrigin);
        // No live line with that id: nothing changed, and the phone must
        // not show it as voided.
        if (voided === 'not-found' || voided === 'no-line-id') {
          return send(
            res,
            409,
            {
              error: 'line_not_found',
              code: 'LINE_NOT_FOUND',
              message:
                'That line is no longer on the bill. Refresh the table and try again.',
              permanent: true,
            },
            corsOrigin,
          );
        }

        // Kept for good, under the person signed in (`billEvents.ts`).
        {
          const lines = billEventLines([voidReport.line ?? item]);
          await recordBillEvent({
            kind: 'VOID_ITEM',
            area: String(area),
            tableLabel: String(tableLabel),
            actorUserId: Number(auth?.userId || 0) || Number(userId),
            approvedById: await verifiedApproverId(
              secret,
              auth,
              approvedByAdminToken,
            ),
            amount: billEventLinesAmount(lines),
            source: 'phone',
            details: { lines },
          });
        }
        const message = `${VOID_ITEM_PREFIX}${area} ${tableLabel}: ${voidReport.name || item.name} x${voidReport.qty ?? Number(item.qty || 1)}${await verifiedApproverSuffix(secret, auth, approvedByAdminToken)}`;
        await notifyAdminsAndActor({
          message,
          actorUserId: Number(userId),
        });
        await notifyOwnerOfVoid({
          area: String(area),
          tableLabel: String(tableLabel),
          actorUserId: Number(userId),
          message,
        });
        if (voidReport.line) {
          void printVoidSlip({
            area: String(area),
            tableLabel: String(tableLabel),
            lines: [voidReport.line],
            actorUserId: Number(userId),
            whole: false,
          });
        }
        // The bill line actually voided (with its line id), so the kitchen
        // strikes that line and not a same-named one.
        await applyKdsVoidItem({
          userId: Number(userId),
          area: String(area),
          tableLabel: String(tableLabel),
          item: voidReport.line ?? item,
        }).catch(() => false);
        try {
          broadcastTicketsChanged({
            area: String(area),
            tableLabel: String(tableLabel),
            userId: Number(userId),
          });
        } catch {
          // best-effort
        }
        // Best-effort suspicious-pattern alerting (admins only; conservative thresholds).
        void checkVoidForAlerts({
          actorUserId: Number(userId),
          area: String(area),
          tableLabel: String(tableLabel),
          kind: 'VOID_ITEM',
        });
        await flagVoidAfterFiscalization({
          area: String(area),
          tableLabel: String(tableLabel),
          reason: `"${String(item?.name || 'Item')}" was voided after the sale was fiscalized`,
          actorUserId: Number(userId) || undefined,
        }).catch(() => false);
        return send(res, 200, 'ok', corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/tickets/void-ticket') {
        const {
          userId,
          area,
          tableLabel,
          reason,
          approvedByAdminId,
          approvedByAdminToken,
          idempotencyKey: voidKey,
        } = await parseJson(req);
        if (!userId || !area || !tableLabel)
          return send(res, 400, 'invalid', corsOrigin);
        if (auth && Number(userId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        // Enforce admin approval for voids if enabled.
        try {
          const settings: any = await coreServices
            .readSettings()
            .catch(() => null);
          const requireApproval =
            settings?.security?.approvals?.requireManagerPinForVoid !== false;
          if (requireApproval && (!auth || auth.role !== 'ADMIN')) {
            const aid =
              approvedByAdminId != null ? Number(approvedByAdminId) : 0;
            if (!aid)
              return send(
                res,
                403,
                { error: 'admin_approval_required' },
                corsOrigin,
              );
            const tok = String(approvedByAdminToken || '').trim();
            const approved = tok
              ? await verifyApprovalToken(secret, tok)
              : null;
            if (
              !approved ||
              approved.userId !== aid ||
              String((approved as any).role || '').toUpperCase() !== 'ADMIN'
            )
              return send(
                res,
                403,
                { error: 'admin_approval_required' },
                corsOrigin,
              );
            const approver = await prisma.user
              .findUnique({ where: { id: aid } })
              .catch(() => null);
            const ok =
              approver &&
              (approver as any).active !== false &&
              String((approver as any).role || '').toUpperCase() === 'ADMIN';
            if (!ok)
              return send(
                res,
                403,
                { error: 'admin_approval_required' },
                corsOrigin,
              );
          }
        } catch {
          return send(
            res,
            403,
            { error: 'admin_approval_required' },
            corsOrigin,
          );
        }
        if (
          await phoneVoidBlockedByOwnership({
            secret,
            auth,
            userId: Number(userId),
            area: String(area),
            tableLabel: String(tableLabel),
            approvedByAdminId,
            approvedByAdminToken,
          })
        ) {
          return send(
            res,
            403,
            {
              error: 'forbidden',
              code: 'TABLE_OWNED_BY_OTHER',
              permanent: true,
            },
            corsOrigin,
          );
        }

        // Paid lines stay on the ticket. When they are all that is left,
        // this sitting is settled and only an admin correction can reverse
        // it — mirrors the desktop `tickets:voidTicket` rule.
        // A retry of a void that already landed changes nothing.
        if (voidKey) {
          const prior = await prisma.ticketLog
            .findFirst({ where: { idempotencyKey: String(voidKey) } as any })
            .catch(() => null);
          if (prior) return send(res, 200, 'ok', corsOrigin);
        }
        {
          const last = await findLatestTicketLogForCurrentSession(
            String(area),
            String(tableLabel),
          );
          // Nothing to void: no sitting and the table not open. This used
          // to answer 200 "ok", so a phone believed it had voided a bill.
          const noBill = voidTicketWithoutBill({
            hasSitting: Boolean(last),
            tableOpen:
              Boolean(last) ||
              (await tableIsOpenForPayment(String(area), String(tableLabel))),
          });
          if (noBill) return send(res, noBill.status, noBill.body, corsOrigin);
          if (
            planTicketVoid((last?.itemsJson as any[]) || []).outcome === 'paid'
          ) {
            return send(
              res,
              409,
              {
                error: 'ticket_already_paid',
                code: 'TICKET_ALREADY_PAID',
                permanent: true,
              },
              corsOrigin,
            );
          }
        }

        // One approval, one void (see `approvalUse.ts`).
        if (
          auth?.role !== 'ADMIN' &&
          approvedByAdminToken &&
          !(await claimLanApproval(
            secret,
            approvedByAdminToken,
            approvedByAdminId,
            approvalScope('VOID_TICKET', String(area), String(tableLabel)),
            voidKey ? String(voidKey) : null,
          ))
        ) {
          return send(
            res,
            403,
            {
              error: 'admin_approval_required',
              code: 'APPROVAL_ALREADY_USED',
              message:
                'That manager approval was already used. Ask a manager to approve this void.',
            },
            corsOrigin,
          );
        }
        const message = `${VOID_TICKET_PREFIX}${area} ${tableLabel}${reason ? `: ${reason}` : ''}${await verifiedApproverSuffix(secret, auth, approvedByAdminToken)}`;
        await notifyAdminsAndActor({
          message,
          actorUserId: Number(userId),
        });
        // Read before the void: it closes the sitting.
        const ownerBeforeVoid = await getCurrentSessionOwnerId(
          String(area),
          String(tableLabel),
        ).catch(() => null);
        const ticketVoidReport: { lines?: unknown[] } = {};
        // Bill, fiscal check, KDS and close in one table lock, so no Send
        // can land between the void and the close (see `voidWholeTicket`).
        const voided = await voidWholeTicket({
          area: String(area),
          tableLabel: String(tableLabel),
          reason: reason ? String(reason) : null,
          idempotencyKey: voidKey ? String(voidKey) : null,
          report: ticketVoidReport,
          beforeClose: async () => {
            await flagVoidAfterFiscalization({
              area: String(area),
              tableLabel: String(tableLabel),
              reason: `Ticket voided after the sale was fiscalized${reason ? `: ${String(reason)}` : ''}`,
              actorUserId: Number(userId) || undefined,
            }).catch(() => false);
            await applyKdsVoidTicket({
              userId: Number(userId),
              area: String(area),
              tableLabel: String(tableLabel),
              reason: reason ? String(reason) : undefined,
            }).catch(() => false);
          },
        });
        if (voided === 'paid') {
          return send(
            res,
            409,
            {
              error: 'ticket_already_paid',
              code: 'TICKET_ALREADY_PAID',
              permanent: true,
            },
            corsOrigin,
          );
        }
        if (voided === 'ok') {
          // Kept for good, under the person signed in (`billEvents.ts`).
          {
            const lines = billEventLines(ticketVoidReport.lines);
            await recordBillEvent({
              kind: 'VOID_TICKET',
              area: String(area),
              tableLabel: String(tableLabel),
              actorUserId: Number(auth?.userId || 0) || Number(userId),
              approvedById: await verifiedApproverId(
                secret,
                auth,
                approvedByAdminToken,
              ),
              amount: billEventLinesAmount(lines),
              reason: reason ? String(reason) : null,
              source: 'phone',
              details: { lines },
            });
          }
          await notifyOwnerOfVoid({
            area: String(area),
            tableLabel: String(tableLabel),
            actorUserId: Number(userId),
            message,
            ownerId: ownerBeforeVoid,
          });
          void printVoidSlip({
            area: String(area),
            tableLabel: String(tableLabel),
            lines: ticketVoidReport.lines || [],
            actorUserId: Number(userId),
            whole: true,
            reason: reason ? String(reason) : null,
          });
        }
        try {
          broadcastTicketsChanged({
            area: String(area),
            tableLabel: String(tableLabel),
            userId: Number(userId),
          });
        } catch {
          // best-effort
        }
        // Best-effort suspicious-pattern alerting (admins only; conservative thresholds).
        void checkVoidForAlerts({
          actorUserId: Number(userId),
          area: String(area),
          tableLabel: String(tableLabel),
          kind: 'VOID_TICKET',
        });
        return send(res, 200, 'ok', corsOrigin);
      }

      // Requests (owner flow) for browser clients
      if (req.method === 'POST' && pathname === '/requests/create') {
        const input = await parseJson(req);
        const { requesterId, ownerId, area, tableLabel, items, note } =
          input || {};
        if (
          !requesterId ||
          !ownerId ||
          !area ||
          !tableLabel ||
          !Array.isArray(items)
        )
          return send(res, 400, 'invalid', corsOrigin);
        if (
          auth &&
          Number(requesterId) !== auth.userId &&
          auth.role !== 'ADMIN'
        )
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        // Shared with the till: notifies the owner, and a retried POST
        // does not create the same request twice.
        const made = await createTicketRequest({
          requesterId: Number(requesterId),
          ownerId: Number(ownerId),
          area: String(area),
          tableLabel: String(tableLabel),
          items,
          note,
        });
        return send(res, 200, { ok: true, ...made }, corsOrigin);
      }
      // The signed-in waiter's own requests for a table: the phone learns
      // from it when one was decided and clears the requested lines.
      if (req.method === 'GET' && pathname === '/requests/mine') {
        const rows = await listRequesterTicketRequests({
          requesterId: Number(auth?.userId || 0),
          area: String(parsed.query.area || ''),
          tableLabel: String(parsed.query.table || ''),
        });
        return send(res, 200, rows, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/requests/list-for-owner') {
        const ownerId = Number(parsed.query.ownerId || 0);
        if (!ownerId) return send(res, 400, 'invalid', corsOrigin);
        if (auth && Number(ownerId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        const rows = await prisma.ticketRequest.findMany({
          where: { ownerId, status: 'PENDING' as any },
          orderBy: { id: 'desc' },
        } as any);
        return send(
          res,
          200,
          rows.map((r: any) => ({
            id: r.id,
            area: r.area,
            tableLabel: r.tableLabel,
            requesterId: r.requesterId,
            items: r.itemsJson,
            note: r.note,
            createdAt: r.createdAt.toISOString(),
          })),
          corsOrigin,
        );
      }
      if (req.method === 'POST' && pathname === '/requests/approve') {
        const { id, ownerId } = await parseJson(req);
        if (!id || !ownerId) return send(res, 400, 'invalid', corsOrigin);
        if (auth && Number(ownerId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        // Status only, shared with the till (see `ticketRequests.ts`).
        const decided = await decideTicketRequest({
          id: Number(id),
          ownerId: Number(ownerId),
          decision: 'APPROVED',
        });
        return send(res, 200, decided, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/requests/reject') {
        const { id, ownerId } = await parseJson(req);
        if (!id || !ownerId) return send(res, 400, 'invalid', corsOrigin);
        if (auth && Number(ownerId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        // Status only, shared with the till (see `ticketRequests.ts`).
        const decided = await decideTicketRequest({
          id: Number(id),
          ownerId: Number(ownerId),
          decision: 'REJECTED',
        });
        return send(res, 200, decided, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/requests/poll-approved') {
        const ownerId = Number(parsed.query.ownerId || 0);
        const area = String(parsed.query.area || '');
        const tableLabel = String(parsed.query.tableLabel || '');
        if (!ownerId || !area || !tableLabel)
          return send(res, 400, 'invalid', corsOrigin);
        if (auth && Number(ownerId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        const rows = await prisma.ticketRequest.findMany({
          where: { ownerId, area, tableLabel, status: 'APPROVED' as any },
          orderBy: { id: 'asc' },
        } as any);
        return send(
          res,
          200,
          rows.map((r: any) => ({
            id: r.id,
            items: r.itemsJson,
            note: r.note,
          })),
          corsOrigin,
        );
      }
      if (req.method === 'POST' && pathname === '/requests/mark-applied') {
        const body = await parseJson(req);
        const ids = Array.isArray(body?.ids) ? body.ids : [];
        if (!ids.length) return send(res, 400, 'invalid', corsOrigin);
        // Owner (or admin) only: see `markTicketRequestsApplied`.
        const changed = await markTicketRequestsApplied({
          ids,
          actorUserId: Number(auth?.userId || 0),
          actorIsAdmin: auth?.role === 'ADMIN',
        });
        if (!changed) {
          return send(
            res,
            403,
            { ok: false, error: 'Only the table owner can add these items.' },
            corsOrigin,
          );
        }
        return send(res, 200, true, corsOrigin);
      }

      // Tables open
      if (req.method === 'POST' && pathname === '/tables/open') {
        const body = await parseJson(req);
        const { area, label, open } = body || {};
        const areaTrim = String(area || '').trim();
        const labelTrim = String(label || '').trim();
        if (!areaTrim || !labelTrim)
          return send(res, 400, 'invalid', corsOrigin);
        if (!allowStoreCounterArea(areaTrim, res, corsOrigin)) return;
        if (open) {
          // Only tables on the floor plan can be opened (`floorTables.ts`).
          const exists = await checkFloorTable(areaTrim, labelTrim);
          if (!exists.ok) {
            return send(
              res,
              400,
              {
                ok: false,
                error: exists.error,
                code: exists.code,
                permanent: true,
              },
              corsOrigin,
            );
          }
        }
        // A table with unpaid items is not freed here (`tableClose.ts`).
        const outcome = await setTableOpenGuarded({
          area: areaTrim,
          label: labelTrim,
          open: Boolean(open),
          options: { intentAt: resolveHostIntent(body || {}) },
          actor: auth ? { userId: auth.userId, role: String(auth.role) } : null,
          source: 'phone',
        });
        if (outcome !== true) return send(res, 409, outcome, corsOrigin);
        return send(res, 200, 'ok', corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/tables/open') {
        return sendJson(
          req,
          res,
          200,
          await coreServices.listOpenTables(),
          corsOrigin,
          { etag: true },
        );
      }
      if (req.method === 'GET' && pathname === '/tables/floor-snapshot') {
        const area = String(parsed.query.area || '').trim();
        const snap = await getFloorSnapshot(area || undefined);
        res.setHeader(
          'Cache-Control',
          'private, max-age=2, stale-while-revalidate=10',
        );
        return sendJson(req, res, 200, snap, corsOrigin, { etag: true });
      }

      // Table transfer (move table and/or ownership transfer)
      if (req.method === 'POST' && pathname === '/tables/transfer') {
        const body = await parseJson(req);
        const fromArea = String(body?.fromArea || '');
        const fromLabel = String(body?.fromLabel || '');
        const toArea = body?.toArea != null ? String(body.toArea) : null;
        const toLabel = body?.toLabel != null ? String(body.toLabel) : null;
        const toUserId = body?.toUserId != null ? Number(body.toUserId) : null;

        // Auth: if present, use it; otherwise fall back to explicit actorUserId (local setups).
        const actorUserId = auth?.userId
          ? Number(auth.userId)
          : Number(body?.actorUserId || 0);
        if (!fromArea || !fromLabel || !actorUserId)
          return send(res, 400, { ok: false, error: 'invalid' }, corsOrigin);

        // If auth exists and caller is not admin, actor is always the auth user.
        if (
          auth &&
          auth.role !== 'ADMIN' &&
          Number(actorUserId) !== Number(auth.userId)
        ) {
          return send(res, 403, { ok: false, error: 'forbidden' }, corsOrigin);
        }

        const r = await transferTableLocal({
          fromArea,
          fromLabel,
          toArea,
          toLabel,
          toUserId,
          actorUserId,
          idempotencyKey:
            String(body?.idempotencyKey ?? '').trim() || undefined,
          source: 'phone',
        } as any).catch((e: any) => ({
          ok: false as const,
          error: String(e?.message || e || 'Transfer failed'),
        }));
        return send(res, 200, r, corsOrigin);
      }

      // Layout: get/save for browser clients.
      //
      // Floor layouts are now centrally managed by the admin and shared
      // across every waiter / host device. The key is `layout:global:<area>`.
      // Legacy per-user / per-scope rows are still consulted as a one-time
      // migration fallback so existing layouts surface in the editor.
      const globalLayoutKey = (area: string) => `layout:global:${String(area)}`;
      if (req.method === 'GET' && pathname === '/layout/get') {
        const area = String(parsed.query.area || '');
        if (!area) return send(res, 400, 'invalid', corsOrigin);
        const globalRow = await prisma.syncState
          .findUnique({ where: { key: globalLayoutKey(area) } })
          .catch(() => null);
        const globalNodes = (globalRow?.valueJson as any)?.nodes;
        if (Array.isArray(globalNodes)) {
          return send(res, 200, globalNodes, corsOrigin);
        }
        // Migration fallback: scan legacy keys ending in `:<area>` and
        // return the most recent one so the new shared view still has
        // tables before the admin saves the first centralised layout.
        const suffix = `:${area}`;
        const candidates = await prisma.syncState
          .findMany({
            where: { key: { endsWith: suffix } as any } as any,
            orderBy: { updatedAt: 'desc' } as any,
            take: 20,
          })
          .catch(() => [] as any[]);
        for (const row of candidates as any[]) {
          if (typeof row?.key !== 'string') continue;
          if (row.key === globalLayoutKey(area)) continue;
          if (!row.key.endsWith(suffix)) continue;
          const nodes = (row?.valueJson as any)?.nodes;
          if (Array.isArray(nodes) && nodes.length) {
            return send(res, 200, nodes, corsOrigin);
          }
        }
        return send(res, 200, null, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/layout/save') {
        const { area, nodes } = await parseJson(req);
        if (!area || !Array.isArray(nodes))
          return send(res, 400, 'invalid', corsOrigin);
        // Only admins may rewrite the shared floor layout. Bearer-auth is
        // enforced higher up the stack; we just verify the role here.
        if (auth && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        const problem = floorLayoutProblem(nodes);
        if (problem) {
          return send(
            res,
            400,
            {
              ok: false,
              code: problem.code,
              error: describeFloorLayoutProblem(problem),
            },
            corsOrigin,
          );
        }
        await prisma.syncState.upsert({
          where: { key: globalLayoutKey(String(area)) },
          create: {
            key: globalLayoutKey(String(area)),
            valueJson: { nodes },
          },
          update: { valueJson: { nodes } },
        });
        try {
          broadcastLayoutChanged({ area: String(area) });
        } catch {
          // best-effort
        }
        return send(res, 200, 'ok', corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/layout/merges') {
        const area = String(parsed.query.area || '');
        if (!area) return send(res, 400, 'invalid', corsOrigin);
        const groups = await readTableMerges(area);
        return send(res, 200, groups, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/layout/merges') {
        const { area, groups, base } = await parseJson(req);
        if (!area) return send(res, 400, 'invalid', corsOrigin);
        const next = await writeTableMerges(String(area), groups, base);
        return send(res, 200, next, corsOrigin);
      }

      // Shifts (open userIds) - Local-first: always use local DB
      if (req.method === 'GET' && pathname === '/shifts/open') {
        const rows = await prisma.dayShift.findMany({
          where: { closedAt: null },
        });
        return send(
          res,
          200,
          rows.map((s: any) => s.openedById),
          corsOrigin,
        );
      }

      // Shift: get open shift for a user
      if (req.method === 'GET' && pathname === '/shifts/get-open') {
        const userId = Number(parsed.query.userId || 0);
        if (!userId) return send(res, 400, 'invalid', corsOrigin);
        if (auth && Number(userId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        const open = await prisma.dayShift.findFirst({
          where: { closedAt: null, openedById: userId },
        });
        return send(
          res,
          200,
          open
            ? {
                id: open.id,
                openedAt: open.openedAt.toISOString(),
                closedAt: open.closedAt
                  ? new Date(open.closedAt).toISOString()
                  : null,
                openedById: open.openedById,
                closedById: open.closedById ?? null,
              }
            : null,
          corsOrigin,
        );
      }
      // Shift: clock in
      if (req.method === 'POST' && pathname === '/shifts/clock-in') {
        const { userId } = await parseJson(req);
        if (!userId) return send(res, 400, 'invalid', corsOrigin);
        if (auth && Number(userId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        return withShiftLock(Number(userId), async () => {
          const already = await prisma.dayShift.findFirst({
            where: { closedAt: null, openedById: Number(userId) },
          });
          if (already)
            return send(
              res,
              200,
              {
                id: already.id,
                openedAt: already.openedAt.toISOString(),
                closedAt: null,
                openedById: already.openedById,
                closedById: already.closedById ?? null,
              },
              corsOrigin,
            );
          const settings = await coreServices.readSettings().catch(() => null);
          if (!isClockCaptureEnabled(settings))
            return send(res, 200, null, corsOrigin);

          const lastClosed = await prisma.dayShift.findFirst({
            where: { openedById: Number(userId), closedAt: { not: null } },
            orderBy: { closedAt: 'desc' },
            select: { closedAt: true },
          });
          const reopenAt = shiftReopenBlockedUntil(
            settings,
            lastClosed?.closedAt,
          );
          if (reopenAt) {
            return send(
              res,
              200,
              {
                ok: false,
                code: 'SHIFT_REOPEN_BLOCKED',
                error: 'Shift reopen is blocked until the cooldown ends.',
                reopenAt: reopenAt.toISOString(),
              },
              corsOrigin,
            );
          }

          const created = await prisma.dayShift.create({
            data: { openedById: Number(userId), totalsJson: {} as any } as any,
          });
          return send(
            res,
            200,
            {
              id: created.id,
              openedAt: created.openedAt.toISOString(),
              closedAt: null,
              openedById: created.openedById,
              closedById: created.closedById ?? null,
            },
            corsOrigin,
          );
        });
      }
      // Shift: clock out
      if (req.method === 'POST' && pathname === '/shifts/clock-out') {
        const body = await parseJson(req);
        const { userId } = body || {};
        const force = clockOutForceAllowed(body?.force, auth?.role);
        if (!userId) return send(res, 400, 'invalid', corsOrigin);
        if (auth && Number(userId) !== auth.userId && auth.role !== 'ADMIN')
          return send(res, 403, { error: 'forbidden' }, corsOrigin);
        return withShiftLock(Number(userId), async () => {
          const open = await prisma.dayShift.findFirst({
            where: { closedAt: null, openedById: Number(userId) },
          });
          if (!open) return send(res, 200, null, corsOrigin);

          // Mirror the IPC guard: refuse to clock out while the waiter
          // still owns open tables. Mobile waiters hit this same path, so
          // the same anti-stranding rule must apply or iOS becomes the
          // back door around it.
          if (!force) {
            const openTables: Array<{ area: string; label: string }> = [];
            try {
              const keys = await coreServices.listOpenTables();
              for (const { area, label } of keys) {
                const last = await prisma.ticketLog
                  .findFirst({
                    where: { area, tableLabel: label },
                    orderBy: { id: 'desc' },
                    select: { userId: true },
                  })
                  .catch(() => null);
                if (last && Number(last.userId) === Number(userId)) {
                  openTables.push({ area, label });
                }
              }
            } catch {
              // Best-effort guard — never trap a waiter at work because
              // of a transient lookup failure.
            }
            if (openTables.length > 0) {
              return send(
                res,
                200,
                {
                  ok: false,
                  error: `You still have ${openTables.length} open table${openTables.length === 1 ? '' : 's'}. Close or transfer them before clocking out.`,
                  code: 'OPEN_TABLES_OWNED',
                  openTables,
                },
                corsOrigin,
              );
            }
          }

          // A blind count of the cash held, when the venue asks for one
          // (`@shared/cashCount`). An admin closing a shift skips it.
          const counting =
            !force && cashCountAtClockOut(await coreServices.readSettings());
          const cashCounted = counting
            ? parseCountedCash(body?.cashCounted)
            : null;
          if (counting && cashCounted === null) {
            return send(
              res,
              200,
              {
                ok: false,
                code: CASH_COUNT_REQUIRED,
                error: 'Count the cash you are holding and enter the amount.',
              },
              corsOrigin,
            );
          }
          const closedAt = new Date();
          const updated = await prisma.dayShift.update({
            where: { id: open.id },
            data: { closedAt, closedById: Number(userId) },
          });
          void finalizeShiftAfterClockOut({
            shiftId: updated.id,
            userId: Number(userId),
            openedAt: open.openedAt,
            closedAt,
            cashCounted,
          }).catch((e) =>
            console.warn('[api shifts/clock-out] shift print failed:', e),
          );
          return send(
            res,
            200,
            {
              id: updated.id,
              openedAt: updated.openedAt.toISOString(),
              closedAt: updated.closedAt
                ? new Date(updated.closedAt).toISOString()
                : null,
              openedById: updated.openedById,
              closedById: updated.closedById ?? null,
            },
            corsOrigin,
          );
        });
      }

      // Billing status: tablets poll this after login. Host license is
      // enforced by not starting this API until the till is licensed.
      if (req.method === 'GET' && pathname === '/billing/status') {
        return send(
          res,
          200,
          { status: 'ACTIVE', billingEnabled: false },
          corsOrigin,
        );
      }
      if (
        req.method === 'POST' &&
        pathname === '/admin/billing/create-checkout'
      ) {
        return send(
          res,
          200,
          { error: 'Billing is managed from the desktop Admin window' },
          corsOrigin,
        );
      }
      if (
        req.method === 'POST' &&
        pathname === '/admin/billing/create-portal'
      ) {
        return send(
          res,
          200,
          { error: 'Billing is managed from the desktop Admin window' },
          corsOrigin,
        );
      }

      // Notifications for the signed-in staff member (tablet header bell).
      if (req.method === 'GET' && pathname === '/notifications') {
        if (!auth) return send(res, 401, { error: 'unauthorized' }, corsOrigin);
        const onlyUnread = String(parsed.query.onlyUnread || '') === '1';
        const limit = Math.min(
          500,
          Math.max(1, Number(parsed.query.limit || 100) || 100),
        );
        const rows = await prisma.notification.findMany({
          where: {
            userId: auth.userId,
            ...(onlyUnread ? { readAt: null } : {}),
          },
          orderBy: { id: 'desc' },
          take: limit,
        } as any);
        return send(
          res,
          200,
          rows.map((n: any) => ({
            id: n.id,
            userId: n.userId,
            type: n.type,
            message: n.message,
            readAt: n.readAt ? new Date(n.readAt).toISOString() : null,
            createdAt: new Date(n.createdAt).toISOString(),
          })),
          corsOrigin,
        );
      }
      if (
        req.method === 'POST' &&
        pathname === '/notifications/mark-all-read'
      ) {
        if (!auth) return send(res, 401, { error: 'unauthorized' }, corsOrigin);
        await prisma.notification.updateMany({
          where: { userId: auth.userId, readAt: null },
          data: { readAt: new Date() },
        });
        return send(res, 200, { ok: true }, corsOrigin);
      }

      // Settings: get and update (for browser clients)
      if (req.method === 'GET' && pathname === '/settings') {
        res.setHeader('Cache-Control', 'private, no-cache');
        const base = await coreServices.readSettings();
        const presented = await presentSettingsForClient(
          base as Record<string, any>,
          { includePairingCode: auth?.role === 'ADMIN' },
        );
        const result = withLicenseEdition({
          ...presented,
        } as Record<string, unknown>) as any;
        // Not signed in: only what the sign-in screen paints. Fiscal
        // configuration and printer addresses need a session.
        const signedIn =
          Boolean(auth) ||
          isLoopback(String((req.socket as any)?.remoteAddress || ''));
        return send(
          res,
          200,
          signedIn ? result : bootSettingsForSignIn(result),
          corsOrigin,
        );
      }
      // Offline outbox status (for tablets / browser clients)
      if (req.method === 'GET' && pathname === '/offline/status') {
        const queued = await prisma.printJob
          .count({
            where: { status: { in: ['RETRY', 'QUEUED'] as any } },
          })
          .catch(() => 0);
        return send(res, 200, { queued }, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/settings/update') {
        try {
          const input = await parseJson(req);
          const fiscalWasEnabled = fiscalEnabledOf(
            await coreServices.readSettings(),
          );
          const merged = await coreServices.updateSettings(input);
          await auditFiscalToggle({
            wasEnabled: fiscalWasEnabled,
            settings: merged,
            actorUserId: auth?.userId,
            source: 'lan',
          });
          if (Array.isArray(input?.tableAreas)) {
            await syncTableAreasToDb(input.tableAreas);
          }
          if (
            input?.host &&
            Object.prototype.hasOwnProperty.call(input.host, 'openAtLogin')
          ) {
            applyOpenAtLogin(isOpenAtLoginEnabled(merged));
          }
          const presented = await presentSettingsForClient(
            merged as Record<string, any>,
            { includePairingCode: auth?.role === 'ADMIN' },
          );
          const result = withLicenseEdition({
            ...presented,
          } as Record<string, unknown>) as any;
          try {
            broadcastSettingsChanged(settingsChangeFromHost(merged));
          } catch {
            // tablets still pick this up on the next catchup
          }
          return send(res, 200, result, corsOrigin);
        } catch (e: any) {
          const { settingsSaveErrorStatus } = await import(
            './services/settingsValidation'
          );
          if (settingsSaveErrorStatus(e) === 400) {
            return send(
              res,
              400,
              { ok: false, code: e.code, error: String(e.message) },
              corsOrigin,
            );
          }
          // Report the cause: a bare "failed to update settings" left owners
          // (and us) with nothing to go on.
          console.error('settings update failed', e);
          captureException(e instanceof Error ? e : new Error(String(e)), {
            type: 'lan_api_handler',
            method: req.method,
            path: '/settings/update',
          });
          const reason = String(e?.message || '')
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .pop();
          return send(
            res,
            500,
            {
              error: reason
                ? `failed to update settings: ${reason.slice(0, 200)}`
                : 'failed to update settings',
            },
            corsOrigin,
          );
        }
      }

      // Covers
      if (req.method === 'POST' && pathname === '/covers/save') {
        const { area, label, covers } = await parseJson(req);
        const num = validCoversCount(covers);
        if (!area || !label || num == null)
          return send(res, 400, 'invalid', corsOrigin);
        if (!allowStoreCounterArea(area, res, corsOrigin)) return;
        await prisma.covers.create({
          data: { area: String(area), label: String(label), covers: num },
        });
        await compactCoversForTable(String(area), String(label));
        return send(res, 200, 'ok', corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/covers/last') {
        const area = String(parsed.query.area || '');
        const label = String(parsed.query.label || '');
        if (!area || !label) return send(res, 400, 'invalid', corsOrigin);
        return send(
          res,
          200,
          await currentSittingCovers(area, label),
          corsOrigin,
        );
      }

      // Admin overview and trends
      if (req.method === 'GET' && pathname === '/admin/overview') {
        const todayStart = new Date(new Date().setHours(0, 0, 0, 0));
        const todayEnd = new Date(new Date().setHours(23, 59, 59, 999));
        const [users, openShifts, openTables, sales, lowStockItems] =
          await Promise.all([
            prisma.user.count({ where: { active: true } }),
            prisma.dayShift.count({ where: { closedAt: null } }),
            coreServices.countOpenTables().catch(() => 0),
            fetchPaidSales({ from: todayStart, to: todayEnd }),
            countLowStockMenuItems(prisma),
          ]);
        const settings = await coreServices.readSettings();
        const fiscalVatEnabled = isVatEnabledFromSettings(settings);
        const { revenueNet: revenueTodayNet, revenueVat: revenueTodayVat } =
          sumPaidRevenue(sales, { vatEnabled: fiscalVatEnabled });
        return send(
          res,
          200,
          {
            activeUsers: users,
            openShifts,
            openOrders: openTables,
            lowStockItems,
            queuedPrintJobs: 0,
            lastMenuSync: null,
            lastStaffSync: null,
            printerIp: process.env.PRINTER_IP ?? null,
            appVersion: app.getVersion(),
            revenueTodayNet,
            revenueTodayVat,
            fiscalEnabled: fiscalVatEnabled,
          },
          corsOrigin,
        );
      }
      // Disk, backup and clock warnings about the till (`tillHealth.ts`).
      if (req.method === 'GET' && pathname === '/admin/till-health') {
        const { readTillHealth } = await import('./services/tillHealthRead');
        return send(res, 200, await readTillHealth(), corsOrigin);
      }
      // Remote view: the owner watches the venue from outside the LAN
      // (`services/remoteView.ts`). Pairing happens here, on the LAN.
      if (req.method === 'GET' && pathname === '/admin/remote-view') {
        const rv = await import('./services/remoteView');
        return send(res, 200, await rv.getRemoteViewStatus(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/admin/remote-view/enabled') {
        const rv = await import('./services/remoteView');
        const input = (await parseJson(req)) as { enabled?: unknown };
        const status = await rv.setRemoteViewEnabled(input?.enabled === true, {
          userId: auth?.userId ?? null,
          name: null,
        });
        return send(res, 200, status, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/admin/remote-view/pair') {
        const rv = await import('./services/remoteView');
        const input = (await parseJson(req)) as { deviceName?: unknown };
        const actor = auth?.userId
          ? await prisma.user
              .findUnique({
                where: { id: auth.userId },
                select: { displayName: true },
              })
              .catch(() => null)
          : null;
        const result = await rv.pairRemoteDevice({
          deviceName: String(input?.deviceName ?? ''),
          actorUserId: auth?.userId ?? null,
          actorName: actor?.displayName ?? null,
        });
        return send(res, result.ok ? 200 : 400, result, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/admin/remote-view/revoke') {
        const rv = await import('./services/remoteView');
        const input = (await parseJson(req)) as { deviceId?: unknown };
        const status = await rv.revokeRemoteDevice(
          String(input?.deviceId ?? ''),
          auth?.userId ?? null,
        );
        return send(res, 200, status, corsOrigin);
      }
      // The newest part of the till's log file, for support (`appLog.ts`).
      // Secrets are masked when each line is written.
      if (req.method === 'GET' && pathname === '/admin/till-log') {
        const tail = appLogTail(TILL_LOG_DOWNLOAD_BYTES);
        if (!tail) {
          return send(
            res,
            404,
            { ok: false, error: 'This till is not keeping a log file.' },
            corsOrigin,
          );
        }
        logSecurityEvent('till_log_downloaded', {
          userId: auth?.userId ?? null,
        });
        return send(
          res,
          200,
          { ok: true, name: tail.name, text: tail.text },
          corsOrigin,
        );
      }
      // Voids, discounts and corrections, kept for good (`billEvents.ts`).
      if (req.method === 'GET' && pathname === '/admin/bill-events') {
        const q = parsed.query as Record<string, unknown>;
        const one = (v: unknown) => String(Array.isArray(v) ? v[0] : (v ?? ''));
        const rows = await listBillEvents({
          from: one(q.from) ? new Date(one(q.from)) : null,
          to: one(q.to) ? new Date(one(q.to)) : null,
          kinds: one(q.kinds) ? one(q.kinds).split(',') : null,
          actorUserId: Number(one(q.actorUserId)) || null,
          limit: Number(one(q.limit)) || undefined,
          beforeId: Number(one(q.beforeId)) || null,
        });
        return send(res, 200, rows, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/admin/sales-trends') {
        const range = (parsed.query.range as string) || 'daily';
        const trendRange =
          range === 'weekly' || range === 'monthly' ? range : 'daily';
        const buckets = buildSalesTrendBuckets(trendRange);
        const sales = await fetchPaidSales({
          from: buckets[0].from,
          to: buckets[buckets.length - 1].to,
        });
        return send(
          res,
          200,
          { range: trendRange, points: fillTrendPoints(sales, buckets) },
          corsOrigin,
        );
      }
      if (req.method === 'GET' && pathname === '/admin/users') {
        const users = await prisma.user.findMany({ orderBy: { id: 'asc' } });
        return send(res, 200, users.map(lanStaffDto), corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/admin/shifts') {
        const where: any = {};
        const start = parseOptionalIsoDate(parsed.query.startIso, 'startIso');
        const end = parseOptionalIsoDate(parsed.query.endIso, 'endIso');
        if (!start.ok || !end.ok) {
          const error = !start.ok ? start.error : !end.ok ? end.error : '';
          return send(res, 400, { error }, corsOrigin);
        }
        if (start.date || end.date) {
          where.openedAt = {};
          if (start.date) where.openedAt.gte = start.date;
          if (end.date) where.openedAt.lte = end.date;
        }
        const rows = await prisma.dayShift
          .findMany({
            where,
            orderBy: { openedAt: 'desc' },
            include: { openedBy: true, closedBy: true },
          } as any)
          .catch(() => []);
        return send(
          res,
          200,
          rows.map((r: any) => {
            const end = r.closedAt ? new Date(r.closedAt) : new Date();
            const start = new Date(r.openedAt);
            const durationMs = Math.max(0, end.getTime() - start.getTime());
            const durationHours = Math.round((durationMs / 36e5) * 100) / 100;
            return {
              id: r.id,
              userId: r.openedById,
              userName: r.openedBy?.displayName ?? `#${r.openedById}`,
              openedAt: r.openedAt.toISOString(),
              closedAt: r.closedAt ? new Date(r.closedAt).toISOString() : null,
              durationHours,
              isOpen: !r.closedAt,
            };
          }),
          corsOrigin,
        );
      }
      // Admin app (LAN): void or correct a settled sale. Same rule as the
      // till's `admin:correctSale`: an ADMIN session for the screen, plus a
      // fresh admin PIN approval for the write.
      if (req.method === 'POST' && pathname === '/admin/print-fiscal-receipt') {
        // Admin only (`lanPolicy.ts`).
        const body = await parseJson(req);
        const result = await printFiscalReceiptForSale(Number(body?.orderId));
        if (result.ok) {
          logSecurityEvent('fiscal_receipt_reprinted', {
            orderId: Number(body?.orderId),
            userId: auth?.userId ?? null,
          });
        }
        return send(res, 200, result, corsOrigin);
      }
      // Z report: the end-of-day close (admins; `services/zReport.ts`).
      if (req.method === 'POST' && pathname === '/admin/z-report') {
        const { issueZReport } = await import('./services/zReport');
        const zBody = (await parseJson(req).catch(() => null)) || {};
        let r: Awaited<ReturnType<typeof issueZReport>>;
        try {
          r = await issueZReport({
            actorUserId: auth?.userId ?? null,
            confirmEmpty: (zBody as any)?.confirmEmpty === true,
          });
        } catch (e: any) {
          // Nothing was numbered or kept (`zReport.ts`); say why.
          return send(
            res,
            500,
            {
              ok: false,
              code: String(e?.code || 'Z_FAILED'),
              error: String(e?.message || e),
            },
            corsOrigin,
          );
        }
        if ('empty' in r) {
          return send(
            res,
            409,
            {
              ok: false,
              code: 'Z_EMPTY',
              from: r.from,
              lastNumber: r.lastNumber,
            },
            corsOrigin,
          );
        }
        logSecurityEvent('z_report_issued', {
          number: r.report.number,
          userId: auth?.userId ?? null,
        });
        return send(res, 200, { ok: true, ...r }, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/admin/z-reports') {
        const { listZReports } = await import('./services/zReport');
        return send(res, 200, await listZReports(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/admin/z-report/reprint') {
        const body = (await parseJson(req)) || {};
        const { reprintZReport } = await import('./services/zReport');
        return send(
          res,
          200,
          await reprintZReport(Number(body?.number)),
          corsOrigin,
        );
      }
      if (req.method === 'POST' && pathname === '/admin/correct-sale') {
        const body = await parseJson(req);
        const kind = String(body?.kind || '').toUpperCase();
        if (kind !== 'CANCEL' && kind !== 'CORRECTIVE') {
          return send(
            res,
            200,
            { ok: false, error: 'invalid-kind' },
            corsOrigin,
          );
        }
        const aid = Number(body?.approvedByAdminId) || 0;
        const tok = String(body?.approvedByAdminToken || '').trim();
        if (
          !(await claimLanApproval(
            secret,
            tok,
            aid,
            approvalScope('CORRECT_SALE', Number(body?.orderId), kind),
            String(body?.idempotencyKey || ''),
            { anyKeyInScope: true },
          ))
        ) {
          return send(
            res,
            200,
            { ok: false, error: 'approval-required' },
            corsOrigin,
          );
        }
        const approver = await prisma.user
          .findUnique({ where: { id: aid } })
          .catch(() => null);
        if (
          !approver ||
          (approver as any).active === false ||
          String((approver as any).role || '').toUpperCase() !== 'ADMIN'
        ) {
          return send(
            res,
            200,
            { ok: false, error: 'approval-required' },
            corsOrigin,
          );
        }
        const itemIds = Array.isArray(body?.itemIds)
          ? body.itemIds
              .map((id: unknown) => Number(id))
              .filter(Number.isFinite)
          : undefined;
        const result = await applySaleCorrection({
          orderId: Number(body?.orderId),
          kind: kind as 'CANCEL' | 'CORRECTIVE',
          itemIds,
          reason: String(body?.reason || ''),
          actorUserId: auth?.userId ?? aid,
          approvedById: aid,
          restockStore: storePlanBlocksTables(),
          idempotencyKey: String(body?.idempotencyKey || '') || null,
        });
        // Already reversed by another request: 409, not 200 `{ ok: false }`.
        const status = saleCorrectionHttpStatus(result);
        return send(
          res,
          status,
          status === 409
            ? { ...result, code: 'ALREADY_CORRECTED', permanent: true }
            : result,
          corsOrigin,
        );
      }
      if (req.method === 'POST' && pathname === '/admin/erase-tickets') {
        const body = await parseJson(req);
        if (!eraseTicketsConfirmMatches(body?.confirm)) {
          return send(
            res,
            200,
            { ok: false, error: 'confirm-required' },
            corsOrigin,
          );
        }
        const result = await eraseAllTicketsAfterBackup(createDbBackupNow);
        if (result.ok) {
          logSecurityEvent('tickets_erased', {
            userId: auth?.userId,
            ticketLogs: result.ticketLogs,
            orders: result.orders,
            backupFile: result.backupFile,
          });
        }
        return send(res, 200, result, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/admin/ticket-counts') {
        const rows = await listAdminTicketCounts({
          startIso: parsed.query.startIso
            ? String(parsed.query.startIso)
            : undefined,
          endIso: parsed.query.endIso ? String(parsed.query.endIso) : undefined,
        });
        return send(res, 200, rows, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/admin/tickets-by-user') {
        const rows = await listAdminTicketsByUser({
          userId: Number(parsed.query.userId),
          startIso: parsed.query.startIso
            ? String(parsed.query.startIso)
            : undefined,
          endIso: parsed.query.endIso ? String(parsed.query.endIso) : undefined,
        });
        return send(res, 200, rows, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/admin/top-selling-today') {
        const start = new Date(new Date().setHours(0, 0, 0, 0));
        const end = new Date(new Date().setHours(23, 59, 59, 999));
        const sales = await fetchPaidSales({ from: start, to: end });
        return send(res, 200, topSellingFromSales(sales), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/admin/review') {
        try {
          const input = await parseJson(req);
          const data = await getAdminReview(input);
          return send(res, 200, data, corsOrigin);
        } catch (e: any) {
          return send(
            res,
            400,
            { error: String(e?.message || e || 'review failed') },
            corsOrigin,
          );
        }
      }
      if (req.method === 'GET' && pathname === '/admin/updates/status') {
        return send(res, 200, getHostUpdateStatus(), corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/admin/updates/check') {
        const result = await checkHostAndClients();
        return send(res, 200, result, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/admin/updates/download') {
        const result = await downloadHostAndClients();
        return send(res, 200, result, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/admin/updates/install') {
        const result = await installHostAndClients();
        return send(res, 200, result, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/auth/create-user') {
        try {
          const input = CreateUserInputSchema.parse(await parseJson(req));
          if (input.pin) {
            const pinValidation = validatePin(input.pin, true, input.role);
            if (!pinValidation.valid) {
              return send(
                res,
                400,
                { error: pinValidation.error || 'Invalid PIN format' },
                corsOrigin,
              );
            }
          }
          const sanitizedDisplayName = sanitizeString(input.displayName, 80);
          if (!sanitizedDisplayName) {
            return send(
              res,
              400,
              { error: 'Display name is required' },
              corsOrigin,
            );
          }
          const userCount = await prisma.user.count().catch(() => 0);
          const createAuth = authorizeCreateUser({
            userCount,
            sessionRole: auth?.role,
            requestedRole: input.role,
          });
          if (!createAuth.allow) {
            return send(res, 403, { error: 'forbidden' }, corsOrigin);
          }
          assertStaffRoleAllowed(input.role);
          const pinHash = await bcrypt.hash(normalizePin(input.pin), 10);
          const salary = salaryWriteData(
            input.salaryAmount ?? null,
            input.salaryPeriod ?? null,
          );
          const created = await prisma.user.create({
            data: {
              displayName: sanitizedDisplayName,
              role: input.role,
              pinHash,
              active: input.active ?? true,
              salaryAmount: salary.salaryAmount,
              salaryPeriod: salary.salaryPeriod,
            },
          });
          broadcastUsersChanged({ kind: 'created', id: created.id });
          return send(res, 200, lanStaffDto(created), corsOrigin);
        } catch (e: any) {
          const status = Number(e?.statusCode) === 403 ? 403 : 400;
          return send(
            res,
            status,
            { error: String(e?.message || e || 'create failed') },
            corsOrigin,
          );
        }
      }
      if (req.method === 'POST' && pathname === '/auth/update-user') {
        try {
          const input = UpdateUserInputSchema.parse(await parseJson(req));
          if (input.pin || input.role) {
            const current = await prisma.user
              .findUnique({ where: { id: input.id }, select: { role: true } })
              .catch(() => null);
            const pinValidation = validatePinUpdate({
              pin: input.pin,
              currentRole: current?.role,
              nextRole: input.role,
            });
            if (!pinValidation.valid) {
              return send(
                res,
                400,
                { error: pinValidation.error || 'Invalid PIN format' },
                corsOrigin,
              );
            }
          }
          const sanitizedInput: any = { ...input };
          if (input.displayName) {
            const sanitized = sanitizeString(input.displayName, 80);
            if (!sanitized) {
              return send(
                res,
                400,
                { error: 'Display name cannot be empty' },
                corsOrigin,
              );
            }
            sanitizedInput.displayName = sanitized;
          }
          if (sanitizedInput.role) assertStaffRoleAllowed(sanitizedInput.role);
          if (
            await wouldRemoveLastActiveAdmin(input.id, {
              active: sanitizedInput.active,
              role: sanitizedInput.role,
            })
          ) {
            return send(res, 400, { error: LAST_ADMIN_ERROR }, corsOrigin);
          }
          let pinHash: string | undefined;
          if (sanitizedInput.pin)
            pinHash = await bcrypt.hash(normalizePin(sanitizedInput.pin), 10);
          const salaryPatch =
            input.salaryAmount !== undefined || input.salaryPeriod !== undefined
              ? salaryWriteData(
                  input.salaryAmount ?? null,
                  input.salaryPeriod ?? null,
                )
              : null;
          const updated = await prisma.user.update({
            where: { id: input.id },
            data: {
              ...(sanitizedInput.displayName
                ? { displayName: sanitizedInput.displayName }
                : {}),
              ...(sanitizedInput.role ? { role: sanitizedInput.role } : {}),
              ...(typeof sanitizedInput.active === 'boolean'
                ? { active: sanitizedInput.active }
                : {}),
              ...(pinHash ? { pinHash } : {}),
              ...(salaryPatch
                ? {
                    salaryAmount: salaryPatch.salaryAmount,
                    salaryPeriod: salaryPatch.salaryPeriod,
                  }
                : {}),
            },
          });
          if (
            sanitizedInput.active === false ||
            sanitizedInput.role ||
            Boolean(pinHash)
          ) {
            await revokeSessionsForUser(input.id);
          }
          broadcastUsersChanged({ kind: 'updated', id: updated.id });
          return send(res, 200, lanStaffDto(updated), corsOrigin);
        } catch (e: any) {
          const status = Number(e?.statusCode) === 403 ? 403 : 400;
          return send(
            res,
            status,
            { error: String(e?.message || e || 'update failed') },
            corsOrigin,
          );
        }
      }
      if (req.method === 'POST' && pathname === '/auth/delete-user') {
        try {
          const input = DeleteUserInputSchema.parse(await parseJson(req));
          const id = Number(input.id);
          if (!id) {
            return send(res, 400, { error: 'invalid user id' }, corsOrigin);
          }
          if (!input.hard) {
            if (await wouldRemoveLastActiveAdmin(id, { active: false })) {
              return send(res, 400, { error: LAST_ADMIN_ERROR }, corsOrigin);
            }
            await prisma.user.update({
              where: { id },
              data: { active: false },
            });
            await revokeSessionsForUser(id);
            broadcastUsersChanged({ kind: 'updated', id });
            return send(res, 200, true, corsOrigin);
          }
          const user = await prisma.user.findUnique({ where: { id } });
          if (!user) return send(res, 200, true, corsOrigin);
          if (user.role === 'ADMIN' && user.active) {
            const otherActiveAdmins = await prisma.user.count({
              where: {
                role: 'ADMIN' as any,
                active: true,
                id: { not: id },
              } as any,
            });
            if (otherActiveAdmins <= 0) {
              return send(
                res,
                400,
                { error: 'cannot delete the last active admin' },
                corsOrigin,
              );
            }
          }
          const [
            orders,
            tickets,
            notifications,
            shiftsOpened,
            shiftsClosed,
            reqMade,
            reqOwned,
          ] = await Promise.all([
            prisma.order.count({ where: { userId: id } }),
            prisma.ticketLog.count({ where: { userId: id } }),
            prisma.notification.count({ where: { userId: id } }),
            prisma.dayShift.count({ where: { openedById: id } }),
            prisma.dayShift.count({ where: { closedById: id } }),
            prisma.ticketRequest.count({ where: { requesterId: id } }),
            prisma.ticketRequest.count({ where: { ownerId: id } }),
          ]);
          const total =
            orders +
            tickets +
            notifications +
            shiftsOpened +
            shiftsClosed +
            reqMade +
            reqOwned;
          if (total > 0) {
            return send(
              res,
              400,
              { error: 'user has history; disable instead of deleting' },
              corsOrigin,
            );
          }
          await prisma.user.delete({ where: { id } });
          await revokeSessionsForUser(id);
          broadcastUsersChanged({ kind: 'deleted', id });
          return send(res, 200, true, corsOrigin);
        } catch (e: any) {
          return send(
            res,
            400,
            { error: String(e?.message || e || 'delete failed') },
            corsOrigin,
          );
        }
      }

      // Waiter-facing reports (per-user)
      if (req.method === 'GET' && pathname === '/reports/my/overview') {
        const start = new Date(new Date().setHours(0, 0, 0, 0));
        const end = new Date();
        const settings = await coreServices.readSettings();
        const fiscalVatEnabled = isVatEnabledFromSettings(settings);
        const sales = await fetchServedSales({
          from: start,
          to: end,
          userId: auth!.userId,
        });
        const { revenueNet: revenueTodayNet, revenueVat: revenueTodayVat } =
          sumPaidRevenue(sales, { vatEnabled: fiscalVatEnabled });
        const openList = await coreServices.listOpenTables().catch(() => []);
        const latestMatches = await Promise.all(
          openList.map(async ({ area, label }) => {
            const last = await prisma.ticketLog
              .findFirst({
                where: { area, tableLabel: label },
                orderBy: { id: 'desc' },
              })
              .catch(() => null);
            return Boolean(
              last && Number(last.userId) === Number(auth!.userId),
            );
          }),
        );
        const openOrders = latestMatches.filter(Boolean).length;
        return send(
          res,
          200,
          {
            revenueTodayNet,
            revenueTodayVat,
            openOrders,
            fiscalEnabled: fiscalVatEnabled,
          },
          corsOrigin,
        );
      }

      if (
        req.method === 'GET' &&
        pathname === '/reports/my/top-selling-today'
      ) {
        const start = new Date(new Date().setHours(0, 0, 0, 0));
        const end = new Date(new Date().setHours(23, 59, 59, 999));
        const sales = await fetchServedSales({
          from: start,
          to: end,
          userId: auth!.userId,
        });
        return send(res, 200, topSellingFromSales(sales), corsOrigin);
      }

      if (req.method === 'GET' && pathname === '/reports/my/sales-trends') {
        const range = (parsed.query.range as string) || 'daily';
        const trendRange =
          range === 'weekly' || range === 'monthly' ? range : 'daily';
        const buckets = buildSalesTrendBuckets(trendRange);
        const sales = await fetchServedSales({
          from: buckets[0].from,
          to: buckets[buckets.length - 1].to,
          userId: auth!.userId,
        });
        return send(
          res,
          200,
          { range: trendRange, points: fillTrendPoints(sales, buckets) },
          corsOrigin,
        );
      }

      if (req.method === 'GET' && pathname === '/reports/my/active-tickets') {
        if (!auth) return send(res, 401, { error: 'unauthorized' }, corsOrigin);
        const tickets = await listMyActiveTickets(auth.userId);
        return send(res, 200, tickets, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/reports/my/paid-tickets') {
        if (!auth) return send(res, 401, { error: 'unauthorized' }, corsOrigin);
        const tickets = await listMyPaidTickets(
          auth.userId,
          String(parsed.query.q || ''),
          Number(parsed.query.limit || 40),
        );
        return send(res, 200, tickets, corsOrigin);
      }
      if (req.method === 'GET' && pathname === '/reports/my/voided-tickets') {
        if (!auth) return send(res, 401, { error: 'unauthorized' }, corsOrigin);
        const tickets = await listMyVoidedTickets(
          auth.userId,
          Number(parsed.query.limit || 40),
        );
        return send(res, 200, tickets, corsOrigin);
      }
      if (
        req.method === 'POST' &&
        pathname === '/reports/my/print-day-summary'
      ) {
        if (!auth) return send(res, 401, { error: 'unauthorized' }, corsOrigin);
        const result = await printMyDaySummary(auth.userId);
        return send(
          res,
          result.ok ? 200 : 502,
          { ok: result.ok, error: result.error },
          corsOrigin,
        );
      }

      // ----- Reservations (mobile / LAN HOST + ADMIN clients) -----
      // The reservations service throws errors with `statusCode` properties,
      // which the catch-all handler below already maps to the right HTTP code.
      // Auth is already enforced above (these are not in `publicPaths`), and
      // each service call additionally re-checks role from the local DB.
      if (
        pathname.startsWith('/reservations') &&
        storePlanBlocksReservations()
      ) {
        return send(
          res,
          403,
          { error: 'Reservations are not available on the Store plan.' },
          corsOrigin,
        );
      }
      const reservationActorId = Number(auth?.userId || 0);

      if (req.method === 'GET' && pathname === '/reservations') {
        const dateIso = parsed.query.dateIso
          ? String(parsed.query.dateIso)
          : '';
        const area = parsed.query.area ? String(parsed.query.area) : undefined;
        // Listing isn't a mutation, but we still gate on host/admin so an
        // arbitrary tablet token can't read the reservations book.
        await reservationsService.assertHostOrAdmin(reservationActorId);
        const list = await reservationsService.listReservationsForDay({
          dateIso,
          area,
        });
        return send(res, 200, list, corsOrigin);
      }

      if (req.method === 'GET' && pathname === '/reservations/counts') {
        const startIso = parsed.query.startIso
          ? String(parsed.query.startIso)
          : '';
        const endIso = parsed.query.endIso ? String(parsed.query.endIso) : '';
        await reservationsService.assertHostOrAdmin(reservationActorId);
        const counts = await reservationsService.listReservationCounts({
          startIso,
          endIso,
        });
        return send(res, 200, counts, corsOrigin);
      }

      if (req.method === 'GET' && pathname === '/reservations/merges') {
        const area = String(parsed.query.area || '');
        if (!area) return send(res, 400, 'invalid', corsOrigin);
        const groups = await readTableMerges(area);
        return send(res, 200, groups, corsOrigin);
      }
      if (req.method === 'POST' && pathname === '/reservations/merges') {
        const { area, groups, base } = await parseJson(req);
        if (!area) return send(res, 400, 'invalid', corsOrigin);
        console.info('[lan] save table merges', {
          area: String(area),
          role: auth?.role ?? null,
          userId: auth?.userId ?? null,
          groups: Array.isArray(groups) ? groups.length : 0,
        });
        const next = await writeTableMerges(String(area), groups, base);
        return send(res, 200, next, corsOrigin);
      }

      if (req.method === 'POST' && pathname === '/reservations') {
        const body = await parseJson(req);
        // The HTTP caller is the actor; ignore any client-supplied id so a
        // tablet can't impersonate another user when creating reservations.
        const created = await reservationsService.createReservation({
          ...(body || {}),
          createdById: reservationActorId,
        });
        return send(res, 200, created, corsOrigin);
      }

      if (req.method === 'POST' && pathname === '/reservations/update') {
        const body = await parseJson(req);
        const updated = await reservationsService.updateReservation({
          ...(body || {}),
          actorId: reservationActorId,
        });
        return send(res, 200, updated, corsOrigin);
      }

      if (req.method === 'POST' && pathname === '/reservations/set-status') {
        const body = await parseJson(req);
        const updated = await reservationsService.setReservationStatus({
          id: Number((body || {}).id || 0),
          status: String((body || {}).status || ''),
          actorId: reservationActorId,
        });
        return send(res, 200, updated, corsOrigin);
      }

      if (req.method === 'POST' && pathname === '/reservations/delete') {
        const body = await parseJson(req);
        const ok = await reservationsService.deleteReservation({
          id: Number((body || {}).id || 0),
          actorId: reservationActorId,
        });
        return send(res, 200, { ok }, corsOrigin);
      }

      // Fallback
      return send(res, 404, 'not found', corsOrigin);
    } catch (e: any) {
      // A reply already started (a stream) cannot be replaced.
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // ignore
        }
        return;
      }
      const code = Number(e?.statusCode || 0);
      // Neither can succeed on retry; `permanent` stops the phone's queue.
      if (code === 413) {
        return send(
          res,
          413,
          {
            ok: false,
            code: 'PAYLOAD_TOO_LARGE',
            error: 'This request is too large for the till.',
            permanent: true,
          },
          corsOrigin,
        );
      }
      if (code === 400) {
        return send(
          res,
          400,
          {
            ok: false,
            code: 'INVALID_REQUEST',
            error: 'The till could not read this request.',
            permanent: true,
          },
          corsOrigin,
        );
      }
      // Another request held this table past the lock wait (e.g. a payment
      // waiting on a printer). Retryable: not `permanent`, so the tablet
      // queues it and the replay is deduped by its idempotency key.
      if (e?.code === 'TABLE_BUSY') {
        return send(
          res,
          409,
          {
            ok: false,
            code: 'TABLE_BUSY',
            error: 'This table is busy. Try again in a moment.',
          },
          corsOrigin,
        );
      }
      // Service-level errors (e.g. reservations service) attach `statusCode`
      // so we can map them to the right HTTP status without leaking internals.
      if (code === 401 || code === 403 || code === 404 || code === 409) {
        const message = String(e?.message || 'error');
        const errCode = String(e?.code || '');
        return send(
          res,
          code,
          { error: message, code: errCode || undefined },
          corsOrigin,
        );
      }
      // The ledger is busy or stalled: retryable, in words staff can read;
      // never the ORM's text (`@shared/staffError`).
      if (isDatabaseError(e)) {
        noteDatabaseBusy();
        console.error('API error (database busy)', e);
        const pay = String(req.url || '').startsWith('/print/ticket');
        const message = pay ? TILL_BUSY_MESSAGE : TILL_BUSY_MESSAGE_GENERIC;
        return send(
          res,
          503,
          { ok: false, code: TILL_BUSY, error: message, message },
          corsOrigin,
        );
      }
      console.error('API error', e);
      // These are the failures LAN clients (waiter tablets, KDS, Admin
      // companion apps) actually hit — the main-process equivalent of an
      // IPC handler throwing. Unlike the 4xx branches above (expected,
      // business-rule outcomes), anything landing here is unexpected and
      // must reach Sentry the same way a desktop-window error would.
      captureException(e instanceof Error ? e : new Error(String(e)), {
        type: 'lan_api_handler',
        method: req.method,
        path: String(req.url || '').split('?')[0],
      });
      return send(res, 500, 'error', corsOrigin);
    }
  };

  const server = http.createServer(handler);
  server.on('error', (err: any) => {
    const code = String(err?.code || '');
    if (code === 'EADDRINUSE') {
      console.warn(
        `HTTP API port already in use: http://${bindHost}:${httpPort} (another POS instance may be running).`,
      );
      return;
    }
    console.error('HTTP API server error', err);
  });
  server.listen(httpPort, bindHost, () => {
    console.log(`HTTP API listening on http://${bindHost}:${httpPort}`);
    try {
      const lan = listLanIpv4Addresses().filter(
        (ip) => !ip.startsWith('169.254.'),
      );
      if (lan.length) {
        console.log(
          `Waiter tablets: same Wi-Fi, then scan or type ${lan
            .map((ip) => `${ip}:${httpPort}`)
            .join(', ')}`,
        );
      }
    } catch {
      // ignore
    }
  });

  // HTTPS with the till's own certificate (`lanTls.ts`): made on first
  // start, so no operator has to install one. Plain HTTP above keeps
  // answering until every device has moved over.
  let httpsServer: https.Server | null = null;
  setActiveLanTls(null);
  try {
    const tls = await ensureTlsMaterial(tlsCertDir(), {
      dns: [os.hostname(), `${os.hostname()}.local`],
      ips: listLanIpv4Addresses().filter((ip) => !ip.startsWith('169.254.')),
    });
    if (tls.source !== 'existing') {
      console.log(
        `[tls] ${tls.source === 'created' ? 'Created' : 'Renewed'} the till certificate (valid until ${tls.notAfter.toISOString().slice(0, 10)}).`,
      );
    } else if (tls.notAfter.getTime() < Date.now()) {
      console.warn(
        `[tls] The certificate installed in ${tlsCertDir()} expired on ${tls.notAfter.toISOString().slice(0, 10)}; it is still used because the till did not create it.`,
      );
    }
    const serving = https.createServer(
      { key: tls.key, cert: tls.cert, minVersion: 'TLSv1.2' },
      handler,
    );
    httpsServer = serving;
    // Wait until it is listening (or has failed to), so discovery
    // started after this call already knows the HTTPS port and pin.
    await new Promise<void>((resolve) => {
      serving.on('error', (err: any) => {
        setActiveLanTls(null);
        const code = String(err?.code || '');
        if (code === 'EADDRINUSE') {
          console.warn(
            `HTTPS API port already in use: https://${bindHost}:${httpsPort} (another POS instance may be running).`,
          );
        } else {
          console.error('HTTPS API server error', err);
        }
        resolve();
      });
      serving.listen(httpsPort, bindHost, () => {
        // Only now: a client is told about HTTPS once it is really there.
        setActiveLanTls({ port: httpsPort, pin: tls.pin });
        console.log(`HTTPS API listening on https://${bindHost}:${httpsPort}`);
        resolve();
      });
    });
  } catch (e) {
    console.error('[tls] HTTPS API not started:', e);
    captureException(e instanceof Error ? e : new Error(String(e)), {
      context: 'lanTls',
    });
  }

  return { http: server, https: httpsServer };
}
