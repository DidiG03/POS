import { app, BrowserWindow, shell } from 'electron';
import {
  attachWindowRecovery,
  installOsResumeRecovery,
} from './services/windowRecovery';
import {
  allowNextQuit,
  applyOpenAtLogin,
  attachMainWindowHideOnClose,
  claimSingleInstance,
  configureHostRuntime,
  destroyHostTray,
  isBackgroundHostEnabled,
  isOpenAtLoginEnabled,
  isQuitConfirmed,
  promptQuitDialog,
  setupHostTray,
  shouldStartHidden,
  showMainWindow,
} from './services/hostRuntime';
import { join, dirname, resolve as resolvePath, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import dotenv from 'dotenv';
// Initialize Sentry early (before other imports that might throw)
import {
  setCrashReportGate,
  initSentry,
  setSentryUser,
  captureException,
  addBreadcrumb,
} from './services/sentry';
initSentry();
import { resolveHostIntent } from '@shared/tableIntent';
import { setTableOpenGuarded } from './services/tableClose';
import {
  parsePaymentApprovalPurpose,
  paymentApprovalFingerprint,
  purposeAllowsPayment,
} from '@shared/approvalPurpose';
import {
  resolveDeviceReprint,
  stripClientFiscalMeta,
} from './services/receiptReprint';
import {
  startReservationRetentionLoop,
  stopReservationRetentionLoop,
} from './services/reservationRetention';
import { coreServices, peekCachedSettings } from './services/core';
import { verifyManagerPin } from './services/managerPin';
import { checkPaymentApproval } from './services/paymentApproval';
import { checkPaymentLines } from './services/paymentLines';
import { noticeShortPin } from './services/shortPinNotice';
import { crashReportsAllowed } from '@shared/crashReportScrub';
import { INVALID_SPLIT, normalizePaymentSplit } from '@shared/paymentSplits';
import { checkCashLimit, preparePaymentAnswer } from '@shared/cashLimit';
import { INVALID_TIP, normalizeTip } from '@shared/tips';
import { withCashTender } from '@shared/cashTender';
import { noteDatabaseBusy } from './services/dbBusy';
import {
  isDatabaseError,
  staffSafeMessage,
  TILL_BUSY,
  TILL_BUSY_MESSAGE,
} from '@shared/staffError';
import {
  CASH_COUNT_REQUIRED,
  cashCountAtClockOut,
  parseCountedCash,
} from '@shared/cashCount';
import {
  startTillHealthChecks,
  stopTillHealthChecks,
} from './services/tillHealthRead';
import { stampPaymentForSession } from './services/paymentStamp';
import {
  billEventLines,
  billEventLinesAmount,
  listBillEvents,
  recordBillEvent,
} from './services/billEvents';
import { parseOptionalIsoDate } from './services/lanRequestGuards';
import { repairLocalSchema } from './services/localSchemaRepair';
import { syncTableAreasToDb } from './services/tableAreasSync';
import { presentSettingsForClient } from './services/settingsPresent';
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
  saveBackupTo,
} from './services/dbBackups';
import {
  listFiscalReviewsForAdmin,
  resolveFiscalReviewForAdmin,
} from './services/fiscalReviews';
import * as reservationsService from './services/reservations';
import {
  broadcastReservationsChanged,
  broadcastTicketsChanged,
  broadcastLayoutChanged,
  broadcastSettingsChanged,
  broadcastUsersChanged,
  broadcastPrinterEvent as broadcastPrinterEventEverywhere,
} from './services/realtime';
import { readTableMerges, writeTableMerges } from './services/tableMerges';
import { planTicketVoid } from '@shared/voidPaid';
import {
  claimApprovalFor,
  isApprovalValidFor,
  verifyApprovalToken,
  issueApprovalToken,
} from './services/approvalTokens';
import { actorIdentityAllows, resolveActorUserId } from './services/ipcActor';
import {
  approvalScope,
  releaseApprovalUse,
  voidLineIdentity,
} from './services/approvalUse';
import { clockOutForceAllowed, withShiftLock } from './services/shiftClock';
import { validCoversCount } from '@shared/coversCount';
import {
  LAST_ADMIN_ERROR,
  wouldRemoveLastActiveAdmin,
} from './services/lastAdmin';
import { isVatEnabledFromSettings } from '@shared/vatFromFiscal';
import {
  LoginWithPinInputSchema,
  CreateUserInputSchema,
  UpdateUserInputSchema,
  DeleteUserInputSchema,
  SetPrinterInputSchema,
  CreateMenuCategoryInputSchema,
  UpdateMenuCategoryInputSchema,
  TransferTableInputSchema,
} from '@shared/ipc';
import { categoryIconOrNull } from '@shared/categoryIcon';
import { salaryFromUser, salaryWriteData } from '@shared/staffSalary';
import { isClockCaptureEnabled } from '@shared/clockCapture';
import { shiftReopenBlockedUntil } from '@shared/shiftReopen';
import { settingsChangeFromHost } from '@shared/settingsChange';
import {
  activateKey,
  activateSession,
  assertDiningFloorEnabled,
  assertKdsEnabled,
  assertReservationsEnabled,
  assertStaffRoleAllowed,
  assertStoreCounterAllowed,
  createCheckout,
  createPortalSession,
  getBillingPlans,
  getLicenseStatus,
  isLicenseRequired,
  registerLicenseProtocol,
  restoreByEmail,
  sessionIdFromProtocolUrl,
  setUnpackagedDevEdition,
  storePlanBlocksKds,
  storePlanBlocksReservations,
  storePlanBlocksTables,
  withLicenseEdition,
} from './services/license';
import { licenseStatusForRenderer } from './services/licenseStatus';
import { publicStripeHostedUrl } from './services/stripeOpenUrl';
import {
  setupAutoUpdater,
  updaterHandlers,
  registerUpdateListener,
  cleanup as cleanupUpdater,
} from './updater';
import {
  checkForUpdatesFromMenu,
  setMenuBackupSaver,
  setupAppMenu,
} from './services/appMenu';
import {
  cleanupSenderRateLimits,
  logSecurityEvent,
  sanitizeString,
  validatePin,
  validatePinUpdate,
  sanitizeNumber,
  getSecurityLog,
  setSecurityEventSink,
} from './services/security';
import { createSecurityEventStore } from './services/securityEventStore';
import { activeLanTls } from './services/lanTls';
import {
  VOID_ITEM_PREFIX,
  VOID_TICKET_PREFIX,
  checkPaymentForAlerts,
  checkVoidForAlerts,
} from './services/fraudAlerts';
import { normalizePin } from '@shared/staffPin';
import { IpcAuthorizationError, ipcHandle } from './services/ipcGuard';
import { authorizeCreateUser } from './services/createUserAuth';
import {
  notifyAdminsAndActor,
  notifyPaymentDiscount,
  reportAuditWriteFailure,
} from './services/adminAlerts';
import {
  createSession,
  getSession,
  pruneExpiredSessions,
  registerWindowKind,
  resumeSession,
  revokeSession,
  revokeSessionsForUser,
  unbindSender,
} from './services/ipcSession';
import { classifyPrinterError } from './print';
import { configureSqlite, isSqliteLocked, prisma } from '@db/client';
import { bootStep, bootTrace } from '@shared/bootTrace';
import {
  ackPendingRecoveryKey,
  bootstrapVault,
  disableDiskProtection,
  enableDiskProtectionOnRestart,
  getVaultPrefs,
  getVaultStatus,
  isVaultRequired,
  peekPendingRecoveryKey,
  tryUnlockWithOs,
  repairLedger,
  setVaultUnlockMode,
  setupVaultWithOs,
  unlockVault,
} from './services/vault/lifecycle';
import { relaunchTillSoon } from './services/vault/relaunch';
import bcrypt from 'bcryptjs';
import { startApiServer } from './api';
import type * as http from 'node:http';
import type * as https from 'node:https';
import {
  startPrinterStationLoop,
  stopPrinterStationLoop,
} from './services/printerStation';
import {
  dispatchTicket,
  fireDispatchTicket,
  paymentPrintWaitsForPrinters,
  pickActiveReceiptProfile,
  testPrintWithProfile,
  type DispatchResult,
} from './services/printDispatcher';
import {
  fiscalizePaymentOnce,
  sittingFiscalGate,
  flagVoidAfterFiscalization,
  testFiscalConnection,
  getFiscalTokenHint,
  testMinimalCloudInvoice,
  warmFiscalConnection,
} from './services/fiscal';
import {
  startFiscalDeferLoop,
  stopFiscalDeferLoop,
} from './services/fiscal/deferred';
import { setFiscalSettingsSource } from './services/fiscal/config';
import { transferTableLocal } from './services/tableTransfer';
import { setTableOpenWithSideEffects } from './services/tableOpen';
import { checkFloorTable } from './services/floorTables';
import { markRepeatedKitchenSlip } from './services/slipRepeat';
import { countLowStockMenuItems } from './services/menuStock';
import { isStoreCounterArea } from '@shared/editionCapabilities';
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
  backfillTableOccupancyFromSyncState,
  listOccupiedTables,
} from './services/tableOccupancy';
import {
  compactTicketLogSession,
  backfillAndCompactTicketLogs,
} from './services/ticketLogCompact';
import {
  compactCoversForTable,
  compactOversizedCovers,
} from './services/coversCompact';
import {
  listAdminTicketCounts,
  listAdminTicketsByUser,
} from './services/adminTickets';
import {
  eraseAllTicketsAfterBackup,
  eraseTicketsConfirmMatches,
} from './services/eraseTickets';
import {
  settleTableAfterPayment,
  answerRecordedRequest,
  paymentPrintAccepted,
  paymentShouldCloseTable,
  isPaymentReprint,
  tableAlreadyPaidResult,
  tableIsOpenForPayment,
  afterPaymentLock,
  finishAfterPaymentLock,
  withPaymentLockThen,
} from './services/paymentSettle';
import { findStaleBillPayment } from './services/staleBill';
import { getFloorSnapshot } from './services/floorSnapshot';
import { getTableTooltip, listPaidTablesForDay } from './services/tableTooltip';
import {
  listMyActiveTickets,
  listMyPaidTickets,
  listMyVoidedTickets,
} from './services/staffReports';
import { bumpKdsItem, bumpKdsTicket } from './services/kdsBump';
import { createKdsTicketFromLog } from './services/kdsCreateTicket';
import { recordWrongPinAttempt } from './services/wrongPinAlert';
import { applyKdsVoidItem, applyKdsVoidTicket } from './services/kdsVoid';
import { ensureKdsLocalSchema } from './services/kdsSchema';
import { stripTransferTagsFromNote } from '@shared/utils/transferNote';
import {
  startNotificationRetentionLoop,
  stopNotificationRetentionLoop,
} from './services/notificationRetention';
import {
  startPrintJobRetentionLoop,
  stopPrintJobRetentionLoop,
} from './services/printJobRetention';
import {
  KDS_LIST_MAX,
  formatKdsTicketListRows,
  getKdsTicketDetail,
  listWaiterFloorOrders,
} from './services/kdsList';
import {
  ALL_KDS_STATIONS,
  enabledStationsFromSettings,
  kdsMasterEnabledFromSettings,
} from './services/kdsStationRouting';
import {
  finalizeShiftAfterClockOut,
  printMyDaySummary,
} from './services/shiftSummary';
import { enforceAuthoritativePaymentTotals } from './services/paymentTotals';
import { runPendingMigrations } from './services/migrator';
import {
  backfillSalesLedgerFromPrintJobs,
  ensureSettledSaleFromPrintJob,
  markReceiptPrintFailed,
  persistReceiptAudit,
} from './services/salesLedger';
import {
  applySaleCorrection,
  listFiscalizedSales,
} from './services/saleCorrection';
import {
  buildSalesTrendBuckets,
  fetchPaidSales,
  fetchServedSales,
  fillTrendPoints,
  getAdminReview,
  sumPaidRevenue,
  topSellingFromSales,
} from './services/paidAnalytics';
import {
  kdsStationListWhere,
  purgeKdsDoneTicketsForStation,
  startKdsRetentionLoop,
  stopKdsRetentionLoop,
} from './services/kdsRetention';
import { recallKdsTicket } from './services/kdsRecall';
import {
  KDS_MANAGER_REQUIRED,
  kdsClearAllowedWithoutPin,
  listKdsActions,
  recordKdsAction,
} from './services/kdsPermissions';
import { isTwoStageKitchen } from '@shared/kdsCooker';

dotenv.config();

import {
  findLatestTicketLogForCurrentSession,
  getCurrentSessionOwnerId,
  type CurrentSitting,
} from './services/tableSession';
import { notifyAutoVoidedTable } from './services/autoVoidAlert';
import {
  alreadyReminded,
  OVERDUE_REMINDED_KEY,
  overdueTableMessage,
  overdueTables,
  overdueTablesConfig,
  pruneReminded,
  unpaidAmount,
} from './services/overdueTables';
import { checkBillSlip } from './services/billSlip';
import {
  auditFiscalToggle,
  fiscalEnabledOf,
} from './services/fiscalToggleAudit';
import { waiterFiscalHold, manageWaiterFiscal } from './services/waiterFiscal';
import { voidBlockedByOtherOwner } from './services/voidOwnership';
import {
  createTicketRequest,
  listRequesterTicketRequests,
  decideTicketRequest,
  markTicketRequestsApplied,
} from './services/ticketRequests';
import { stockLinesFromPayload } from './services/ticketLogWrite';
import { recordTicketSend, ticketCapturedAt } from './services/ticketSend';
import { checkOrderSlip } from './services/orderSlip';
import { currentSittingCovers } from './services/sittingCovers';
import { printFiscalReceiptForSale } from './services/fiscalReceiptReprint';
import {
  itemVoidReplay,
  voidTicketItem,
  voidWholeTicket,
} from './services/ticketVoid';
import { asTicketLogItems, ticketCreatedAtIso } from '@shared/ticketLogItems';
import { splitTableKey } from '@shared/utils/tableKey';
import { installWindowGuards } from './services/windowGuards';

const MAIN_FILE = fileURLToPath(import.meta.url);
const MAIN_DIR = dirname(MAIN_FILE);
// When bundled, most main code runs from `dist/main/chunks/*`.
// We want paths relative to `dist/main` so preload + renderer resolve correctly.
const MAIN_RUNTIME_DIR =
  basename(MAIN_DIR) === 'chunks' ? resolvePath(MAIN_DIR, '..') : MAIN_DIR;
const PRELOAD_PATH = join(MAIN_RUNTIME_DIR, '../preload/index.cjs');
const RENDERER_INDEX_HTML = join(MAIN_RUNTIME_DIR, '../renderer/index.html');
// Windows stay on the app's own page; links open in the browser (M5).
installWindowGuards(app, {
  rendererIndexHtml: RENDERER_INDEX_HTML,
  devUrl: process.env.ELECTRON_RENDERER_URL,
});
// App icon: resolve from project root (dev) or packaged resources
const APP_ICON_PATH = (() => {
  // In dev: project root / build-resources / icon.png
  // In prod: process.resourcesPath or app path
  const candidates = [
    join(app.getAppPath(), 'build-resources', 'icon.png'),
    join(MAIN_RUNTIME_DIR, '../../build-resources/icon.png'),
    join(process.cwd(), 'build-resources', 'icon.png'),
    join(process.cwd(), 'public', 'logo512.png'),
    ...(typeof process.resourcesPath === 'string'
      ? [join(process.resourcesPath, 'icon.png')]
      : []),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return undefined;
})();

let mainWindow: BrowserWindow | null = null;
let kdsWindow: BrowserWindow | null = null;
let reservationWindow: BrowserWindow | null = null;

// Crash reports follow the venue's choice (`privacy.crashReports`).
setCrashReportGate(() => crashReportsAllowed(peekCachedSettings()));

const isPrimaryInstance = claimSingleInstance();

if (isPrimaryInstance) {
  registerLicenseProtocol();
}

function broadcastLicenseUpdated() {
  try {
    for (const w of BrowserWindow.getAllWindows()) {
      try {
        if (!w.isDestroyed()) w.webContents.send('license:updated');
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

function pickProtocolUrlFromArgv(argv: string[]): string | null {
  const found = argv.find((a) => String(a).startsWith('codeorbit-pos:'));
  return found ? String(found) : null;
}

let pendingLicenseUrl: string | null = pickProtocolUrlFromArgv(process.argv);

async function openStripeHostedUrl(
  raw?: string | null,
): Promise<string | undefined> {
  const url = publicStripeHostedUrl(raw);
  if (!url) return undefined;
  try {
    await shell.openExternal(url);
  } catch {
    // renderer can still open the returned URL
  }
  return url;
}

async function afterLicenseUnlocked(): Promise<void> {
  await ensureLanApiStarted();
  broadcastLicenseUpdated();
}

async function handleLicenseProtocolUrl(raw: string): Promise<void> {
  const sessionId = sessionIdFromProtocolUrl(raw);
  if (!sessionId) return;
  const r = await activateSession(sessionId);
  if (r.ok) {
    await afterLicenseUnlocked();
    return;
  }
  if (r.portalUrl) await openStripeHostedUrl(r.portalUrl);
  broadcastLicenseUpdated();
}

function queueLicenseProtocolUrl(raw: string): void {
  if (!app.isReady()) {
    pendingLicenseUrl = raw;
    return;
  }
  void handleLicenseProtocolUrl(raw);
}

app.on('open-url', (event, url) => {
  event.preventDefault();
  queueLicenseProtocolUrl(url);
});

app.on('second-instance', (_event, argv) => {
  const url = pickProtocolUrlFromArgv(argv);
  if (url) queueLicenseProtocolUrl(url);
});

function broadcastPrinterEvent(payload: any) {
  // Till windows and phones (SSE) alike; see `realtime.broadcastPrinterEvent`.
  broadcastPrinterEventEverywhere(payload);
}

function forceLogoutSender(sender: any, reason: string) {
  try {
    sender?.send?.('auth:forceLogout', { reason });
  } catch {
    // ignore
  }
}

/**
 * Progressive delay after a wrong PIN, keyed by window.
 *
 * A hard lockout is not an option here: a waiter locked out mid-service is a
 * worse outcome than the brute-force risk on a physically supervised terminal.
 * A delay costs a human nothing — one mistyped PIN means a 150ms pause — but it
 * drops an automated guesser from thousands of attempts per minute to roughly
 * two, which turns exhausting a 4-digit PIN space from minutes into hours while
 * every attempt lands in the security log and notifies the account owner.
 */
/**
 * Settings are ADMIN-only.
 */
async function assertMaySaveSettings(
  senderId: number,
  input: unknown,
): Promise<void> {
  if (getSession(senderId)?.role === 'ADMIN') return;
  const patch = (input ?? {}) as Record<string, unknown>;
  logSecurityEvent('ipc_denied', {
    channel: 'settings:update',
    senderId,
    reason: 'not_admin',
    keys: Object.keys(patch),
  });
  throw new IpcAuthorizationError('forbidden');
}

const pinFailuresBySender = new Map<number, number>();
const PIN_FAILURE_DELAY_STEP_MS = 150;
const PIN_FAILURE_DELAY_MAX_MS = 2000;

function clearPinFailures(senderId: number): void {
  pinFailuresBySender.delete(Number(senderId) || 0);
}

async function throttleAfterPinFailure(
  senderId: number,
  channel: string,
): Promise<void> {
  const key = Number(senderId) || 0;
  const failures = (pinFailuresBySender.get(key) ?? 0) + 1;
  pinFailuresBySender.set(key, failures);
  logSecurityEvent('pin_failed', { senderId: key, channel, failures });
  const delayMs = Math.min(
    PIN_FAILURE_DELAY_MAX_MS,
    failures * PIN_FAILURE_DELAY_STEP_MS,
  );
  await new Promise((resolve) => setTimeout(resolve, delayMs));
}

let __kdsLastError: string | null = null;

let __localColumnsReady = false;

/**
 * Where the Prisma migration files live at runtime.
 *
 * Packaged builds ship `prisma/migrations` as an extra resource; in dev
 * they are read straight from the working tree.
 */
function resolveMigrationsDir(): string {
  if (app.isPackaged) {
    return join(process.resourcesPath, 'migrations');
  }
  return join(process.cwd(), 'prisma', 'migrations');
}

/**
 * Last-resort schema repair after the migrations (`localSchemaRepair.ts`).
 */
async function ensureLocalDbColumns(): Promise<void> {
  if (__localColumnsReady) return;
  await repairLocalSchema((sql) => (prisma as any).$executeRawUnsafe(sql));
  __localColumnsReady = true;
}

function createWindow() {
  let startHidden = false;
  try {
    startHidden =
      isBackgroundHostEnabled() &&
      shouldStartHidden(
        process.argv,
        Boolean(app.getLoginItemSettings()?.wasOpenedAsHidden),
      );
  } catch {
    startHidden = isBackgroundHostEnabled() && shouldStartHidden(process.argv);
  }
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    title: 'OneTap POS',
    show: !startHidden,
    backgroundColor: '#0b1220',
    ...(APP_ICON_PATH ? { icon: APP_ICON_PATH } : {}),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: PRELOAD_PATH,
    },
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(RENDERER_INDEX_HTML);
  }
  attachWindowRecovery(mainWindow);
  attachMainWindowHideOnClose(mainWindow);

  const mainWcId = mainWindow.webContents.id;
  registerWindowKind(mainWcId, 'pos');
  mainWindow.on('closed', () => {
    cleanupSenderRateLimits(mainWcId);
    unbindSender(mainWcId);
    mainWindow = null;
  });

  // Register for update notifications
  registerUpdateListener(mainWindow);
}

configureHostRuntime({
  getMainWindow: () => mainWindow,
  createMainWindow: () => {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  },
  getIconPath: () => APP_ICON_PATH,
  onCheckForUpdates: () => {
    void checkForUpdatesFromMenu();
  },
});

function createKdsWindow() {
  if (storePlanBlocksKds()) return;
  if (kdsWindow) {
    kdsWindow.focus();
    return;
  }
  kdsWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    backgroundColor: '#0b1220',
    title: 'Kitchen Display - OneTap POS',
    ...(APP_ICON_PATH ? { icon: APP_ICON_PATH } : {}),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: PRELOAD_PATH,
    },
  });
  const url = process.env.ELECTRON_RENDERER_URL;
  if (url) kdsWindow.loadURL(url + '#/kds');
  else
    kdsWindow.loadFile(RENDERER_INDEX_HTML, {
      hash: '/kds',
    });
  attachWindowRecovery(kdsWindow);
  const kdsWcId = kdsWindow.webContents.id;
  registerWindowKind(kdsWcId, 'kds');
  kdsWindow.on('closed', () => {
    cleanupSenderRateLimits(kdsWcId);
    unbindSender(kdsWcId);
    kdsWindow = null;
  });
}

function createReservationWindow() {
  if (storePlanBlocksReservations()) return;
  if (reservationWindow) {
    reservationWindow.focus();
    return;
  }
  reservationWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    backgroundColor: '#0b1220',
    title: 'Reservations - OneTap POS',
    ...(APP_ICON_PATH ? { icon: APP_ICON_PATH } : {}),
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      preload: PRELOAD_PATH,
    },
  });
  const url = process.env.ELECTRON_RENDERER_URL;
  if (url) reservationWindow.loadURL(url + '#/reservations');
  else
    reservationWindow.loadFile(RENDERER_INDEX_HTML, {
      hash: '/reservations',
    });
  attachWindowRecovery(reservationWindow);
  // Match admin window: capture webContents.id for rate-limit cleanup BEFORE close.
  const wcId = reservationWindow.webContents.id;
  registerWindowKind(wcId, 'reservations');
  reservationWindow.on('closed', () => {
    cleanupSenderRateLimits(wcId);
    unbindSender(wcId);
    reservationWindow = null;
  });
  registerUpdateListener(reservationWindow);
}

let kdsAutoBumpTimer: NodeJS.Timeout | null = null;
let kdsAutoBumpRunning = false;
function startKdsAutoBumpLoop() {
  if (kdsAutoBumpTimer) return;
  // Auto-bump stale KDS tickets so they don't sit in NEW forever (e.g. forgotten open tables).
  // Requirement: bump anything left open for > 12 hours.
  const cutoffMs = 12 * 60 * 60 * 1000;
  const intervalMs = 60 * 60 * 1000; // hourly

  const runOnce = async () => {
    if (kdsAutoBumpRunning) return; // overlap guard if a previous tick is still in flight
    kdsAutoBumpRunning = true;
    try {
      const ok = await ensureKdsLocalSchema().catch(() => false);
      if (!ok) return;
      const cutoff = new Date(Date.now() - cutoffMs);
      const now = new Date();
      try {
        await (prisma as any).kdsTicketStation.updateMany({
          where: { status: 'NEW', ticket: { firedAt: { lt: cutoff } } },
          data: { status: 'DONE', bumpedAt: now },
        });
      } catch {
        // ignore
      }
    } finally {
      kdsAutoBumpRunning = false;
    }
  };

  void runOnce();
  kdsAutoBumpTimer = setInterval(() => void runOnce(), intervalMs);
}
function stopKdsAutoBumpLoop() {
  if (kdsAutoBumpTimer) {
    clearInterval(kdsAutoBumpTimer);
    kdsAutoBumpTimer = null;
  }
}

let autoVoidTimer: NodeJS.Timeout | null = null;
let autoVoidRunning = false;

let autoCloseShiftsTimer: NodeJS.Timeout | null = null;
let autoCloseShiftsRunning = false;

let autoNoShowReservationsTimer: NodeJS.Timeout | null = null;
let autoNoShowReservationsRunning = false;
/**
 * Tables open longer than the venue's limit (`overdueTables.ts`). By
 * default the admins and the waiter are told once per sitting and the
 * table is left for a person to close or void; a venue can instead keep
 * the old automatic void, which is then recorded as such.
 */
function startAutoVoidStaleTicketsLoop() {
  if (autoVoidTimer) return;
  const intervalMs = 60 * 60 * 1000; // hourly

  const remindOnce = async (
    overdue: ReturnType<typeof overdueTables>,
    occupied: ReturnType<typeof overdueTables>,
    hours: number,
  ) => {
    const row = await prisma.syncState
      .findUnique({ where: { key: OVERDUE_REMINDED_KEY } })
      .catch(() => null);
    const reminded = pruneReminded(
      ((row?.valueJson as any) || {}) as Record<string, string>,
      occupied,
    );
    const settings = await coreServices.readSettings().catch(() => null);
    const currency = String((settings as any)?.currency || '');
    let changed = false;
    for (const t of overdue) {
      if (alreadyReminded(reminded, t)) continue;
      const last = (await findLatestTicketLogForCurrentSession(
        t.area,
        t.label,
      ).catch(() => null)) as any;
      const message = overdueTableMessage({
        area: t.area,
        label: t.label,
        hours,
        amount: unpaidAmount(last?.itemsJson),
        currency,
      });
      await notifyAdminsAndActor({
        message,
        actorUserId: Number(last?.userId || 0) || undefined,
      });
      reminded[`${t.area}:${t.label}`] = t.openedAt.toISOString();
      changed = true;
    }
    if (
      changed ||
      Object.keys(reminded).length !==
        Object.keys((row?.valueJson as any) || {}).length
    ) {
      await prisma.syncState
        .upsert({
          where: { key: OVERDUE_REMINDED_KEY },
          create: { key: OVERDUE_REMINDED_KEY, valueJson: reminded },
          update: { valueJson: reminded },
        })
        .catch(() => null);
    }
  };

  const runOnce = async () => {
    if (autoVoidRunning) return; // overlap guard
    autoVoidRunning = true;
    try {
      const now = Date.now();
      const config = overdueTablesConfig(
        await coreServices.readSettings().catch(() => null),
      );
      const reason = `Auto-void: ticket exceeded ${config.hours} hours`;
      const occupied = await listOccupiedTables().catch(() => []);
      const overdue = overdueTables(occupied, config.hours, now);
      if (config.action !== 'void') {
        if (overdue.length) await remindOnce(overdue, occupied, config.hours);
        return;
      }
      const staleKeys = overdue.map((t) => `${t.area}:${t.label}`);

      const keyClosedOverride = 'tables:closedOverride';
      const closedRow = await prisma.syncState
        .findUnique({ where: { key: keyClosedOverride } })
        .catch(() => null);
      const closedOverride = ((closedRow?.valueJson as any) || {}) as Record<
        string,
        string
      >;

      if (staleKeys.length === 0) return;

      for (const k of staleKeys) {
        const parsed = splitTableKey(String(k));
        if (!parsed) continue;
        const { area, label: tableLabel } = parsed;

        // The ticket of THIS sitting (read before the occupancy is closed,
        // which clears the sitting). An older sitting's ticket is already
        // settled and says nothing about what is being voided now.
        const openedAt =
          occupied.find((t) => t.area === area && t.label === tableLabel)
            ?.openedAt ?? null;
        const last = (await findLatestTicketLogForCurrentSession(
          area,
          tableLabel,
        ).catch(() => null)) as any;
        const actorUserId = Number(last?.userId || 0) || 0;
        const unpaidItems = Array.isArray(last?.itemsJson)
          ? (last.itemsJson as unknown[])
          : [];

        // Local-first: cancel pending/approved requests for this stale table.
        try {
          const nowDt = new Date();
          const rows = await prisma.ticketRequest
            .findMany({
              where: {
                area,
                tableLabel,
                status: { in: ['PENDING', 'APPROVED'] as any },
              },
              select: { id: true, requesterId: true, ownerId: true },
              take: 200,
            } as any)
            .catch(() => []);
          if (rows.length) {
            await prisma.ticketRequest
              .updateMany({
                where: {
                  area,
                  tableLabel,
                  status: { in: ['PENDING', 'APPROVED'] as any },
                },
                data: { status: 'REJECTED' as any, decidedAt: nowDt },
              } as any)
              .catch(() => null);
            const msg = `Auto-cancelled add-item requests on ${area} ${tableLabel}: ticket exceeded ${config.hours} hours`;
            const usersToNotify = new Set<number>();
            for (const r of rows as any[]) {
              usersToNotify.add(Number(r.requesterId));
              usersToNotify.add(Number(r.ownerId));
            }
            const admins = await prisma.user
              .findMany({
                where: { role: 'ADMIN', active: true },
                select: { id: true },
              } as any)
              .catch(() => []);
            for (const a of admins as any[]) usersToNotify.add(Number(a.id));
            for (const uid of usersToNotify) {
              if (!uid) continue;
              await prisma.notification
                .create({
                  data: {
                    userId: uid,
                    type: 'OTHER' as any,
                    message: msg,
                  } as any,
                })
                .catch(() => {});
            }
          }
        } catch {
          // ignore
        }

        // Paid lines stay paid. The key is per sitting, so a second pass of
        // this loop cannot void the same bill again.
        try {
          const outcome = await voidWholeTicket({
            area,
            tableLabel,
            reason,
            idempotencyKey: `auto-void:${area}:${tableLabel}:${openedAt?.getTime() ?? 0}`,
            beforeClose: async () => {
              await flagVoidAfterFiscalization({
                area,
                tableLabel,
                reason: `Ticket auto-voided after the sale was fiscalized: ${reason}`,
                actorUserId: actorUserId || undefined,
              }).catch(() => false);
              if (actorUserId) {
                await applyKdsVoidTicket({
                  userId: actorUserId,
                  area,
                  tableLabel,
                  reason,
                }).catch(() => false);
              }
            },
          });
          if (outcome === 'ok') {
            // Nobody approved this one; the record says so for good.
            const lines = billEventLines(unpaidItems);
            await recordBillEvent({
              kind: 'AUTO_VOID',
              area,
              tableLabel,
              amount: billEventLinesAmount(lines),
              reason,
              source: 'auto',
              details: {
                lines,
                tableOwnerId: actorUserId || null,
                openedAt: openedAt ? openedAt.toISOString() : null,
              },
            });
          }
          // Nothing left to void (all paid) or already voided: the table
          // is still past its limit and must not stay on the floor.
          if (outcome !== 'ok') {
            await setTableOpenWithSideEffects(area, tableLabel, false);
          }
        } catch {
          // ignore
        }

        // Override: if table was force-closed, hide from UI until state is consistent.
        try {
          closedOverride[`${area}:${tableLabel}`] = new Date().toISOString();
          await prisma.syncState
            .upsert({
              where: { key: keyClosedOverride },
              create: { key: keyClosedOverride, valueJson: closedOverride },
              update: { valueJson: closedOverride },
            })
            .catch(() => null);
        } catch {
          // ignore
        }

        // Admins must see what an auto-void erased: an unpaid ticket is money
        // that never reached fiskalizimi. The owning waiter is told too.
        const alerted = await (async () => {
          const settings = await coreServices.readSettings().catch(() => null);
          const waiter = actorUserId
            ? await prisma.user
                .findUnique({
                  where: { id: actorUserId },
                  select: { displayName: true },
                })
                .catch(() => null)
            : null;
          return notifyAutoVoidedTable({
            area,
            tableLabel,
            items: unpaidItems,
            currency: String((settings as any)?.currency || 'ALL'),
            actorUserId: actorUserId || undefined,
            waiterName: waiter?.displayName || null,
            openedAt,
          });
        })().catch(() => false);
        if (!alerted && actorUserId) {
          const msg = `Auto-voided ticket on ${area} ${tableLabel}: exceeded ${config.hours} hours`;
          await prisma.notification
            .create({
              data: { userId: actorUserId, type: 'OTHER' as any, message: msg },
            })
            .catch(() => {});
        }
      }
    } catch {
      // ignore
    } finally {
      autoVoidRunning = false;
    }
  };

  void runOnce();
  autoVoidTimer = setInterval(() => void runOnce(), intervalMs);
}
function stopAutoVoidStaleTicketsLoop() {
  if (autoVoidTimer) {
    clearInterval(autoVoidTimer);
    autoVoidTimer = null;
  }
}

// Auto-close idle waiter shifts after a configurable retention period (12h / 24h).
// Important guarantees:
// - Only runs when admin has enabled `preferences.autoCloseShift.enabled`.
// - A shift is closed only when the user has NO open tickets (no open table where
//   the latest ticket log row was written by them). This avoids losing in-progress
//   work for staff who genuinely had a long service.
// - The user that "closes" the shift is set to the openedById, so the ledger
//   shows a self-clock-out (rather than spoofing an admin id we don't have).
// - We also drop the in-memory rate-limit/security counters and emit an OTHER
//   notification so admins can see why a shift was force-closed.
function startAutoCloseShiftsLoop() {
  if (autoCloseShiftsTimer) return;
  // Check every 15 minutes — auto-close is best-effort retention, not a real-time gate.
  const intervalMs = 15 * 60 * 1000;

  const runOnce = async () => {
    if (autoCloseShiftsRunning) return;
    autoCloseShiftsRunning = true;
    try {
      const settings = await coreServices
        .readSettings()
        .catch(() => null as any);
      const cfg = (settings as any)?.preferences?.autoCloseShift || {};
      if (!cfg?.enabled) return;
      const hoursRaw = Number(cfg?.hours ?? 0);
      // Only allow 12 or 24 — anything else is treated as disabled to avoid
      // an admin accidentally setting a 1-minute window via direct DB edit.
      const hours = hoursRaw === 12 || hoursRaw === 24 ? hoursRaw : 0;
      if (!hours) return;

      const cutoffMs = hours * 60 * 60 * 1000;
      const now = Date.now();

      type OpenShiftRow = { id: number; openedAt: Date; openedById: number };
      const openShifts: OpenShiftRow[] = await prisma.dayShift
        .findMany({
          where: { closedAt: null },
          select: { id: true, openedAt: true, openedById: true },
        })
        .catch(() => [] as OpenShiftRow[]);
      if (!openShifts.length) return;

      const stale = openShifts.filter(
        (s: OpenShiftRow) => now - new Date(s.openedAt).getTime() > cutoffMs,
      );
      if (!stale.length) return;

      // Determine which open tables belong to which user (by latest ticket-log owner).
      // Read the open-tables map once; if there are no open tables, no shift can be
      // blocked by an "open ticket".
      const openTables = await coreServices.listOpenTables().catch(() => []);
      const openTableKeys = openTables.map((t) => `${t.area}:${t.label}`);

      // Map userId -> has at least one open ticket
      const usersWithOpenTickets = new Set<number>();
      if (openTableKeys.length) {
        for (const key of openTableKeys) {
          const parsed = splitTableKey(String(key));
          if (!parsed) continue;
          const { area, label: tableLabel } = parsed;
          // This sitting's owner. The newest row by `createdAt` could be a
          // previous party's (mixed date storage, `tableSession.ts`).
          const last = await findLatestTicketLogForCurrentSession(
            area,
            tableLabel,
          ).catch(() => null);
          if ((last as any)?.userId) {
            usersWithOpenTickets.add(Number((last as any).userId));
          }
        }
      }

      for (const s of stale) {
        // Hard guard: never close a shift while the user still has an open ticket.
        if (usersWithOpenTickets.has(Number(s.openedById))) continue;
        try {
          // Same lock and the same close as a clock-out, so a person
          // clocking out at this moment is not closed twice, and the shift
          // gets its summary and slip (`finalizeShiftAfterClockOut`).
          const closedAt = new Date();
          const closed = await withShiftLock(Number(s.openedById), () =>
            prisma.dayShift.updateMany({
              where: { id: s.id, closedAt: null },
              data: { closedAt, closedById: s.openedById },
            }),
          );
          if (!Number((closed as any)?.count)) continue;
          await finalizeShiftAfterClockOut({
            shiftId: s.id,
            userId: Number(s.openedById),
            openedAt: new Date(s.openedAt),
            closedAt,
            cashCounted: null,
            autoClosed: true,
          }).catch((e) =>
            console.warn('[shifts] auto-closed shift summary failed:', e),
          );
          await prisma.notification
            .create({
              data: {
                userId: s.openedById,
                type: 'OTHER' as any,
                message: `Shift auto-closed after ${hours}h of inactivity (no open tickets).`,
              } as any,
            })
            .catch(() => {});
          const admins = await prisma.user
            .findMany({
              where: { role: 'ADMIN', active: true },
              select: { id: true },
            } as any)
            .catch(() => [] as { id: number }[]);
          for (const a of admins as { id: number }[]) {
            if (Number(a.id) === Number(s.openedById)) continue;
            await prisma.notification
              .create({
                data: {
                  userId: a.id,
                  type: 'OTHER' as any,
                  message: `Auto-closed shift #${s.id} (user ${s.openedById}) after ${hours}h.`,
                } as any,
              })
              .catch(() => {});
          }
        } catch {
          // ignore — best effort
        }
      }
    } catch {
      // ignore — best effort
    } finally {
      autoCloseShiftsRunning = false;
    }
  };

  void runOnce();
  autoCloseShiftsTimer = setInterval(() => void runOnce(), intervalMs);
}

function stopAutoCloseShiftsLoop() {
  if (autoCloseShiftsTimer) {
    clearInterval(autoCloseShiftsTimer);
    autoCloseShiftsTimer = null;
  }
}

// Auto-mark BOOKED reservations as NO_SHOW after a configurable grace period
// past their start time. This frees the table on the floor automatically while
// keeping the row in the List view so the host still has a record.
//
// Hard guarantees:
// - Only runs when admin has enabled `preferences.reservationAutoNoShow.enabled`.
// - Grace minutes are clamped to [5, 240]; anything outside that disables the loop.
// - Only BOOKED reservations are touched. SEATED/COMPLETED/CANCELLED are never
//   transitioned (a seated guest who's still there isn't a no-show, etc).
// - Best-effort notifications go to the reservation's creator and any active
//   ADMIN/HOST users; failures are swallowed so a bad notification can't block
//   the status flip.
function startAutoNoShowReservationsLoop() {
  if (autoNoShowReservationsTimer) return;
  // Run every minute. The work is a single indexed query on a small table.
  const intervalMs = 60 * 1000;

  const runOnce = async () => {
    if (storePlanBlocksReservations()) return;
    if (autoNoShowReservationsRunning) return;
    autoNoShowReservationsRunning = true;
    try {
      const settings = await coreServices
        .readSettings()
        .catch(() => null as any);
      const cfg = (settings as any)?.preferences?.reservationAutoNoShow || {};
      if (!cfg?.enabled) return;
      const minsRaw = Number(cfg?.minutes ?? 0);
      const minutes =
        Number.isFinite(minsRaw) && minsRaw >= 5 && minsRaw <= 240
          ? Math.round(minsRaw)
          : 0;
      if (!minutes) return;

      const cutoff = new Date(Date.now() - minutes * 60_000);

      type StaleRow = {
        id: number;
        area: string;
        tableLabel: string | null;
        customerName: string;
        startsAt: Date;
        createdById: number;
      };
      const stale: StaleRow[] = await prisma.reservation
        .findMany({
          where: {
            status: 'BOOKED' as any,
            startsAt: { lte: cutoff },
          },
          select: {
            id: true,
            area: true,
            tableLabel: true,
            customerName: true,
            startsAt: true,
            createdById: true,
          },
          take: 200,
        })
        .catch(() => [] as StaleRow[]);
      if (!stale.length) return;

      const ids = stale.map((r) => r.id);
      await prisma.reservation
        .updateMany({
          where: {
            id: { in: ids },
            status: 'BOOKED' as any, // re-check to avoid races with manual updates
          },
          data: { status: 'NO_SHOW' as any },
        })
        .catch(() => null);

      // Push a real-time invalidation to every client so the floor view
      // colour and list status update without waiting for a poll/refresh.
      for (const r of stale) {
        try {
          broadcastReservationsChanged({
            kind: 'auto-no-show',
            id: Number(r.id),
            dateIso: new Date(r.startsAt).toISOString(),
            area: r.area,
            status: 'NO_SHOW',
          });
        } catch {
          // ignore — best effort
        }
      }

      // Notify creators + all active hosts/admins so the floor team sees it.
      const recipients = await prisma.user
        .findMany({
          where: {
            active: true,
            role: { in: ['ADMIN', 'HOST'] as any },
          } as any,
          select: { id: true },
        })
        .catch(() => [] as { id: number }[]);
      const recipientIds = new Set<number>(
        (recipients as { id: number }[]).map((u) => Number(u.id)),
      );
      for (const r of stale) {
        if (r.createdById) recipientIds.add(Number(r.createdById));
        const startedAt = new Date(r.startsAt);
        const hh = String(startedAt.getHours()).padStart(2, '0');
        const mm = String(startedAt.getMinutes()).padStart(2, '0');
        const where = r.tableLabel ? `${r.area} · ${r.tableLabel}` : r.area;
        const msg = `No-show: ${r.customerName} (${hh}:${mm} on ${where}) auto-marked after ${minutes} min grace.`;
        for (const uid of recipientIds) {
          await prisma.notification
            .create({
              data: {
                userId: uid,
                type: 'OTHER' as any,
                message: msg,
              } as any,
            })
            .catch(() => {});
        }
      }
    } catch {
      // ignore — best effort
    } finally {
      autoNoShowReservationsRunning = false;
    }
  };

  void runOnce();
  autoNoShowReservationsTimer = setInterval(() => void runOnce(), intervalMs);
}

function stopAutoNoShowReservationsLoop() {
  if (autoNoShowReservationsTimer) {
    clearInterval(autoNoShowReservationsTimer);
    autoNoShowReservationsTimer = null;
  }
}

let apiServers: {
  http: http.Server | null;
  https: https.Server | null;
} | null = null;

let lanApiStarting = false;

async function ensureLanApiStarted(): Promise<void> {
  if (apiServers || lanApiStarting) return;
  if (isLicenseRequired()) {
    const st = await getLicenseStatus();
    if (!st.licensed) return;
  }
  lanApiStarting = true;
  try {
    // Development only: lets a second scratch till run beside another one.
    const devLanPort = app.isPackaged
      ? NaN
      : Number(process.env.POS_DEV_LAN_PORT);
    if (Number.isInteger(devLanPort) && devLanPort > 0) {
      apiServers = await startApiServer(devLanPort, devLanPort + 110);
      return;
    }
    apiServers = await startApiServer();
    try {
      const { startMdnsAdvertiser } = await import('./services/mdnsAdvertiser');
      const hostSettings = await coreServices
        .readSettings()
        .catch(() => ({}) as any);
      const lanTls = activeLanTls();
      void startMdnsAdvertiser({
        httpPort: 3333,
        httpsPort: lanTls?.port,
        tlsPin: lanTls?.pin,
        appVersion: app.getVersion(),
        restaurantName: String(
          (hostSettings as any)?.restaurantName || '',
        ).trim(),
      });
    } catch {
      // discovery is a convenience, not required
    }
  } catch (e) {
    console.error('[startup] LAN API failed to bind:', e);
  } finally {
    lanApiStarting = false;
  }
}

function licenseToBillingDto(st: Awaited<ReturnType<typeof getLicenseStatus>>) {
  if (!st.required) {
    return { status: 'ACTIVE' as const, billingEnabled: false };
  }
  return {
    status: (st.status || (st.licensed ? 'ACTIVE' : 'PAUSED')) as
      | 'ACTIVE'
      | 'PAST_DUE'
      | 'PAUSED',
    billingEnabled: true,
    currentPeriodEnd: st.currentPeriodEnd ?? null,
    message: st.message ?? null,
  };
}

let hostDatabaseStarted = false;
let hostDatabaseStarting: Promise<void> | null = null;

async function startHostDatabaseAndServices(): Promise<void> {
  if (hostDatabaseStarted) return;
  if (hostDatabaseStarting) return hostDatabaseStarting;
  hostDatabaseStarting = startHostDatabaseAndServicesOp().finally(() => {
    hostDatabaseStarting = null;
  });
  return hostDatabaseStarting;
}

async function startHostDatabaseAndServicesOp(): Promise<void> {
  if (hostDatabaseStarted) return;
  bootTrace('host:db start');
  try {
    await bootStep('host:configureSqlite', () => configureSqlite());
  } catch (e) {
    console.warn('[startup] configureSqlite failed:', e);
  }
  // Bring the database up to date BEFORE the window (and its IPC
  // queries) load, so an upgraded install missing recent columns
  // doesn't crash the first menu/category query.
  //
  // The real migration files are the source of truth. A backup is taken
  // first, but only when something is actually pending.
  try {
    const migrationsDir = resolveMigrationsDir();
    await bootStep('host:migrations', async () => {
      const outcome = await runPendingMigrations(migrationsDir, {
        onBeforeApply: async () => {
          const backup = await createDbBackupNow().catch((e) => {
            console.warn('[startup] pre-migration backup failed:', e);
            return null;
          });
          if (backup?.file) {
            console.log(`[startup] Pre-migration backup at ${backup.file}`);
          } else if (backup && !backup.ok) {
            console.warn(
              `[startup] pre-migration backup not made: ${backup.error || 'unknown reason'}`,
            );
          }
        },
      });
      if (outcome.failed) {
        console.error(
          `[startup] Migration ${outcome.failed.name} failed: ${outcome.failed.error}`,
        );
        captureException(
          new Error(`Migration failed: ${outcome.failed.error}`),
          {
            type: 'migration',
            migration: outcome.failed.name,
          },
        );
      }
    });
  } catch (e) {
    console.warn('[startup] runPendingMigrations failed:', e);
  }
  await bootStep('host:ensureColumns', () =>
    ensureLocalDbColumns().catch((e) =>
      console.warn('[startup] ensureLocalDbColumns failed:', e),
    ),
  );
  try {
    const users = await prisma.user.count();
    console.log(
      `[startup] SQLite ${process.env.DATABASE_URL || ''} users=${users}`,
    );
  } catch (e) {
    console.warn('[startup] user count failed:', e);
  }
  await bootStep('host:occupancyBackfill', () =>
    backfillTableOccupancyFromSyncState().catch((e) =>
      console.warn('[startup] occupancy backfill failed:', e),
    ),
  );
  await bootStep('host:salesLedgerBackfill', async () => {
    try {
      const backfill = await backfillSalesLedgerFromPrintJobs();
      if (backfill.written > 0) {
        console.log(
          `[startup] Sales ledger backfill: ${backfill.written} payment(s) from ${backfill.scanned} print job(s)`,
        );
      }
    } catch (e) {
      console.warn('[startup] sales ledger backfill failed:', e);
    }
  });
  await bootStep('host:ticketLogCompact', async () => {
    try {
      const r = await backfillAndCompactTicketLogs();
      if (r.keyed > 0 || r.compacted > 0) {
        console.log(
          `[startup] TicketLog compact: keyed ${r.keyed} snapshot(s), dropped ${r.compacted} old fire(s)`,
        );
      }
    } catch (e) {
      console.warn('[startup] TicketLog compact failed:', e);
    }
  });
  await bootStep('host:coversCompact', async () => {
    try {
      const n = await compactOversizedCovers();
      if (n > 0) {
        console.log(
          `[startup] Covers compact: dropped ${n} old headcount write(s)`,
        );
      }
    } catch (e) {
      console.warn('[startup] Covers compact failed:', e);
    }
  });
  await bootStep('host:pruneSessions', () =>
    pruneExpiredSessions().catch((e) =>
      console.warn('[startup] pruneExpiredSessions failed:', e),
    ),
  );
  const hostSettings = await coreServices
    .readSettings()
    .catch(() => ({}) as any);
  applyOpenAtLogin(isOpenAtLoginEnabled(hostSettings));
  await bootStep('host:lanApi', () =>
    ensureLanApiStarted().catch((e) =>
      console.warn('[startup] LAN API failed:', e),
    ),
  );
  if (pendingLicenseUrl) {
    const queued = pendingLicenseUrl;
    pendingLicenseUrl = null;
    await handleLicenseProtocolUrl(queued).catch((e) =>
      console.warn('[startup] license URL after vault failed:', e),
    );
  }
  // Local printer retry queue (LAN API is independent).
  try {
    startPrinterStationLoop();
    // Fiskalizimi retries read the settings as they are at each attempt.
    setFiscalSettingsSource(() => coreServices.readSettings() as any);
    startFiscalDeferLoop();
    // Automatic backups, when an admin has switched them on: after each Z
    // and every few hours (`autoBackup.ts`).
    void Promise.all([
      import('./services/autoBackup'),
      import('./services/zReport'),
    ]).then(([m, z]) => {
      m.startAutoBackupSchedule();
      z.setAfterZReport(() => {
        void m
          .runAutoBackup('z')
          .catch((e) => console.warn('[backup] after Z failed:', e));
      });
    });
    // Once per till: older sales without an invoice that never reached the
    // review list (`reviewBackfill.ts`). In the background; sends nothing.
    setTimeout(() => {
      void (async () => {
        const settings: any = await coreServices.readSettings();
        if (settings?.fiscal?.enabled !== true) return;
        const { backfillFiscalReviews } = await import(
          './services/fiscal/reviewBackfill'
        );
        await backfillFiscalReviews();
      })().catch((e) => console.warn('[fiscal] review backfill failed:', e));
    }, 30_000).unref?.();
    // Notifications: automatically delete notifications older than 1 week (DB retention).
    startNotificationRetentionLoop(prisma, { days: 7 });
    startSecurityEventRetention();
    startKdsRetentionLoop(prisma, { intervalMs: 60 * 1000 });
    // PrintJob: SENT/FAILED slips older than a week. After sales-ledger
    // backfill so a PAYMENT receipt without an Order is not deleted.
    startPrintJobRetentionLoop(prisma, { days: 7 });
    startReservationRetentionLoop();
    // Disk, backup and clock warnings to admins, once a day each.
    startTillHealthChecks();
    // Remote view: encrypted snapshot to the relay, if an admin paired a device.
    void import('./services/remoteView')
      .then((m) => m.startRemoteView())
      .catch((e) => console.warn('[remoteView] start failed:', e));
    // KDS: auto-bump stale tickets after 12 hours.
    startKdsAutoBumpLoop();
    // Tickets: auto-void stale open tables after 12 hours + notify.
    startAutoVoidStaleTicketsLoop();
    // Shifts: optional auto-close idle waiter shifts (12h / 24h) when no open tickets.
    startAutoCloseShiftsLoop();
    // Reservations: optional auto-mark BOOKED reservations as NO_SHOW after grace.
    startAutoNoShowReservationsLoop();
  } catch (e) {
    console.warn('[startup] background loops failed:', e);
  }
  hostDatabaseStarted = true;
  bootTrace('host:db ready');
}

function vaultBlocksDatabase(): boolean {
  if (!isVaultRequired()) return false;
  const state = getVaultStatus().state;
  return state === 'setup' || state === 'locked' || state === 'broken';
}

async function completeVaultAndBoot(): Promise<void> {
  try {
    await startHostDatabaseAndServices();
  } catch (e) {
    // The till is already open. A LAN/Keychain/boot failure
    // must not look like the recovery key was wrong.
    console.error('[vault] boot after open failed:', e);
  }
}

app.whenReady().then(async () => {
  if (!isPrimaryInstance) return;
  // File → Save Backup To… (the till only; the menu is shared).
  setMenuBackupSaver((folder) => saveBackupTo(folder));
  installOsResumeRecovery();
  configureHostRuntime({
    getMainWindow: () => mainWindow,
    createMainWindow: () => {
      if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    },
    getIconPath: () => APP_ICON_PATH,
  });
  // Set macOS dock icon (BrowserWindow icon doesn't affect dock on macOS)
  if (process.platform === 'darwin' && APP_ICON_PATH) {
    try {
      const { nativeImage } = await import('electron');
      const img = nativeImage.createFromPath(APP_ICON_PATH);
      if (!img.isEmpty()) app.dock?.setIcon(img);
    } catch {
      // ignore — dock icon stays default
    }
  }

  app.on('activate', () => {
    showMainWindow();
  });

  bootTrace('host:whenReady');
  try {
    await bootStep('host:bootstrapVault', () => bootstrapVault());
  } catch (e) {
    console.error('[startup] bootstrapVault failed:', e);
  }

  if (vaultBlocksDatabase()) {
    if (!mainWindow || mainWindow.isDestroyed()) createWindow();
    bootTrace('host:window (vault blocked)');
    try {
      mainWindow?.show();
    } catch {
      // ignore
    }
    setupHostTray();
    setupAppMenu();
    setupAutoUpdater();
    return;
  }

  try {
    await bootStep('host:databaseAndServices', () =>
      startHostDatabaseAndServices(),
    );
  } catch (e) {
    console.error('[startup] host database failed:', e);
  }
  // Startup is asynchronous (migrations run first), and a second launch or a
  // tray activation during that window already opens the till through
  // `createMainWindow`. Creating one unconditionally here would orphan it and
  // leave two POS windows fighting over the same tables.
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  bootTrace('host:window');
  setupHostTray();
  setupAppMenu();
  setupAutoUpdater();
});

app.on('window-all-closed', () => {
  // Background host: the LAN API must keep serving tablets even with no UI.
  if (isBackgroundHostEnabled()) return;
  if (process.platform !== 'darwin') app.quit();
});

let isShuttingDown = false;
app.on('before-quit', (event) => {
  // Allow Electron to call this multiple times; only do real work once.
  if (isShuttingDown) return;

  // preventDefault must run in this turn. Awaiting first lets Electron exit
  // before the LAN API has a chance to close (and before a quit prompt).
  if (isBackgroundHostEnabled() && !isQuitConfirmed()) {
    event.preventDefault();
    void promptQuitDialog().then((confirmed) => {
      if (!confirmed) return;
      allowNextQuit();
      app.quit();
    });
    return;
  }

  isShuttingDown = true;
  destroyHostTray();

  // Always synchronously cancel timers/listeners that don't need to await anything.
  cleanupUpdater();
  stopNotificationRetentionLoop();
  stopSecurityEventRetention();
  stopPrintJobRetentionLoop();
  stopReservationRetentionLoop();
  stopTillHealthChecks();
  void import('./services/remoteView')
    .then((m) => m.stopRemoteView())
    .catch(() => undefined);
  stopKdsAutoBumpLoop();
  stopAutoVoidStaleTicketsLoop();
  stopAutoCloseShiftsLoop();
  stopAutoNoShowReservationsLoop();
  stopPrinterStationLoop();
  stopFiscalDeferLoop();
  // Left running, its 60s purge could fire while prisma.$disconnect() is in
  // flight below and error out mid-shutdown.
  stopKdsRetentionLoop();

  // Async work below — defer the actual quit until our cleanup completes so we
  // don't leave open SQLite handles / TCP listeners.
  event.preventDefault();
  void (async () => {
    try {
      try {
        const { stopMdnsAdvertiser } = await import(
          './services/mdnsAdvertiser'
        );
        await stopMdnsAdvertiser();
      } catch {
        // ignore
      }
      try {
        const sec = await import('./services/security');
        sec.stopRateLimitSweeper?.();
      } catch {
        // ignore
      }
      await Promise.race([
        Promise.all([
          new Promise<void>((resolve) => {
            if (!apiServers?.http) return resolve();
            apiServers.http.close(() => resolve());
          }),
          new Promise<void>((resolve) => {
            if (!apiServers?.https) return resolve();
            apiServers.https.close(() => resolve());
          }),
          prisma.$disconnect().catch(() => undefined),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, 3000)),
      ]);
    } catch {
      // ignore — we are quitting anyway
    } finally {
      app.exit(0);
    }
  })();
});

ipcHandle('vault:getStatus', async () => getVaultStatus());

ipcHandle('vault:getPrefs', async () => getVaultPrefs());

ipcHandle('vault:ackRecovery', async () => {
  ackPendingRecoveryKey();
  return { ok: true };
});

ipcHandle('vault:setup', async () => {
  const result = await setupVaultWithOs();
  if (result.ok) {
    await completeVaultAndBoot();
    return result;
  }
  // Setup encrypted the ledger but could not open it afterwards; it kept the
  // key. Open it the normal way and still hand over the new recovery key —
  // otherwise the owner is asked for a key they were never shown.
  const recoveryKey = peekPendingRecoveryKey();
  if (recoveryKey && (await tryUnlockWithOs())) {
    await completeVaultAndBoot();
    return { ok: true as const, recoveryKey };
  }
  return result;
});

ipcHandle('vault:unlock', async (_e, payload) => {
  const secret = String(payload?.secret || '');
  const result = await unlockVault(secret);
  if (result.ok) await completeVaultAndBoot();
  return result;
});

ipcHandle('vault:setUnlockMode', async () => {
  const result = await setVaultUnlockMode();
  if (!result.ok) return result;
  return { ok: true, ...getVaultPrefs() };
});

ipcHandle('vault:repair', async () => repairLedger());

ipcHandle('vault:disableProtection', async () => disableDiskProtection());

ipcHandle('vault:enableProtection', async () => {
  const result = enableDiskProtectionOnRestart();
  relaunchTillSoon();
  return result;
});

// Updater IPC handlers
ipcHandle('updater:getStatus', async () => {
  return updaterHandlers.getUpdateStatus();
});

ipcHandle('updater:checkForUpdates', async () => {
  return await updaterHandlers.checkForUpdates();
});

ipcHandle('updater:checkDownloadAndPrepare', async () => {
  return await updaterHandlers.checkDownloadAndPrepare();
});

ipcHandle('updater:downloadUpdate', async () => {
  return await updaterHandlers.downloadUpdate();
});

ipcHandle('updater:installUpdate', async () => {
  return updaterHandlers.installUpdate();
});

// Global error handlers for uncaught exceptions
// Security events are saved to the ledger, not only kept in memory.
const securityEvents = createSecurityEventStore({
  db: () => prisma,
  ready: () => !isSqliteLocked(),
  onError: (e) => console.warn('[security] event not saved yet:', e),
});
setSecurityEventSink((event, details) => {
  void securityEvents.record(event, details);
});

let securityEventRetentionTimer: NodeJS.Timeout | null = null;

function startSecurityEventRetention(): void {
  if (securityEventRetentionTimer) return;
  const run = () => {
    void securityEvents.prune().catch(() => undefined);
  };
  run();
  securityEventRetentionTimer = setInterval(run, 24 * 60 * 60 * 1000);
  securityEventRetentionTimer.unref?.();
}

function stopSecurityEventRetention(): void {
  if (!securityEventRetentionTimer) return;
  clearInterval(securityEventRetentionTimer);
  securityEventRetentionTimer = null;
}

process.on('uncaughtException', (error) => {
  console.error('Uncaught Exception:', error);
  captureException(error, { type: 'uncaughtException' });
  // Don't exit - let Electron handle it (it may show a dialog)
});

process.on('unhandledRejection', (reason, promise) => {
  console.error('Unhandled Rejection at:', promise, 'reason:', reason);
  const error = reason instanceof Error ? reason : new Error(String(reason));
  captureException(error, {
    type: 'unhandledRejection',
    promise: String(promise),
  });
});

// IPC Handlers (skeleton with validation)
ipcHandle('auth:loginWithPin', async (_e, payload) => {
  // Login is intentionally NOT rate-limited on the local POS terminal.
  // Waiters retype PINs frequently throughout a shift and getting locked out
  // mid-service is worse than a brute-force risk on a physically supervised
  // device. We still log every attempt below via security events so failed
  // logins remain auditable.
  const { pin, userId } = LoginWithPinInputSchema.parse(payload);

  // Validate PIN format (but don't reject weak PINs during login - users may already have them)
  const pinValidation = validatePin(pin, false); // rejectWeak = false for login
  if (!pinValidation.valid) {
    logSecurityEvent('invalid_pin_format', { senderId: _e.sender.id, userId });
    // Still a wrong PIN for the picked account: it used to skip the alert,
    // so the owner saw fewer alerts than attempts.
    if (userId) {
      await recordWrongPinAttempt(Number(userId));
      await throttleAfterPinFailure(_e.sender.id, 'auth:loginWithPin');
    }
    throw new Error(pinValidation.error || 'Invalid PIN format');
  }

  // Local-first: try local DB for auth. The sign-in screen always picks a
  // person; without one the PIN was checked against the first active user.
  if (!userId) return null;
  const where: any = { id: userId, active: true };
  const user = await prisma.user.findFirst({ where });
  if (user) {
    const ok = await bcrypt.compare(normalizePin(pin), user.pinHash);
    if (ok) {
      clearPinFailures(_e.sender.id);
      const userData = {
        id: user.id,
        displayName: user.displayName,
        role: user.role,
        active: user.active,
        createdAt: user.createdAt.toISOString(),
        sessionToken: await createSession(_e.sender.id, user),
      };
      setSentryUser(user.id, user.role);
      addBreadcrumb('User logged in', 'auth', 'info');
      void noticeShortPin({
        userId: user.id,
        displayName: String(user.displayName || ''),
        role: user.role,
        pin,
      });
      return userData;
    }
    // record a security notification for the targeted user
    await recordWrongPinAttempt(user.id);
    await throttleAfterPinFailure(_e.sender.id, 'auth:loginWithPin');
  }

  return null;
});

// Till header: hold a name for 5 s to switch fiskalizimi off or on for that
// person (`waiterFiscal.ts`). An admin's PIN is required, checked there.
ipcHandle('auth:manageUserFiscal', async (_e, payload) => {
  const result = await manageWaiterFiscal({
    userId: (payload as any)?.userId,
    managerPin: (payload as any)?.managerPin,
    enabled: (payload as any)?.enabled,
    source: 'till',
    requester: `till:${Number(_e.sender.id || 0)}`,
  });
  if (!result.ok && result.code === 'WRONG_PIN') {
    await throttleAfterPinFailure(_e.sender.id, 'auth:manageUserFiscal');
  }
  return result;
});

ipcHandle('auth:verifyManagerPin', async (_e, payload) => {
  const result = await verifyManagerPin({
    pin: (payload as any)?.pin,
    source: `till:${Number(_e.sender.id || 0)}`,
    lan: false,
  });
  // Locked after many misses (`managerPin.ts`): say for how long.
  if (!result.ok)
    return result.lockedForMs
      ? { ok: false, lockedForMs: result.lockedForMs }
      : { ok: false };
  // Local-only short-lived approval token to prevent spoofing approvals.
  return {
    ok: true,
    userId: result.admin.id,
    userName: result.admin.displayName,
    approvalToken: issueApprovalToken(
      result.admin.id,
      'ADMIN',
      Date.now(),
      parsePaymentApprovalPurpose((payload as any)?.approves),
    ),
  };
});

ipcHandle('auth:logoutAdmin', async (_e) => {
  await revokeSession(_e.sender.id);
  forceLogoutSender(_e.sender, 'logout');
  return true;
});

/**
 * Re-attach a session the renderer persisted across an app restart.
 *
 * The renderer keeps its Zustand session for 12h, so staff expect to reopen
 * the app without retyping a PIN. We can't take the renderer's word for who it
 * is, so login hands back an opaque token that only this process can mint and
 * only this process can resolve. Presenting the token proves the session was
 * really established by a PIN check.
 */
ipcHandle('auth:resumeSession', async (_e, payload) => {
  const token = String((payload as any)?.token || '').trim();
  const session = await resumeSession(_e.sender.id, token);
  if (!session) return null;
  return {
    id: session.userId,
    displayName: session.displayName,
    role: session.role,
    active: true,
    expiresAt: session.expiresAt,
  };
});

/** Explicit sign-out for the POS and reservations shells. */
ipcHandle('auth:endSession', async (_e) => {
  await revokeSession(_e.sender.id);
  return true;
});

function userDtoFromRow(u: {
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

ipcHandle('auth:createUser', async (_e, payload) => {
  // Rate limiting for this channel is declared in IPC_POLICIES and applied by
  // ipcHandle before we get here; a second check with the same key would just
  // consume the budget twice.
  const input = CreateUserInputSchema.parse(payload);

  // Validate PIN format
  if (input.pin) {
    const pinValidation = validatePin(input.pin, true, input.role);
    if (!pinValidation.valid) {
      logSecurityEvent('invalid_pin_format', {
        handler: 'auth:createUser',
        senderId: _e.sender.id,
      });
      throw new Error(pinValidation.error || 'Invalid PIN format');
    }
  }

  // Sanitize display name
  const sanitizedDisplayName = sanitizeString(input.displayName, 80);
  if (!sanitizedDisplayName) {
    throw new Error('Display name is required');
  }
  // Local-first: always use local DB for user creation.
  //
  // First-run setup is the one case that cannot require an admin session,
  // because there is no admin yet — so we allow exactly one bootstrap user and
  // only if it is an ADMIN. Every later create needs a real ADMIN session.
  const userCount = await prisma.user.count().catch(() => 0);
  const createAuth = authorizeCreateUser({
    userCount,
    sessionRole: getSession(_e.sender.id)?.role,
    requestedRole: input.role,
  });
  if (!createAuth.allow) {
    if (createAuth.reason === 'admin_session_required') {
      logSecurityEvent('ipc_denied', {
        channel: 'auth:createUser',
        senderId: _e.sender.id,
        reason: 'not_admin',
      });
    }
    throw new IpcAuthorizationError('forbidden');
  }

  assertStaffRoleAllowed(input.role);

  const pinHash = await bcrypt.hash(normalizePin(input.pin), 10);
  const salary = salaryWriteData(
    input.salaryAmount ?? null,
    input.salaryPeriod ?? null,
  );
  const created = await prisma.user.create({
    data: {
      displayName: input.displayName,
      role: input.role,
      pinHash,
      active: input.active ?? true,
      salaryAmount: salary.salaryAmount,
      salaryPeriod: salary.salaryPeriod,
    },
  });
  broadcastUsersChanged({ kind: 'created', id: created.id });
  return userDtoFromRow(created);
});

ipcHandle('auth:listUsers', async (_e, payload) => {
  if (isSqliteLocked()) return [];
  // Local-first: use local DB for users
  const users = await prisma.user.findMany({ orderBy: { id: 'asc' } });
  const includeAdmins = (payload as any)?.includeAdmins !== false;
  const filtered = includeAdmins
    ? users
    : users.filter((u: any) => u.role !== 'ADMIN');
  return filtered.map((u: any) => userDtoFromRow(u));
});

ipcHandle('auth:updateUser', async (_e, payload) => {
  // Rate limit declared in IPC_POLICIES.
  const input = UpdateUserInputSchema.parse(payload);

  // Validate PIN format (role may change in the same request)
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
      logSecurityEvent('invalid_pin_format', {
        handler: 'auth:updateUser',
        senderId: _e.sender.id,
        userId: input.id,
      });
      throw new Error(pinValidation.error || 'Invalid PIN format');
    }
  }

  // Sanitize display name if provided
  const sanitizedInput: any = { ...input };
  if (input.displayName) {
    const sanitized = sanitizeString(input.displayName, 80);
    if (!sanitized) {
      throw new Error('Display name cannot be empty');
    }
    sanitizedInput.displayName = sanitized;
  }

  if (sanitizedInput.role) {
    assertStaffRoleAllowed(sanitizedInput.role);
  }
  if (
    await wouldRemoveLastActiveAdmin(input.id, {
      active: sanitizedInput.active,
      role: sanitizedInput.role,
    })
  ) {
    throw new Error(LAST_ADMIN_ERROR);
  }

  // Log user update (security audit)
  logSecurityEvent('user_updated', {
    senderId: _e.sender.id,
    userId: input.id,
    fields: Object.keys(input),
  });

  // Local-first: always use local DB for user updates
  let pinHash: string | undefined;
  if (sanitizedInput.pin)
    pinHash = await bcrypt.hash(normalizePin(sanitizedInput.pin), 10);
  const salaryPatch =
    input.salaryAmount !== undefined || input.salaryPeriod !== undefined
      ? salaryWriteData(input.salaryAmount ?? null, input.salaryPeriod ?? null)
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
  // Deactivating an account, changing its role, or resetting its PIN must all
  // invalidate any session still running under the old identity. Resumed
  // sessions re-read the role, but a live binding would otherwise keep it.
  if (
    sanitizedInput.active === false ||
    sanitizedInput.role ||
    Boolean(pinHash)
  ) {
    await revokeSessionsForUser(input.id);
  }
  broadcastUsersChanged({ kind: 'updated', id: updated.id });
  return userDtoFromRow(updated);
});

ipcHandle('auth:deleteUser', async (_e, payload) => {
  const input = DeleteUserInputSchema.parse(payload);
  const id = Number(input.id);
  if (!id) throw new Error('invalid user id');

  // Local-first: always use local DB for user delete/disable
  if (!input.hard) {
    if (await wouldRemoveLastActiveAdmin(id, { active: false })) {
      throw new Error(LAST_ADMIN_ERROR);
    }
    await prisma.user.update({ where: { id }, data: { active: false } });
    // A deactivated account must lose its privileges now, not whenever its
    // window happens to reload.
    await revokeSessionsForUser(id);
    broadcastUsersChanged({ kind: 'updated', id });
    return true;
  }

  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) return true;

  // Safety: don't remove the last active admin
  if (user.role === 'ADMIN' && user.active) {
    const otherActiveAdmins = await prisma.user.count({
      where: { role: 'ADMIN' as any, active: true, id: { not: id } } as any,
    });
    if (otherActiveAdmins <= 0)
      throw new Error('cannot delete the last active admin');
  }

  // Safety: only allow hard delete when the user has no history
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
  if (total > 0)
    throw new Error('user has history; disable instead of deleting');

  await prisma.user.delete({ where: { id } });
  await revokeSessionsForUser(id);
  broadcastUsersChanged({ kind: 'deleted', id });
  return true;
});

// Shifts IPC - Local-first: always use local DB
ipcHandle('shifts:getOpen', async (_e, { userId }, ctx) => {
  // A waiter may only look at their own shift — see `ipcActor`.
  userId = resolveActorUserId(ctx, userId);
  const open = await prisma.dayShift.findFirst({
    where: { closedAt: null, openedById: userId },
  });
  return open
    ? {
        id: open.id,
        openedAt: open.openedAt.toISOString(),
        closedAt: open.closedAt?.toISOString() ?? null,
        openedById: open.openedById,
        closedById: open.closedById ?? null,
      }
    : null;
});

ipcHandle('shifts:clockIn', async (_e, { userId }, ctx) => {
  // Clocking a colleague in is time fraud; pin the shift to the sender.
  userId = resolveActorUserId(ctx, userId);
  return withShiftLock(userId, () => clockInLocal(userId));
});

async function clockInLocal(userId: number) {
  const already = await prisma.dayShift.findFirst({
    where: { closedAt: null, openedById: userId },
  });
  if (already)
    return {
      id: already.id,
      openedAt: already.openedAt.toISOString(),
      closedAt: null,
      openedById: already.openedById,
      closedById: already.closedById ?? null,
    };
  const settings = await coreServices.readSettings().catch(() => null);
  if (!isClockCaptureEnabled(settings)) return null;

  const lastClosed = await prisma.dayShift.findFirst({
    where: { openedById: userId, closedAt: { not: null } },
    orderBy: { closedAt: 'desc' },
    select: { closedAt: true },
  });
  const reopenAt = shiftReopenBlockedUntil(settings, lastClosed?.closedAt);
  if (reopenAt) {
    return {
      ok: false as const,
      code: 'SHIFT_REOPEN_BLOCKED' as const,
      error: 'Shift reopen is blocked until the cooldown ends.',
      reopenAt: reopenAt.toISOString(),
    };
  }

  const created = await prisma.dayShift.create({
    data: { openedById: userId, totalsJson: {} } as any,
  });
  return {
    id: created.id,
    openedAt: created.openedAt.toISOString(),
    closedAt: null,
    openedById: created.openedById,
    closedById: created.closedById ?? null,
  };
}

ipcHandle(
  'shifts:clockOut',
  async (_e, { userId, force, cashCounted }, ctx) => {
    userId = resolveActorUserId(ctx, userId);
    const forced = clockOutForceAllowed(force, ctx?.session?.role);
    return withShiftLock(userId, () =>
      clockOutLocal(userId, forced, cashCounted),
    );
  },
);

async function clockOutLocal(
  userId: number,
  force: boolean,
  cashCountedRaw?: unknown,
) {
  const open = await prisma.dayShift.findFirst({
    where: { closedAt: null, openedById: userId },
  });
  if (!open) return null;

  // Refuse to clock out if the waiter still has open tables under
  // their name. Letting them go home leaves the floor with "ghost"
  // ownership: the table appears active, but the owner is off-shift,
  // so transfers / void approvals can't auto-find them and other
  // waiters can't append items (post-PR ownership guard above). The
  // `force: true` opt-in is reserved for the admin "close shift" UI
  // and skips the check after explicit confirmation.
  if (!force) {
    const openTables: Array<{ area: string; label: string }> = [];
    try {
      const keys = (await coreServices.listOpenTables().catch(() => [])).map(
        (t) => `${t.area}:${t.label}`,
      );

      // Pull the latest ticket-log row per open table and only count
      // those whose current owner matches the user clocking out. This
      // is at most ~50 rows in a busy service so a sequential scan is
      // fine; we can swap to a single GROUP BY query later if we need
      // to.
      for (const key of keys) {
        const idx = key.indexOf(':');
        if (idx <= 0) continue;
        const area = key.slice(0, idx);
        const label = key.slice(idx + 1);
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
      // If the lookup itself fails we fall through and clock out — we
      // never want a transient DB hiccup to trap a waiter at work.
    }

    if (openTables.length > 0) {
      return {
        ok: false,
        error: `You still have ${openTables.length} open table${openTables.length === 1 ? '' : 's'}. Close or transfer them before clocking out.`,
        code: 'OPEN_TABLES_OWNED',
        openTables,
      };
    }
  }

  // A blind count of the cash held, when the venue asks for one
  // (`@shared/cashCount`). An admin closing someone else's shift skips it.
  const counting =
    !force && cashCountAtClockOut(await coreServices.readSettings());
  const cashCounted = counting ? parseCountedCash(cashCountedRaw) : null;
  if (counting && cashCounted === null) {
    return {
      ok: false,
      code: CASH_COUNT_REQUIRED,
      error: 'Count the cash you are holding and enter the amount.',
    };
  }

  const closedAt = new Date();
  const updated = await prisma.dayShift.update({
    where: { id: open.id },
    data: { closedAt, closedById: userId },
  });
  void finalizeShiftAfterClockOut({
    shiftId: updated.id,
    userId,
    openedAt: open.openedAt,
    closedAt,
    cashCounted,
  }).catch((e) => console.warn('[shifts:clockOut] shift print failed:', e));
  return {
    id: updated.id,
    openedAt: updated.openedAt.toISOString(),
    closedAt: updated.closedAt?.toISOString() ?? null,
    openedById: updated.openedById,
    closedById: updated.closedById ?? null,
  };
}

ipcHandle('shifts:listOpen', async (_e) => {
  const open = await prisma.dayShift.findMany({ where: { closedAt: null } });
  return open.map((s: { openedById: number }) => s.openedById);
});

async function readSettings() {
  const base = await coreServices.readSettings();
  return presentSettingsForClient(base as Record<string, any>, {
    includePairingCode: true,
  });
}

ipcHandle('settings:get', async (_e) => {
  if (isSqliteLocked()) return withLicenseEdition({});
  const settings = withLicenseEdition({
    ...((await readSettings()) as Record<string, unknown>),
  }) as any;
  // This channel is public because every shell reads locale, currency and
  // feature flags before anyone logs in. The pairing code is the one field in
  // here that is a credential rather than configuration, so it goes only to an
  // admin — which is the only screen that displays it.
  if (
    settings?.security?.pairingCode &&
    getSession(_e.sender.id)?.role !== 'ADMIN'
  ) {
    settings.security = { ...settings.security };
    delete settings.security.pairingCode;
  }
  return settings;
});

ipcHandle('settings:update', async (_e, input) => {
  await assertMaySaveSettings(_e.sender.id, input);
  const fiscalWasEnabled = fiscalEnabledOf(await coreServices.readSettings());
  // Merge and persist in SyncState, so admin changes survive restarts
  const merged = await coreServices.updateSettings(input);
  await auditFiscalToggle({
    wasEnabled: fiscalWasEnabled,
    settings: merged,
    actorUserId: getSession(_e.sender.id)?.userId,
    source: 'till',
  });
  if (
    (input as any)?.host &&
    Object.prototype.hasOwnProperty.call((input as any).host, 'openAtLogin')
  ) {
    applyOpenAtLogin(isOpenAtLoginEnabled(merged));
  }
  // Also reflect table areas into Area table if provided
  if (Array.isArray((input as any).tableAreas)) {
    await syncTableAreasToDb((input as any).tableAreas);
  }
  const latest = await readSettings();
  try {
    broadcastSettingsChanged(settingsChangeFromHost(latest));
  } catch {
    // tablets still pick this up on the next catchup
  }
  return latest;
});

ipcHandle('network:getIps', async () => {
  return listLanIpv4Addresses();
});

// Cash declared to the tax service (see `/fiscal/cash-declaration`).
ipcHandle('fiscal:declareCash', async (_e, input, ctx) => {
  const { declareCash } = await import('./services/fiscal/cashDrawer');
  return declareCash((await readSettings()) as any, {
    ...(input || {}),
    actorUserId: ctx?.session?.userId ?? null,
  });
});

ipcHandle('settings:testFiscalConnection', async () => {
  const settings = await coreServices.readSettings();
  return await testFiscalConnection(settings as any);
});

ipcHandle('settings:getFiscalTokenHint', async () => {
  const settings = await coreServices.readSettings();
  return getFiscalTokenHint(settings as any);
});

ipcHandle('settings:testFiscalMinimalInvoice', async () => {
  const settings = await coreServices.readSettings();
  return await testMinimalCloudInvoice(settings as any);
});

/**
 * Payments whose fiscal outcome we could not determine. Each one is a sale
 * that may or may not already exist at the tax service, so it is held out
 * of the retry loop until an admin has checked easyPos.
 */
ipcHandle('status:lights', async () => {
  const { readStatusLights } = await import('./services/statusLightsRead');
  return readStatusLights();
});

ipcHandle('settings:listFiscalReviews', async () => {
  return listFiscalReviewsForAdmin();
});

ipcHandle('settings:resolveFiscalReview', async (_e, payload) => {
  const result = await resolveFiscalReviewForAdmin(payload as any);
  if (result.ok) {
    logSecurityEvent('fiscal_review_resolved', {
      senderId: _e.sender.id,
      userId: getSession(_e.sender.id)?.userId,
      idempotencyKey: String((payload as any)?.idempotencyKey || ''),
      resolution: String((payload as any)?.resolution || ''),
      // What the person found and did (the guided fix asks for it).
      note: String((payload as any)?.note || '').slice(0, 500) || undefined,
    });
  }
  return result;
});

ipcHandle('settings:setPrinter', async (_e, payload) => {
  const _ = SetPrinterInputSchema.parse(payload);
  const current = await readSettings();
  const merged = { ...current, printer: { ...current.printer, ..._ } } as any;
  await prisma.syncState.upsert({
    where: { key: 'settings' },
    create: { key: 'settings', valueJson: merged },
    update: { valueJson: merged },
  });
  return merged;
});

ipcHandle('settings:testPrint', async () => {
  try {
    const settings = await readSettings();
    const profile = pickActiveReceiptProfile(settings as any);
    if (!profile) return false;
    const r = await testPrintWithProfile(profile, settings as any);
    if (!r.ok) {
      const c = classifyPrinterError(r.error);
      broadcastPrinterEvent({
        level: 'error',
        kind: c.kind,
        message: c.userMessage,
        detail: r.error,
        at: Date.now(),
      });
    }
    return r.ok;
  } catch {
    return false;
  }
});

// Test-print to a SPECIFIC profile (network/USB/serial) without
// persisting anything. Powers the per-profile "Test print" button on
// the Admin → Settings → Printer screen so an admin can validate
// IP/port/USB/serial changes BEFORE saving them.
ipcHandle(
  'settings:testPrintProfile',
  async (_evt, profile): Promise<{ ok: boolean; error?: string }> => {
    try {
      if (!profile || typeof profile !== 'object') {
        return { ok: false, error: 'Missing printer profile.' };
      }
      const settings = await readSettings();
      return await testPrintWithProfile(profile, settings as any);
    } catch (e: any) {
      return {
        ok: false,
        error: String(e?.message || e || 'Test print failed'),
      };
    }
  },
);

ipcHandle('settings:testPrintVerbose', async () => {
  try {
    const settings = await readSettings();
    const profile = pickActiveReceiptProfile(settings as any);
    if (!profile) {
      return { ok: false, error: 'No printer configured' };
    }
    const r = await testPrintWithProfile(profile, settings as any);
    if (!r.ok) {
      const c = classifyPrinterError(r.error);
      broadcastPrinterEvent({
        level: 'error',
        kind: c.kind,
        message: c.userMessage,
        detail: r.error,
        at: Date.now(),
      });
    }
    return r;
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e || 'Unknown error') };
  }
});

ipcHandle('printer:list', async () => {
  return listHostSystemPrinters();
});

ipcHandle('printer:scanNetwork', async () => {
  try {
    const { scanNetworkPrinters } = await import(
      './services/networkPrinterScan'
    );
    return await scanNetworkPrinters();
  } catch (e: any) {
    console.warn('[Printer] scanNetwork failed:', e?.message || e);
    return [];
  }
});

ipcHandle('printer:listSerialPorts', async () => {
  try {
    const { listSerialPorts } = await import('./serial');
    return await listSerialPorts();
  } catch (e: any) {
    // Most common: serialport native bindings not rebuilt for Electron yet.
    console.warn('[Printer] listSerialPorts failed:', e?.message || e);
    return [];
  }
});

ipcHandle('offline:getStatus', async () => {
  const queued = await prisma.printJob
    .count({
      where: { status: { in: ['RETRY', 'QUEUED'] as any } },
    })
    .catch(() => 0);
  return { queued };
});

// PR 3: expose the printer-retry queue so a future "Pending prints"
// admin UI (or a sync-status badge) can list and cancel pending
// retries. Read-only listing is safe to leave open; cancel requires
// at least an admin role check at the IPC boundary so a compromised
// renderer can't silently drop the kitchen's tickets — for now we
// gate it behind requireAuth which already exists upstream of these
// handlers (callers from the staff UI will pass through that path).
ipcHandle('print:listRetries', async () => {
  const rows = await prisma.printJob
    .findMany({
      where: { status: { in: ['RETRY', 'FAILED'] as any } },
      orderBy: [{ status: 'asc' }, { nextAttemptAt: 'asc' }, { id: 'desc' }],
      take: 100,
    })
    .catch(() => []);
  return rows.map((r: any) => ({
    id: Number(r.id),
    status: String(r.status),
    type: String(r.type),
    attempts: Number(r.attempts || 0),
    lastError: r.lastError ? String(r.lastError) : null,
    nextAttemptAt: r.nextAttemptAt
      ? new Date(r.nextAttemptAt).toISOString()
      : null,
    printerProfileId: r.printerProfileId ? String(r.printerProfileId) : null,
    createdAt: new Date(r.createdAt).toISOString(),
  }));
});

ipcHandle('print:cancelRetry', async (_e, payload) => {
  const id = Number((payload as any)?.id || 0);
  if (!id) return { ok: false, error: 'missing id' };
  await prisma.printJob
    .update({
      where: { id },
      data: {
        status: 'FAILED' as any,
        lastError: 'cancelled by user',
        nextAttemptAt: null,
      } as any,
    })
    .catch(() => {});
  return { ok: true };
});

// Kitchen slips that have not printed; any POS staff may reprint one.
ipcHandle('print:listStationJobs', async (_e, _input, ctx) =>
  listStationPrintJobs({
    userId: Number(ctx?.session?.userId || 0),
    role: ctx?.session?.role,
  }),
);
ipcHandle('print:reprintStationJob', async (_e, payload, ctx) => {
  const id = Number((payload as any)?.id || 0);
  const r = await reprintStationPrintJob(id, {
    userId: Number(ctx?.session?.userId || 0),
    role: ctx?.session?.role,
  });
  if (r.ok) {
    logSecurityEvent('print_job_reprinted', {
      jobId: id,
      userId: ctx?.session?.userId ?? null,
    });
  }
  return r;
});

ipcHandle('system:openExternal', async (_e, payload) => {
  try {
    const { openExternalUrl } = await import('./services/openExternalUrl');
    return await openExternalUrl(String((payload as any)?.url || ''));
  } catch {
    return false;
  }
});

ipcHandle('billing:getStatus', async () => {
  return licenseToBillingDto(await getLicenseStatus());
});

ipcHandle('billing:getStatusLive', async () => {
  return licenseToBillingDto(await getLicenseStatus({ live: true }));
});

ipcHandle('billing:createCheckoutSession', async () => {
  return { error: 'Subscribe from the license screen with your billing email' };
});

ipcHandle('billing:createPortalSession', async () => {
  const r = await createPortalSession();
  if (r.error) return r;
  const url = await openStripeHostedUrl(r.url);
  if (!url) return { error: 'Could not open billing portal' };
  return { url };
});

ipcHandle('license:getStatus', async (_e, _input, ctx) => {
  return licenseStatusForRenderer(
    await getLicenseStatus(),
    ctx.session?.role === 'ADMIN',
  );
});

ipcHandle('license:setDevEdition', async (_e, input) => {
  const r = setUnpackagedDevEdition((input as any)?.edition);
  if (r.ok) broadcastLicenseUpdated();
  return r;
});

ipcHandle('license:getPlans', async () => {
  return await getBillingPlans();
});

ipcHandle('license:createCheckout', async (_e, input) => {
  const email = String((input as any)?.email || '').trim();
  const r = await createCheckout({
    email,
    name: String((input as any)?.name || '').trim(),
    phone: String((input as any)?.phone || '').trim(),
    businessName: String((input as any)?.businessName || '').trim(),
    edition: String((input as any)?.edition || '').trim(),
  });
  if (r.needsPaymentUpdate && r.emailed) {
    return { needsPaymentUpdate: true, emailed: true };
  }
  if (r.error) return r;
  const url = await openStripeHostedUrl(r.url);
  if (r.url && !url) {
    return { error: 'Billing returned an unexpected URL' };
  }
  return { ...r, url };
});

ipcHandle('license:activateSession', async (_e, input) => {
  const sessionId = String((input as any)?.sessionId || '').trim();
  const r = await activateSession(sessionId);
  if (r.ok) await afterLicenseUnlocked();
  else if (r.portalUrl) await openStripeHostedUrl(r.portalUrl);
  return r.ok ? { ok: true as const } : { ok: false as const, error: r.error };
});

ipcHandle('license:activateKey', async (_e, input) => {
  const key = String((input as any)?.key || '').trim();
  const r = await activateKey(key);
  if (r.ok) await afterLicenseUnlocked();
  return r;
});

ipcHandle('license:restore', async (_e, input) => {
  const email = String((input as any)?.email || '').trim();
  return await restoreByEmail(email);
});

ipcHandle('license:createPortalSession', async () => {
  const r = await createPortalSession();
  if (r.error) return r;
  const url = await openStripeHostedUrl(r.url);
  if (!url) return { error: 'Could not open billing portal' };
  return { url };
});

// The payment screen opened: open the easyPos connection while the waiter
// enters the tender, so the invoice does not wait on a TLS handshake.
ipcHandle('tickets:preparePayment', async (_e, input) => {
  const settings = await coreServices.readSettings();
  void warmFiscalConnection(settings as any).catch(() => undefined);
  return preparePaymentAnswer(settings, input);
});

// Print ticket over ESC/POS
const ticketsPrintHandler = async (
  _e: any,
  input: any,
  ctx: any,
): Promise<any> => {
  const idempotencyKey = String((input as any)?.idempotencyKey ?? '').trim();
  if (idempotencyKey) {
    const existing = await prisma.printJob
      .findFirst({
        where: { idempotencyKey } as any,
      })
      .catch(() => null);
    if (existing) {
      // Same logical payment/print already recorded — retries must not
      // duplicate notifications, audit PrintJobs, or dispatch again.
      // Still free the table if the first attempt died after the PrintJob.
      await ensureSettledSaleFromPrintJob(existing as any).catch(() => null);
      // Only what is stored under this key counts (`paymentSettle.ts`).
      const answer = await answerRecordedRequest(existing as any, {
        area: input?.area,
        tableLabel: input?.tableLabel,
      });
      if (!answer.ok) {
        logSecurityEvent('payment_key_reused', {
          userId: ctx?.session?.userId ?? null,
          area: String(input?.area || ''),
          tableLabel: String(input?.tableLabel || ''),
        });
      }
      return answer;
    }
  }

  let area = String(input?.area || '');
  let tableLabel = String(input?.tableLabel || '');
  let items = (input?.items as any[]) || [];
  const recordOnly = Boolean((input as any)?.recordOnly);
  if (!area || !tableLabel || items.length === 0) return false;
  // A reprint prints the till's stored receipt of the sale it names; tax
  // codes in any other request are dropped (`receiptReprint.ts`).
  {
    const reprint = await resolveDeviceReprint({
      meta: (input as any)?.meta,
      area: (input as any)?.area,
      tableLabel: (input as any)?.tableLabel,
    });
    if (reprint.kind === 'refuse') {
      return {
        ok: false,
        code: reprint.code,
        error: reprint.error,
        permanent: true,
      } as any;
    }
    if (reprint.kind === 'print') {
      area = String(reprint.payload.area || area);
      tableLabel = String(reprint.payload.tableLabel || tableLabel);
      items = reprint.payload.items || [];
      input = {
        ...(input as any),
        area,
        tableLabel,
        items,
        covers: reprint.payload.covers ?? null,
        note: reprint.payload.note ?? null,
        meta: reprint.payload.meta,
      };
    } else {
      input = {
        ...(input as any),
        meta: stripClientFiscalMeta((input as any)?.meta),
      };
    }
  }
  // A kitchen slip prints what its Send put on the bill, or nothing
  // (`orderSlip.ts`).
  {
    const slip = await checkOrderSlip({
      area,
      tableLabel,
      meta: (input as any)?.meta,
    });
    if (slip.kind === 'refuse') {
      console.warn(`[print] ${area} ${tableLabel}: ${slip.error}`);
      return false;
    }
    if (slip.kind === 'print') items = slip.items;
    // A bill prints the table's own unpaid lines, or nothing; only known
    // kinds print at all (`billSlip.ts`).
    const bill = await checkBillSlip({
      area,
      tableLabel,
      meta: (input as any)?.meta,
      items,
    });
    if (bill.kind === 'refuse') {
      console.warn(`[print] ${area} ${tableLabel}: ${bill.error}`);
      return false;
    }
    if (bill.kind === 'print') {
      items = bill.items as any[];
      await recordBillEvent({
        kind: 'BILL_PRINTED',
        area,
        tableLabel,
        actorUserId:
          Number(ctx?.session?.userId || 0) ||
          Number((input as any)?.meta?.userId || 0) ||
          null,
        amount: bill.amount,
        source: 'till',
        details: { lines: billEventLines(bill.items) },
      });
    }
  }
  const kindHint = String((input as any)?.meta?.kind || '').toUpperCase();

  const runPrint = async () => {
    // Use internal settings (includes fiscal auth token). `readSettings()`
    // strips secrets before sending to the renderer.
    const settings = await coreServices.readSettings();
    let fiscalExtra:
      | { fiscalPending?: boolean; fiscalMessage?: string }
      | undefined;

    // Local-first: print directly via local PrintJob
    const requested = {
      area,
      tableLabel,
      covers: input?.covers ?? null,
      items,
      note: input?.note ?? null,
      userName: input?.userName || undefined,
      meta: (input as any)?.meta ?? undefined,
    } as any;

    // The renderer's totals are a display value. Recompute from the line
    // items we are about to print before any of it becomes a receipt, an
    // audit row, or a fiscal record.
    const enforcedTotals = await enforceAuthoritativePaymentTotals(
      requested,
      settings as any,
      'ipc',
    );
    // The sale is credited to the signed-in user and dated by this
    // till's clock (`paymentStamp.ts`).
    let payload = await stampPaymentForSession(
      enforcedTotals.payload,
      ctx?.session?.userId,
    );
    const meta = (payload?.meta as any) || null;
    if (enforcedTotals.mismatch) {
      broadcastPrinterEvent({
        level: 'warn',
        kind: 'totals',
        message: 'Payment was corrected from the menu and the ticket items.',
        detail: enforcedTotals.mismatch,
        at: Date.now(),
        context: { area, tableLabel, kind: 'PAYMENT' },
      });
    }

    // A discounted payment is an admin-visible notice on the till and on a
    // phone. Skip Reports reprints — that sale was already recorded.
    try {
      await notifyPaymentDiscount({ area, tableLabel, meta });
    } catch {
      // do not block printing/logging
    }
    // Unusual-activity checks (many discounts, service charge removed),
    // the same ones a payment from a phone gets (`fraudAlerts.ts`).
    await checkPaymentForAlerts({
      actorUserId:
        Number(ctx.session?.userId || 0) || Number(meta?.userId || 0),
      area,
      tableLabel,
      meta,
    });

    const kind = String(meta?.kind || '').toUpperCase();
    let payOwnerId: number | null = null;
    let paySitting: CurrentSitting | undefined;
    if (kind === 'PAYMENT' && !isPaymentReprint(meta)) {
      const exists = await checkFloorTable(area, tableLabel);
      if (!exists.ok) {
        return {
          ok: false,
          code: exists.code,
          error: exists.error,
          permanent: true,
        } as any;
      }
      if (!(await tableIsOpenForPayment(area, tableLabel))) {
        return tableAlreadyPaidResult();
      }
      // Owner, cashier or admin only (`paymentOwnership.ts`).
      if (!isStoreCounterArea(area) && ctx?.session) {
        const owns = await checkPaymentOwnership({
          area,
          tableLabel,
          actorUserId: Number(ctx.session.userId),
          actorRole: ctx.session.role,
        });
        if (!owns.ok) return owns as any;
        payOwnerId = owns.ownerId;
        paySitting = owns.sitting;
      }
      const approvalRefused = await checkPaymentApproval({
        settings,
        meta,
        actorIsAdmin: ctx?.session?.role === 'ADMIN',
        // One approval, one payment (see `approvalUse.ts`).
        // Bound to what the manager approved, and to this payment's
        // adjustments and bill (`approvalPurpose.ts`).
        approvalIsValid: async (token, adminId) => {
          const grant = verifyApprovalToken(token);
          if (
            grant?.purpose &&
            !purposeAllowsPayment(grant.purpose, {
              settings,
              area,
              tableLabel,
              meta: payload.meta,
            })
          ) {
            return false;
          }
          return claimApprovalFor(
            token,
            adminId,
            approvalScope(
              'PAYMENT',
              area,
              tableLabel,
              paymentApprovalFingerprint(settings, payload.meta),
            ),
            idempotencyKey,
            { anyKeyInScope: true },
          );
        },
      });
      if (approvalRefused) return approvalRefused;
      if (meta) delete meta.managerApprovalToken;
      // Cash and card: exact against the till's total
      // (`@shared/paymentSplits`).
      const splitOk = normalizePaymentSplit(payload.meta || {});
      if (!splitOk.ok) {
        return {
          ok: false,
          code: INVALID_SPLIT,
          error: splitOk.error,
          permanent: true,
        } as any;
      }
      payload = { ...payload, meta: splitOk.meta };
      // The tip: on the payment, never in the sale (`@shared/tips`).
      const tipOk = normalizeTip(payload.meta || {});
      if (!tipOk.ok) {
        return {
          ok: false,
          code: INVALID_TIP,
          error: tipOk.error,
          permanent: true,
        } as any;
      }
      // Cash handed over and change, for the record and the receipt.
      payload = { ...payload, meta: withCashTender(tipOk.meta) };
      // Albania's cash cap, before anything is taken (`@shared/cashLimit`).
      const cashCap = checkCashLimit(settings, payload.meta);
      if (!cashCap.ok) return cashCap as any;
      // Key present, every line on the menu or the bill, and a seat's
      // share only for what the bill has (`paymentLines.ts`).
      const linesRefused = await checkPaymentLines({
        area,
        tableLabel,
        items: payload.items,
        closeTable: paymentShouldCloseTable(meta),
        idempotencyKey,
        refusedLines: enforcedTotals.refusedLines,
        sitting: paySitting,
      });
      if (linesRefused) return linesRefused as any;
      if (paymentShouldCloseTable(meta)) {
        const stale = await findStaleBillPayment({
          area,
          tableLabel,
          items: payload.items,
          sitting: paySitting,
        });
        if (stale) return stale;
      }
      // A second Pay tap for this sitting gets a new docId, so an invoice
      // left behind by an interrupted attempt must be found here.
      // Fiskalizimi can be switched off for one waiter: the sale is then
      // held as not yet fiscalised (`waiterFiscal.ts`).
      const fiscalSettings = settings;
      const waiterHold = await waiterFiscalHold(
        settings,
        Number(ctx?.session?.userId || 0) || Number(meta?.userId || 0) || null,
      );
      const sitting = await sittingFiscalGate({
        settings: fiscalSettings,
        area,
        tableLabel,
        meta,
        idempotencyKey,
      });
      if (sitting.kind === 'blocked') {
        broadcastPrinterEvent({
          level: 'error',
          kind: 'fiscal',
          message: sitting.message,
          detail: sitting.message,
          at: Date.now(),
          context: { area, tableLabel, kind: 'PAYMENT' },
        });
        return {
          ok: false,
          code: sitting.code,
          error: sitting.message,
          ...(sitting.retryable ? {} : { permanent: true }),
        };
      }
      const outcome = await fiscalizePaymentOnce(
        payload,
        fiscalSettings as any,
        {
          idempotencyKey: idempotencyKey || undefined,
          adoptDocId: sitting.adoptDocId,
          holdReason: sitting.holdReason ?? waiterHold,
          ...(!sitting.holdReason && waiterHold
            ? { holdKind: 'fiscal-off' as const }
            : {}),
        },
      );
      if (outcome.kind === 'needs-review') {
        // The invoice waits for a person in Settings › Fiskalizimi, but the
        // sale is taken and the table closes: the fiscal state must never
        // block a payment (QA v0.2.103, H1). Admins were already notified.
        broadcastPrinterEvent({
          level: 'warn',
          kind: 'fiscal',
          message: outcome.message,
          detail: outcome.message,
          at: Date.now(),
          context: { area, tableLabel, kind: 'PAYMENT' },
        });
      }
      if (outcome.kind === 'rejected') {
        broadcastPrinterEvent({
          level: 'error',
          kind: 'fiscal',
          message: outcome.message,
          detail: outcome.message,
          at: Date.now(),
          context: { area, tableLabel, kind: 'PAYMENT' },
        });
        // Nothing was filed, but the same request will be refused again
        // until the configuration is fixed. Park it where an admin can see
        // it and release it, rather than retrying it into the ground.
        return {
          ok: false,
          code: 'FISCAL_REJECTED',
          error: outcome.message,
          permanent: true,
        };
      }
      if (outcome.kind === 'retryable') {
        broadcastPrinterEvent({
          level: 'error',
          kind: 'fiscal',
          message: outcome.message,
          detail: outcome.message,
          at: Date.now(),
          context: { area, tableLabel, kind: 'PAYMENT' },
        });
        try {
          const uid = Number(meta?.userId || 0);
          if (uid) {
            await prisma.notification.create({
              data: {
                userId: uid,
                type: 'OTHER' as any,
                message: `Fiskalizimi failed on ${area} Table ${tableLabel}: ${outcome.message}`,
              } as any,
            });
          }
        } catch {
          // ignore
        }
        // Same shape as the LAN `/print/ticket` 502 so the renderer can
        // keep the table open instead of treating this as a printer hiccup.
        if (outcome.message === TILL_BUSY_MESSAGE) {
          return { ok: false, code: TILL_BUSY, error: TILL_BUSY_MESSAGE };
        }
        return {
          ok: false,
          code: 'FISCAL_FAILED',
          error: staffSafeMessage(outcome.message, { payment: true }),
        };
      }
      payload = outcome.payload;
      if (outcome.kind === 'deferred' || outcome.kind === 'needs-review') {
        fiscalExtra = {
          fiscalPending: true,
          fiscalMessage: outcome.message,
        };
      }
      const fiscalWarning = String(
        (payload as any)?.meta?.fiscalWarning || '',
      ).trim();
      if (fiscalWarning) {
        broadcastPrinterEvent({
          level: 'warn',
          kind: 'fiscal',
          message: fiscalWarning,
          detail: fiscalWarning,
          at: Date.now(),
          context: { area, tableLabel, kind: 'PAYMENT' },
        });
      }
    }

    // recordOnly = store receipt snapshot for history without printing.
    if (recordOnly) {
      try {
        await persistReceiptAudit({
          payload,
          idempotencyKey: idempotencyKey || undefined,
          status: 'SENT',
          settings,
        });
      } catch (e: any) {
        if (!(e?.code === 'P2002' && idempotencyKey)) return false;
      }
      if (kind === 'PAYMENT') {
        const closeTable = paymentShouldCloseTable(payload?.meta);
        if (!isPaymentReprint(meta)) {
          await settleTableAfterPayment({
            area,
            tableLabel,
            closeTable,
            items: payload.items,
            userId: Number(ctx?.session?.userId || 0),
            paymentKey: idempotencyKey,
          });
        }
        return paymentPrintAccepted(true, closeTable, fiscalExtra);
      }
      return true;
    }

    // All the actual ESC/POS dispatch + routing lives in
    // `printDispatcher.ts`. This handler keeps only the side effects:
    // notifications + PrintJob history record.
    const reportDispatchFailure = async (result: DispatchResult) => {
      if (result.ok) return;
      const failCount = result.failures;
      const firstErr = result.firstError ?? null;
      const c = classifyPrinterError(firstErr);
      broadcastPrinterEvent({
        // Payment already passed fiscalization — the till must not look
        // like the sale failed just because the receipt printer is down.
        level: kind === 'PAYMENT' ? 'warn' : 'error',
        kind: c.kind,
        message:
          kind === 'PAYMENT'
            ? 'Payment recorded. Receipt will print when the printer is back.'
            : c.userMessage,
        detail: firstErr,
        at: Date.now(),
        context: { area, tableLabel, kind, failures: failCount },
      });
      try {
        const uid = Number((payload as any)?.meta?.userId || 0);
        if (uid) {
          const msg =
            failCount > 1
              ? `${c.userMessage} (${failCount} print jobs failed)`
              : c.userMessage;
          await prisma.notification.create({
            data: { userId: uid, type: 'OTHER' as any, message: msg } as any,
          });
        }
      } catch {
        // ignore
      }
    };

    /** The receipt job's id when this call created it (not a replay). */
    const persistAudit = async (
      status: 'SENT' | 'FAILED',
    ): Promise<number | null> => {
      try {
        const saved = await persistReceiptAudit({
          payload,
          idempotencyKey: idempotencyKey || undefined,
          status,
          settings,
        });
        return saved?.duplicate ? null : (saved?.printJobId ?? null);
      } catch (e: any) {
        if (e?.code === 'P2002' && idempotencyKey) {
          // Concurrent identical payment — treat as success (other call won).
          return null;
        }
        // This row is the receipt PrintJob and the Order/Payment ledger.
        // Losing it silently used to mean a payment that existed only on
        // paper (and, once fiscalized, only at the tax service).
        const detail = String(e?.message || e);
        broadcastPrinterEvent({
          level: 'error',
          kind: 'audit',
          message: 'The receipt record could not be saved.',
          detail,
          at: Date.now(),
          context: { area, tableLabel, kind },
        });
        await reportAuditWriteFailure({
          area,
          tableLabel,
          actorUserId: Number((payload as any)?.meta?.userId || 0) || undefined,
          error: detail,
        });
        return null;
      }
    };

    const dispatchOpts = { persistRetryOnTransientFailure: true };

    if (paymentPrintWaitsForPrinters(kind)) {
      if (kind === 'PAYMENT' && !isPaymentReprint(meta) && ctx?.session) {
        await notifyOwnerOfPayment({
          area,
          tableLabel,
          ownerId: payOwnerId,
          actorUserId: Number(ctx.session.userId),
        });
      }
      // Record the sale and settle the table under the table lock, then
      // print once it is released (Audit M3): a slow printer no longer
      // keeps waiters' phones off this table.
      const printJobId = await persistAudit('SENT');
      const closeTable = paymentShouldCloseTable(payload?.meta);
      if (kind === 'PAYMENT' && !isPaymentReprint(meta)) {
        await settleTableAfterPayment({
          area,
          tableLabel,
          closeTable,
          items: payload.items,
          userId: Number(ctx?.session?.userId || 0),
          paymentKey: idempotencyKey,
        });
      }
      return afterPaymentLock(async () => {
        const result: DispatchResult = await dispatchTicket(
          payload,
          settings as any,
          { ...dispatchOpts, skipIfPrinterDown: true },
        );
        await reportDispatchFailure(result);
        if (!result.ok) await markReceiptPrintFailed(printJobId);
        return paymentPrintAccepted(result.ok, closeTable, fiscalExtra);
      });
    }

    // Kitchen / station chits: claim the idempotency key, then print
    // without holding Send on every printer's connect timeout. The same
    // order sent again prints as a copy (`slipRepeat.ts`).
    await markRepeatedKitchenSlip(payload);
    await persistAudit('SENT');
    fireDispatchTicket(payload, settings as any, dispatchOpts, (result) => {
      void reportDispatchFailure(result);
    });
    return true;
  };

  if (kindHint === 'PAYMENT') {
    return withPaymentLockThen(area, tableLabel, runPrint);
  }
  return finishAfterPaymentLock(await runPrint());
};
// A stalled ledger answers "the till is busy" (retryable; the replay is
// deduped by its key), never the ORM's text (`@shared/staffError`).
ipcHandle('tickets:print', async (e, input, ctx) => {
  try {
    return await ticketsPrintHandler(e, input, ctx);
  } catch (err) {
    if (!isDatabaseError(err)) throw err;
    noteDatabaseBusy();
    console.error('[tickets:print] database busy', err);
    return { ok: false, code: TILL_BUSY, error: TILL_BUSY_MESSAGE };
  }
});

// Waiter-facing ticket lists (receipt-style) - Local-first: always use local DB
ipcHandle('reports:listMyActiveTickets', async (_e, input, ctx) => {
  return await listMyActiveTickets(resolveActorUserId(ctx, input?.userId));
});

ipcHandle('reports:listMyPaidTickets', async (_e, input, ctx) => {
  return await listMyPaidTickets(
    resolveActorUserId(ctx, input?.userId),
    input?.q,
    input?.limit,
  );
});

// Voided tickets/items report - Local-first
ipcHandle('reports:listMyVoidedTickets', async (_e, input, ctx) => {
  return await listMyVoidedTickets(
    resolveActorUserId(ctx, input?.userId),
    input?.limit,
  );
});

ipcHandle('reports:printMyDaySummary', async (_e, input, ctx) => {
  const userId = resolveActorUserId(ctx, input?.userId);
  if (!userId) return { ok: false, error: 'unauthorized' };
  return await printMyDaySummary(userId);
});

// Persist open tables in SyncState - Local-first: always use local DB
ipcHandle('tables:setOpen', async (_e, input, ctx) => {
  const area = String(input?.area || '');
  const label = String(input?.label || '');
  const open = Boolean(input?.open);
  assertStoreCounterAllowed(area);
  // Only tables on the floor plan can be opened (`floorTables.ts`).
  if (open && !(await checkFloorTable(area, label)).ok) return false;
  // A table with unpaid items is not freed here (`tableClose.ts`).
  return setTableOpenGuarded({
    area,
    label,
    open,
    options: { intentAt: resolveHostIntent(input || {}) },
    actor: ctx?.session
      ? { userId: ctx.session.userId, role: String(ctx.session.role || '') }
      : null,
    source: 'till',
  });
});

// Local-first: always use local occupancy rows for open tables
ipcHandle('tables:listOpen', async (_e) => {
  return coreServices.listOpenTables();
});

ipcHandle('tables:getFloorSnapshot', async (_e, input) => {
  const area = String(input?.area || '').trim();
  // A Store till reads its own `Store` bill through here (ticketRead falls
  // back to the floor snapshot); only the restaurant floor is plan-gated.
  assertStoreCounterAllowed(area);
  return getFloorSnapshot(area || undefined);
});

// Local-first: always use local transfer
ipcHandle('tables:transfer', async (_e, payload, ctx) => {
  try {
    assertDiningFloorEnabled();
    const input = TransferTableInputSchema.parse(payload);
    // The payload's actor is a claim. A waiter may only act as themselves;
    // the actor's role is read from the DB inside `transferTableLocal`.
    if (!actorIdentityAllows(ctx, input.actorUserId)) {
      return { ok: false, error: 'forbidden' };
    }
    return await transferTableLocal({
      fromArea: input.fromArea,
      fromLabel: input.fromLabel,
      toArea: input.toArea,
      toLabel: input.toLabel,
      toUserId: input.toUserId,
      actorUserId: resolveActorUserId(ctx, input.actorUserId),
      idempotencyKey: input.idempotencyKey,
      source: 'till',
    });
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e || 'Transfer failed') };
  }
});

// Menu syncing from remote URL removed: business admins manage menu directly.

ipcHandle('menu:listCategoriesWithItems', async (_e) => {
  return listMenuCategoriesForClient();
});

ipcHandle('menu:createCategory', async (_e, payload) => {
  const input = CreateMenuCategoryInputSchema.parse(payload);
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
  return { id: created.id };
});

ipcHandle('menu:updateCategory', async (_e, payload) => {
  const input = UpdateMenuCategoryInputSchema.parse(payload);
  const data: any = {
    ...(typeof input.name === 'string' ? { name: input.name.trim() } : {}),
    ...(typeof input.sortOrder === 'number'
      ? { sortOrder: input.sortOrder }
      : {}),
    ...((input as any).color !== undefined
      ? { color: (input as any).color }
      : {}),
    ...(input.icon !== undefined
      ? { icon: categoryIconOrNull(input.icon) }
      : {}),
    ...(typeof input.active === 'boolean' ? { active: input.active } : {}),
    ...((input as any).kdsStation !== undefined
      ? { kdsStation: (input as any).kdsStation }
      : {}),
  };
  await prisma.category.update({
    where: { id: input.id },
    data,
  });
  if ((input as any).kdsStation) {
    await prisma.menuItem.updateMany({
      where: { categoryId: input.id },
      data: { station: (input as any).kdsStation },
    });
  }
  return true;
});

ipcHandle('menu:deleteCategory', async (_e, payload) => {
  const id = Number((payload as any)?.id || 0);
  if (!id) return false;
  await prisma.category
    .update({ where: { id }, data: { active: false } as any })
    .catch(() => null);
  await prisma.menuItem
    .updateMany({ where: { categoryId: id }, data: { active: false } as any })
    .catch(() => null);
  return true;
});

ipcHandle('menu:createItem', async (_e, payload) => {
  return createMenuItemFromInput(payload);
});

ipcHandle('menu:updateItem', async (_e, payload) => {
  return updateMenuItemFromInput(payload);
});

ipcHandle('menu:deleteItem', async (_e, payload) => {
  const id = Number((payload as any)?.id || 0);
  if (!id) return false;
  await prisma.menuItem
    .update({ where: { id }, data: { active: false } as any })
    .catch(() => null);
  return true;
});

// Admin overview - Local-first: always use local DB
ipcHandle('admin:getOverview', async (_e) => {
  const todayStart = new Date(new Date().setHours(0, 0, 0, 0));
  const todayEnd = new Date(new Date().setHours(23, 59, 59, 999));
  const settings = await readSettings().catch(() => ({}));
  const fiscalVatEnabled = isVatEnabledFromSettings(settings);

  const [
    users,
    openShifts,
    openTables,
    lowStock,
    queued,
    menuSync,
    staffSync,
    revenueRows,
    coversRowsToday,
    reservationsToday,
  ] = await Promise.all([
    prisma.user.count({ where: { active: true } }),
    prisma.dayShift.count({ where: { closedAt: null } }),
    (async () => coreServices.countOpenTables().catch(() => 0))(),
    countLowStockMenuItems(prisma),
    prisma.printJob.count({ where: { status: 'QUEUED' } }).catch(() => 0),
    prisma.syncState
      .findUnique({ where: { key: 'menu:lastSync' } })
      .catch(() => null),
    prisma.syncState
      .findUnique({ where: { key: 'staff:lastSync' } })
      .catch(() => null),
    fetchPaidSales({ from: todayStart, to: todayEnd }),
    // Pull all cover writes that happened today. A waiter may save covers
    // multiple times for the same dining session (e.g. corrected from 4 → 5),
    // so we de-dupe per (area, label) keeping only the most recent write.
    prisma.covers
      .findMany({
        where: { createdAt: { gte: todayStart, lte: todayEnd } },
        select: { area: true, label: true, covers: true, createdAt: true },
        orderBy: { id: 'desc' },
      })
      .catch(
        () =>
          [] as {
            area: string;
            label: string;
            covers: number;
            createdAt: Date;
          }[],
      ),
    // Reservations for today's day-summary card on the admin overview.
    // Lightweight query — the table is small and we only need a handful of
    // fields. Cancelled rows are still pulled so we can show them in the
    // status breakdown, but they're excluded from cover totals below.
    prisma.reservation
      .findMany({
        where: { startsAt: { gte: todayStart, lte: todayEnd } },
        select: {
          status: true,
          startsAt: true,
          partySize: true,
          customerName: true,
          area: true,
          tableLabel: true,
        },
        orderBy: { startsAt: 'asc' },
        take: 1000,
      })
      .catch(
        () =>
          [] as {
            status: string;
            startsAt: Date;
            partySize: number;
            customerName: string;
            area: string;
            tableLabel: string | null;
          }[],
      ),
  ]);
  const { revenueNet: revenueTodayNet, revenueVat: revenueTodayVat } =
    sumPaidRevenue(revenueRows as any[], { vatEnabled: fiscalVatEnabled });

  // Sum the latest cover count per (area, label) for today so we report
  // "guests served today" rather than the total number of cover writes.
  const seenTables = new Set<string>();
  let coversToday = 0;
  for (const r of coversRowsToday as {
    area: string;
    label: string;
    covers: number;
  }[]) {
    const k = `${r.area}|${r.label}`;
    if (seenTables.has(k)) continue;
    seenTables.add(k);
    const n = Number(r.covers || 0);
    if (Number.isFinite(n) && n > 0) coversToday += n;
  }

  // Reservations day-summary: derive everything off the single small query
  // above so we don't fan out into multiple DB roundtrips.
  type ResRow = {
    status: string;
    startsAt: Date;
    partySize: number;
    customerName: string;
    area: string;
    tableLabel: string | null;
  };
  const resRows = reservationsToday as ResRow[];
  const reservationsByStatusToday: Record<string, number> = {
    BOOKED: 0,
    SEATED: 0,
    COMPLETED: 0,
    NO_SHOW: 0,
    CANCELLED: 0,
  };
  let reservationsCoversToday = 0;
  let reservationsCountedForCovers = 0;
  let upcomingCount = 0;
  let arrivedCount = 0; // reservations whose start time has passed today
  let noShowCount = 0;
  const nowMs = Date.now();
  let nextBooked: ResRow | null = null;
  for (const r of resRows) {
    const status = String(r.status || 'BOOKED').toUpperCase();
    if (
      Object.prototype.hasOwnProperty.call(reservationsByStatusToday, status)
    ) {
      reservationsByStatusToday[status] += 1;
    }
    // Cancelled bookings shouldn't inflate covers/avg-party.
    if (status !== 'CANCELLED') {
      const p = Number(r.partySize || 0);
      if (Number.isFinite(p) && p > 0) {
        reservationsCoversToday += p;
        reservationsCountedForCovers += 1;
      }
    }
    const tMs = new Date(r.startsAt).getTime();
    if (Number.isFinite(tMs)) {
      if (status === 'BOOKED' && tMs > nowMs) {
        upcomingCount += 1;
        if (!nextBooked || tMs < new Date(nextBooked.startsAt).getTime()) {
          nextBooked = r;
        }
      }
      // No-show rate denominator: reservations whose time has already passed
      // (BOOKED/SEATED/COMPLETED/NO_SHOW). Cancelled is excluded — it's not a
      // service event.
      if (
        tMs <= nowMs &&
        (status === 'BOOKED' ||
          status === 'SEATED' ||
          status === 'COMPLETED' ||
          status === 'NO_SHOW')
      ) {
        arrivedCount += 1;
        if (status === 'NO_SHOW') noShowCount += 1;
      }
    }
  }
  const reservationsAvgPartyToday =
    reservationsCountedForCovers > 0
      ? Math.round(
          (reservationsCoversToday / reservationsCountedForCovers) * 10,
        ) / 10
      : 0;
  const reservationsNoShowRateToday =
    arrivedCount > 0 ? Math.round((noShowCount / arrivedCount) * 100) : 0;

  return {
    activeUsers: users,
    openShifts,
    openOrders: openTables,
    lowStockItems: lowStock || 0,
    queuedPrintJobs: queued || 0,
    lastMenuSync: (menuSync as any)?.updatedAt?.toISOString?.() ?? null,
    lastStaffSync: (staffSync as any)?.updatedAt?.toISOString?.() ?? null,
    printerIp: process.env.PRINTER_IP ?? null,
    // The packaged app's own version (npm_package_version only exists
    // under `pnpm dev`, so a real till reported 0.1.0).
    appVersion: app.getVersion(),
    revenueTodayNet,
    revenueTodayVat,
    fiscalEnabled: fiscalVatEnabled,
    coversToday,
    reservationsTotalToday: resRows.length,
    reservationsCoversToday,
    reservationsAvgPartyToday,
    reservationsByStatusToday,
    reservationsUpcomingToday: upcomingCount,
    reservationsNoShowRateToday,
    nextReservationToday: nextBooked
      ? {
          timeIso: new Date(nextBooked.startsAt).toISOString(),
          customerName: String(nextBooked.customerName || ''),
          partySize: Number(nextBooked.partySize || 0),
          area: String(nextBooked.area || ''),
          tableLabel: nextBooked.tableLabel ?? null,
        }
      : null,
  };
});

ipcHandle('kds:openWindow', async () => {
  if (storePlanBlocksKds()) return false;
  createKdsWindow();
  return true;
});

ipcHandle('reservations:openWindow', async () => {
  if (storePlanBlocksReservations()) return false;
  createReservationWindow();
  return true;
});

// Reservations
//
// Authorization, validation, conflict-detection, and DTO mapping all live in
// `services/reservations.ts` so the LAN HTTP API (used by mobile clients) and
// the desktop IPC layer share the exact same behaviour.
ipcHandle('reservations:list', async (_e, input) => {
  assertReservationsEnabled();
  return reservationsService.listReservationsForDay(input || {});
});

ipcHandle('reservations:listCounts', async (_e, input) => {
  assertReservationsEnabled();
  return reservationsService.listReservationCounts(input || {});
});

ipcHandle('reservations:create', async (_e, input, ctx) => {
  assertReservationsEnabled();
  // The booking is recorded under whoever is signed in, as on the LAN route.
  return reservationsService.createReservation({
    ...(input || {}),
    createdById: resolveActorUserId(ctx, input?.createdById),
  });
});

ipcHandle('reservations:update', async (_e, input, ctx) => {
  assertReservationsEnabled();
  return reservationsService.updateReservation({
    ...(input || {}),
    actorId: resolveActorUserId(ctx, input?.actorId),
  });
});

ipcHandle('reservations:setStatus', async (_e, input, ctx) => {
  assertReservationsEnabled();
  return reservationsService.setReservationStatus({
    ...(input || {}),
    actorId: resolveActorUserId(ctx, input?.actorId),
  });
});

ipcHandle('reservations:delete', async (_e, input, ctx) => {
  assertReservationsEnabled();
  return reservationsService.deleteReservation({
    ...(input || {}),
    actorId: resolveActorUserId(ctx, input?.actorId),
  });
});

// Backups: create/list/restore (local SQLite)
ipcHandle('backups:list', async () => {
  return listDbBackups();
});

// Last automatic backup (`autoBackup.ts`), for Settings › Backups.
ipcHandle('backups:autoStatus', async () => {
  const { readAutoBackupStatus } = await import('./services/autoBackup');
  return await readAutoBackupStatus();
});

ipcHandle('backups:create', async () => {
  return await createDbBackupNow();
});

ipcHandle('backups:restore', async (_e, input) => {
  const name = String((input as any)?.name || '');
  return await restoreDbBackup(name);
});

async function getEnabledStations(): Promise<string[]> {
  try {
    const settings: any = await readSettings();
    return Array.from(enabledStationsFromSettings(settings));
  } catch {
    return [...ALL_KDS_STATIONS];
  }
}

async function isKdsMasterEnabled(): Promise<boolean> {
  try {
    const settings: any = await readSettings();
    return kdsMasterEnabledFromSettings(settings);
  } catch {
    return true;
  }
}

// Tickets logging
ipcHandle('tickets:log', async (_e, payload, ctx) => {
  try {
    // Rate limit declared in IPC_POLICIES.
    const { userId, area, tableLabel, covers, items, note } = payload || {};
    if (!userId || !area || !tableLabel) return false;
    assertStoreCounterAllowed(area);
    // The row this writes decides who owns the table and who gets credited
    // for the sale, and naming an admin here would skip the ownership check
    // below outright. Refuse rather than silently re-attribute, so the
    // renderer can surface it instead of the order quietly landing elsewhere.
    if (!actorIdentityAllows(ctx, userId)) {
      return {
        ok: false,
        error: 'Order does not match the signed-in user',
        code: 'ACTOR_MISMATCH',
      };
    }

    const idempotencyKey = String(
      (payload as any)?.idempotencyKey ?? '',
    ).trim();

    // Sanitize inputs
    const sanitizedArea = sanitizeString(area, 50);
    const sanitizedTableLabel = sanitizeString(tableLabel, 50);
    const sanitizedNote = note ? sanitizeString(note, 500) : null;
    const sanitizedCovers = covers ? sanitizeNumber(covers, 1, 999, 0) : null;

    // Validate items array
    if (!Array.isArray(items) || items.length === 0) return false;

    // Dedupe, closed-table check, ownership and the merge with the bill
    // already there: the same service the phone route uses. Compact and
    // KDS run after the lock so they do not stall the waiter's ACK.
    const kdsFireItems = Array.isArray((payload as any)?.kdsFireItems)
      ? ((payload as any).kdsFireItems as any[])
      : undefined;
    const sent = await recordTicketSend({
      userId: Number(userId),
      area: sanitizedArea,
      tableLabel: sanitizedTableLabel,
      covers: sanitizedCovers,
      items,
      note: sanitizedNote,
      idempotencyKey,
      stockConsumeLines: stockLinesFromPayload(
        (payload as any)?.stockConsumeLines,
      ),
      capturedAt: ticketCapturedAt(payload as any),
      addedItems: Array.isArray((payload as any)?.addedItems)
        ? (payload as any).addedItems
        : null,
    });
    // What became new on the bill, so a replay never cooks twice; older
    // clients without Send keys keep their own fire list.
    const logged =
      sent.ok && sent.written
        ? {
            ...sent,
            // An empty list means nothing new to cook. Never null: the KDS
            // reads a missing list as "the whole bill".
            kdsFireItems: sent.firedNow ?? kdsFireItems,
          }
        : sent;
    if (!logged || typeof logged !== 'object') return logged;
    if ('ok' in logged && logged.ok === false) return logged;
    if (!('written' in logged) || !logged.written) return { ok: true };
    const kdsFireForSend =
      'kdsFireItems' in logged ? logged.kdsFireItems : kdsFireItems;

    try {
      broadcastTicketsChanged({
        area: sanitizedArea,
        tableLabel: sanitizedTableLabel,
        userId: Number(userId),
      });
    } catch {
      // ignore — broadcasting is best-effort
    }

    void compactTicketLogSession(logged.sessionKey);
    void (async () => {
      try {
        if (!storePlanBlocksKds()) {
          await createKdsTicketFromLog({
            userId: Number(userId),
            area: sanitizedArea,
            tableLabel: sanitizedTableLabel,
            items: items ?? [],
            // The host's own "new on the bill" list, as the phone route uses.
            fireItems: kdsFireForSend,
            note: sanitizedNote,
            courseLabel:
              typeof (payload as any)?.kdsCourseLabel === 'string'
                ? (payload as any).kdsCourseLabel
                : null,
          });
        }
      } catch (e: any) {
        __kdsLastError = String(
          e?.message || e || 'Failed to create KDS ticket',
        );
        console.error('KDS create ticket failed', e);
        captureException(e instanceof Error ? e : new Error(String(e)), {
          context: 'tickets:log:KDS',
        });
      }
    })();
    return { ok: true };
  } catch (error: any) {
    captureException(
      error instanceof Error ? error : new Error(String(error)),
      {
        context: 'tickets:log',
        payload: {
          userId: payload?.userId,
          area: payload?.area,
          tableLabel: payload?.tableLabel,
        },
      },
    );
    throw error; // Re-throw to maintain existing error handling behavior
  }
});

ipcHandle('tickets:lineStatus', async (_e, input) => {
  const { kitchenStatusForTable } = await import(
    './services/lineKitchenStatus'
  );
  return kitchenStatusForTable(
    String(input?.area || ''),
    String(input?.tableLabel || ''),
  );
});

ipcHandle('tickets:getLatestForTable', async (_e, input) => {
  const area = String(input?.area || '');
  const tableLabel = String(input?.tableLabel || '');
  if (!area || !tableLabel) return null;
  // Scope to the current open sitting. TicketLog rows are cumulative
  // snapshots that survive payout — without occupancy, this would paint
  // the previous owner's items on a free table.
  const last = await findLatestTicketLogForCurrentSession(area, tableLabel);
  if (!last) return null;
  const items = asTicketLogItems(last.itemsJson);
  return {
    items,
    note: stripTransferTagsFromNote(last.note) || null,
    covers: last.covers ?? null,
    createdAt: ticketCreatedAtIso(last.createdAt),
    userId: last.userId,
  };
});

// Tooltip stats for a table: covers, first ticket time, latest total
ipcHandle('tickets:getTableTooltip', async (_e, input) => {
  return getTableTooltip(
    String(input?.area || ''),
    String(input?.tableLabel || ''),
  );
});

ipcHandle('tickets:listPaidTables', async (_e, input) => {
  return listPaidTablesForDay(String(input?.dateIso || ''));
});

/**
 * KITCHEN always runs the two-stage cook → pass (cooker) flow — it's the
 * product default and no longer configurable. The per-screen "cooker" role
 * (which device is the cook vs the main pickup screen) is still chosen locally.
 */
async function getCookerEnabled(): Promise<boolean> {
  return true;
}

// KDS: list tickets by station + status (NEW/DONE)
ipcHandle('kds:listTickets', async (_e, input) => {
  assertKdsEnabled();
  const station = String((input as any)?.station || 'KITCHEN').toUpperCase();
  const status = String((input as any)?.status || 'NEW').toUpperCase();
  const cooker = Boolean((input as any)?.cooker);
  const limit = Math.min(
    KDS_LIST_MAX,
    Math.max(1, Number((input as any)?.limit || 100)),
  );
  const withTotal = (input as any)?.withTotal === true;
  // IMPORTANT: KDS is always local (even when POS is in cloud mode).

  await ensureKdsLocalSchema();
  try {
    if (!(await isKdsMasterEnabled())) return [];
    const cookerEnabled = await getCookerEnabled();
    // The cooker screen always reads OPEN (NEW) tickets — its "Done" tab shows
    // cooked-but-not-picked-up lines that still live on open tickets.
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

    const list = await formatKdsTicketListRows(rows, station, status, {
      cooker,
      cookerEnabled,
    });
    if (!withTotal) return list;
    // How many there are in all, so the board can say how many it is not
    // showing. Older boards ask without `withTotal` and get the plain list.
    const total =
      rows.length < limit
        ? rows.length
        : await (prisma as any).kdsTicketStation
            .count({ where: kdsStationListWhere(station, queryStatus) })
            .catch(() => rows.length);
    return { rows: list, total, fetched: rows.length };
  } catch {
    return (input as any)?.withTotal === true
      ? { rows: [], total: 0, fetched: 0 }
      : [];
  }
});

ipcHandle('kds:listFloorOrders', async (_e, _input, ctx) => {
  assertKdsEnabled();
  await ensureKdsLocalSchema();
  try {
    if (!(await isKdsMasterEnabled())) return [];
    const stations = await getEnabledStations();
    return await listWaiterFloorOrders(stations, {
      waiterUserId: Number(ctx.session?.userId || 0),
    });
  } catch {
    return [];
  }
});

ipcHandle('kds:getTicketDetail', async (_e, input) => {
  assertKdsEnabled();
  await ensureKdsLocalSchema();
  const ticketId = Number((input as any)?.ticketId || 0);
  if (!ticketId) return null;
  try {
    return await getKdsTicketDetail(ticketId);
  } catch {
    return null;
  }
});

ipcHandle('kds:debug', async () => {
  assertKdsEnabled();
  const schemaReady = await ensureKdsLocalSchema();
  const enabledStations = await getEnabledStations();
  const out: any = {
    mode: 'local',
    schemaReady,
    enabledStations,
    lastError: __kdsLastError,
    counts: {},
    latest: null,
  };
  out.counts.ticketLog = await prisma.ticketLog.count().catch(() => 0);
  if (schemaReady) {
    out.counts.kdsOrders = await (prisma as any).kdsOrder
      .count()
      .catch(() => 0);
    out.counts.kdsTickets = await (prisma as any).kdsTicket
      .count()
      .catch(() => 0);
    out.counts.kdsStations = await (prisma as any).kdsTicketStation
      .count()
      .catch(() => 0);
    out.latest = await (prisma as any).kdsTicketStation
      .findFirst({
        orderBy: { id: 'desc' },
        include: { ticket: { include: { order: true } } },
      })
      .catch(() => null);
  }
  return out;
});

ipcHandle('kds:bump', async (_e, input, ctx) => {
  assertKdsEnabled();
  await ensureKdsLocalSchema();
  try {
    const outcome = await bumpKdsTicket({
      station: (input as any)?.station,
      ticketId: (input as any)?.ticketId,
      cooker: Boolean((input as any)?.cooker),
      // Who bumped: the signed-in user, not whatever id the screen sent.
      bumpedById: ctx.session?.userId,
    });
    void recordKdsAction({
      action: 'bump',
      station: String((input as any)?.station || 'KITCHEN'),
      ticketId: Number((input as any)?.ticketId) || null,
      itemIdx: null,
      actorUserId: Number(ctx.session?.userId || 0) || null,
      via: 'till',
      result: outcome,
    });
    return outcome === 'ok';
  } catch {
    return false;
  }
});

ipcHandle('kds:recall', async (_e, input, ctx) => {
  assertKdsEnabled();
  await ensureKdsLocalSchema();
  const station = String((input as any)?.station || 'KITCHEN');
  const result = await recallKdsTicket(prisma, {
    station,
    ticketId: (input as any)?.ticketId,
    itemIdx: (input as any)?.itemIdx,
    cooker: Boolean((input as any)?.cooker),
  });
  void recordKdsAction({
    action: 'recall',
    station,
    ticketId: Number(result?.ticketId || (input as any)?.ticketId) || null,
    itemIdx:
      (input as any)?.itemIdx != null ? Number((input as any).itemIdx) : null,
    actorUserId: Number(ctx.session?.userId || 0) || null,
    via: 'till',
    result: result?.ok ? 'ok' : 'nothing',
  });
  return result;
});

// Clearing a station's Done cards needs a manager: signed in as one, or
// their PIN entered on the display (QA round 6, #8).
ipcHandle('kds:clearDone', async (_e, input, ctx) => {
  assertKdsEnabled();
  await ensureKdsLocalSchema();
  const station = String((input as any)?.station || 'KITCHEN');
  let approvedById: number | null = null;
  if (!kdsClearAllowedWithoutPin(ctx.session?.role)) {
    const pin = String((input as any)?.managerPin ?? '').trim();
    const verified = pin
      ? await verifyManagerPin({
          pin,
          source: `till:${Number(_e.sender.id || 0)}`,
          lan: false,
        })
      : null;
    if (!verified?.ok) {
      return {
        ok: false,
        code: KDS_MANAGER_REQUIRED,
        error: pin
          ? 'Wrong manager PIN.'
          : 'A manager has to approve clearing the Done cards.',
      };
    }
    approvedById = verified.admin.id;
  }
  const result = await purgeKdsDoneTicketsForStation(prisma, station);
  void recordKdsAction({
    action: 'clear-done',
    station,
    ticketId: null,
    itemIdx: null,
    actorUserId: Number(ctx.session?.userId || 0) || null,
    via: 'till',
    approvedById,
    result: `${result.purgedDoneRows} cleared`,
  });
  return result;
});

// Who bumped, recalled and cleared what (admins only).
ipcHandle('kds:actionLog', async (_e, input) => {
  return listKdsActions(Number((input as any)?.limit || 200));
});

// KDS: read/set the POS-host "cooker" (two-stage kitchen) master switch.
ipcHandle('kds:getCookerMode', async () => {
  assertKdsEnabled();
  return { enabled: await getCookerEnabled() };
});

ipcHandle('kds:getEnabledStations', async () => {
  assertKdsEnabled();
  try {
    const enabled = await isKdsMasterEnabled();
    return { enabled, stations: await getEnabledStations() };
  } catch {
    return { enabled: true, stations: [...ALL_KDS_STATIONS] };
  }
});

ipcHandle('kds:setCookerMode', async (_e, input) => {
  assertKdsEnabled();
  const enabled = Boolean((input as any)?.enabled);
  try {
    await coreServices.updateSettings({
      kds: { cookerEnabled: enabled },
    } as any);
    return { ok: true, enabled };
  } catch (e: any) {
    return { ok: false, error: e?.message || 'Failed to set cooker mode' };
  }
});

ipcHandle('kds:bumpItem', async (_e, input, ctx) => {
  assertKdsEnabled();
  await ensureKdsLocalSchema();
  try {
    const outcome = await bumpKdsItem({
      station: (input as any)?.station,
      ticketId: (input as any)?.ticketId,
      itemIdx: (input as any)?.itemIdx,
      cooker: Boolean((input as any)?.cooker),
      bumpedById: ctx.session?.userId,
    });
    void recordKdsAction({
      action: 'bump-item',
      station: String((input as any)?.station || 'KITCHEN'),
      ticketId: Number((input as any)?.ticketId) || null,
      itemIdx: Number((input as any)?.itemIdx),
      actorUserId: Number(ctx.session?.userId || 0) || null,
      via: 'till',
      result: outcome,
    });
    return outcome === 'ok';
  } catch {
    return false;
  }
});

/**
 * " (approved by: Ana)" for a void's audit line, from the verified approval
 * token and this database, never from the name or id the caller sent.
 */
async function verifiedApproverSuffix(
  actorIsAdmin: boolean,
  token: unknown,
): Promise<string> {
  if (actorIsAdmin) return '';
  const grant = verifyApprovalToken(token);
  if (!grant) return '';
  const admin = await prisma.user
    .findUnique({ where: { id: grant.userId } })
    .catch(() => null);
  const name = String((admin as any)?.displayName || '').trim();
  return ` (approved by: ${name || `admin #${grant.userId}`})`;
}

/** The admin a void was approved by: the signed-in admin, or the PIN's. */
function verifiedApproverId(
  actorIsAdmin: boolean,
  actorUserId: number,
  token: unknown,
): number | null {
  if (actorIsAdmin) return Number(actorUserId) || null;
  const grant = verifyApprovalToken(token);
  return grant ? Number(grant.userId) || null : null;
}

// Void item: records a notification and returns true
ipcHandle('tickets:voidItem', async (_e, input, ctx) => {
  const userId = Number(input?.userId);
  // Voids are the anti-theft audit trail; it has to name the real actor.
  if (!actorIdentityAllows(ctx, userId)) return false;
  const area = String(input?.area || '');
  const tableLabel = String(input?.tableLabel || '');
  const item = input?.item as any;
  const approvedByAdminId =
    input?.approvedByAdminId != null ? Number(input.approvedByAdminId) : null;
  const approvedByAdminToken = String(
    (input as any)?.approvedByAdminToken || '',
  );
  // A void names the bill line it takes off (`ticketLineIds.ts`).
  if (!userId || !area || !tableLabel || !String(item?.lineId ?? '').trim())
    return false;

  // Enforce admin PIN approval for voids if enabled in settings.
  // In cloud mode, pass actorRole from the renderer since cloud user IDs may not exist locally.
  const actorRoleHint = String(input?.actorRole || '').trim();
  let actorIsAdmin = false;
  try {
    const settings: any = await readSettings();
    const requireApproval =
      settings?.security?.approvals?.requireManagerPinForVoid !== false;
    const actor = await prisma.user
      .findUnique({ where: { id: userId } })
      .catch(() => null);
    actorIsAdmin =
      (actor && String((actor as any)?.role || '').toUpperCase() === 'ADMIN') ||
      (!actor && actorRoleHint.toUpperCase() === 'ADMIN');
    if (requireApproval && !actorIsAdmin) {
      if (!approvedByAdminId) return false;
      // An id on its own proves nothing — every active admin's id is on the
      // login screen. Require the token `auth:verifyManagerPin` issues, the
      // same rule the LAN route enforces, or a waiter can void their own
      // items and pin the approval on a manager who never saw the ticket.
      if (!isApprovalValidFor(approvedByAdminToken, approvedByAdminId)) {
        return false;
      }
      const approver = await prisma.user
        .findUnique({ where: { id: approvedByAdminId } })
        .catch(() => null);
      const approverIsAdmin =
        approver &&
        (approver as any).active !== false &&
        String((approver as any).role || '').toUpperCase() === 'ADMIN';
      if (!approverIsAdmin) return false;
    }
  } catch {
    // Fail closed when approvals are on by default.
    return false;
  }

  // Ownership guard: a non-admin waiter can only void on a table they
  // currently own (i.e. their userId matches the latest ticket-log row).
  // Without this, a stale device could void another waiter's items
  // after the table was transferred away — there's no money loss but
  // it corrupts attribution and bypasses the manager-approval audit
  // trail. Admin PIN approval still works as the override path.
  // Only a verified approval may lift the ownership guard; an unbacked
  // `approvedByAdminId` must not be enough to void another waiter's table.
  const approvalLifts = isApprovalValidFor(
    approvedByAdminToken,
    approvedByAdminId,
  );
  const ownerId =
    actorIsAdmin || approvalLifts
      ? null
      : await getCurrentSessionOwnerId(area, tableLabel);
  if (
    voidBlockedByOtherOwner({
      actorIsAdmin,
      actorUserId: userId,
      ownerId,
      approvalLifts,
    })
  ) {
    return false;
  }
  // A paid line is settled money and, with fiskalizimi on, a filed invoice.
  // Only an admin correction can undo that, so refuse here before anything
  // is written — including the audit notification, which would otherwise
  // record a void that never happened.
  // One approval, one void: the PIN a manager typed for this line cannot
  // be reused on the next one (see `approvalUse.ts`).
  const voidItemKey = String((input as any)?.idempotencyKey || '');
  const approvalScopeKey = approvalScope(
    'VOID_ITEM',
    area,
    tableLabel,
    voidLineIdentity(item),
  );
  const usesApproval = !actorIsAdmin && Boolean(approvedByAdminToken);
  // A replay of a void that already landed is answered before the
  // approval is looked at: the approval was used up by the first delivery.
  // The same key on another line is not a replay: nothing is voided.
  {
    const replay = await itemVoidReplay(voidItemKey, item);
    if (replay === 'same') return true;
    if (replay === 'other-line') return false;
  }
  if (
    usesApproval &&
    !claimApprovalFor(
      approvedByAdminToken,
      approvedByAdminId,
      approvalScopeKey,
      voidItemKey,
    )
  ) {
    return false;
  }
  // Locked, versioned and idempotent: see `voidTicketItem`.
  const voidReport: {
    qty?: number;
    name?: string;
    line?: Record<string, unknown>;
  } = {};
  const voided = await voidTicketItem({
    area,
    tableLabel,
    item,
    idempotencyKey: voidItemKey,
    report: voidReport,
  });
  if (voided !== 'ok' && voided !== 'duplicate' && usesApproval) {
    releaseApprovalUse(approvedByAdminToken, approvalScopeKey);
  }
  // A retry of a void that already landed: nothing more to record.
  if (voided === 'duplicate') return true;
  // Paid, or no live line with that id: nothing changed.
  if (voided !== 'ok') return false;

  // Kept for good, under the person signed in (`billEvents.ts`).
  {
    const lines = billEventLines([voidReport.line ?? item]);
    const actor = Number(ctx?.session?.userId || 0) || userId;
    await recordBillEvent({
      kind: 'VOID_ITEM',
      area,
      tableLabel,
      actorUserId: actor,
      approvedById: verifiedApproverId(
        actorIsAdmin,
        actor,
        approvedByAdminToken,
      ),
      amount: billEventLinesAmount(lines),
      source: 'till',
      details: { lines },
    });
  }
  const message = `${VOID_ITEM_PREFIX}${area} ${tableLabel}: ${voidReport.name || item.name} x${voidReport.qty ?? Number(item.qty || 1)}${await verifiedApproverSuffix(actorIsAdmin, approvedByAdminToken)}`;
  // Notify actor + all admins (anti-theft audit trail)
  await prisma.notification
    .create({ data: { userId, type: 'OTHER' as any, message } })
    .catch(() => {});
  try {
    const admins = await prisma.user
      .findMany({
        where: { role: 'ADMIN', active: true },
        select: { id: true },
      } as any)
      .catch(() => []);
    for (const a of admins as any[]) {
      await prisma.notification
        .create({
          data: { userId: Number(a.id), type: 'OTHER' as any, message },
        })
        .catch(() => {});
    }
  } catch {
    // ignore
  }
  // Unusual-activity checks, as for a void from a phone (`fraudAlerts.ts`).
  void checkVoidForAlerts({
    actorUserId: Number(userId),
    area,
    tableLabel,
    kind: 'VOID_ITEM',
  });
  try {
    broadcastTicketsChanged({
      area,
      tableLabel,
      userId: Number(userId),
    });
  } catch {
    // best-effort
  }
  // The bill line actually voided (with its line id), so the kitchen strikes
  // that line and not a same-named one.
  await applyKdsVoidItem({
    userId,
    area,
    tableLabel,
    item: voidReport.line ?? item,
  }).catch(() => false);
  await notifyOwnerOfVoid({ area, tableLabel, actorUserId: userId, message });
  if (voidReport.line) {
    void printVoidSlip({
      area,
      tableLabel,
      lines: [voidReport.line],
      actorUserId: userId,
      whole: false,
    });
  }
  // Removing a line from a ticket already declared to the tax service
  // changes the amount on a filed invoice.
  await flagVoidAfterFiscalization({
    area,
    tableLabel,
    reason: `"${String(item?.name || 'Item')}" was voided after the sale was fiscalized`,
    actorUserId: Number(userId) || undefined,
  }).catch(() => false);
  return true;
});

ipcHandle('tickets:voidTicket', async (_e, input, ctx) => {
  const userId = Number(input?.userId);
  // Voids are the anti-theft audit trail; it has to name the real actor.
  if (!actorIdentityAllows(ctx, userId)) return false;
  const area = String(input?.area || '');
  const tableLabel = String(input?.tableLabel || '');
  const reason = String(input?.reason || '');
  const approvedByAdminId =
    input?.approvedByAdminId != null ? Number(input.approvedByAdminId) : null;
  const approvedByAdminToken = String(
    (input as any)?.approvedByAdminToken || '',
  );
  if (!userId || !area || !tableLabel) return false;

  // Enforce admin PIN approval for voids if enabled in settings.
  const actorRoleHint = String(input?.actorRole || '').trim();
  let actorIsAdmin = false;
  try {
    const settings: any = await readSettings();
    const requireApproval =
      settings?.security?.approvals?.requireManagerPinForVoid !== false;
    const actor = await prisma.user
      .findUnique({ where: { id: userId } })
      .catch(() => null);
    actorIsAdmin =
      (actor && String((actor as any)?.role || '').toUpperCase() === 'ADMIN') ||
      (!actor && actorRoleHint.toUpperCase() === 'ADMIN');
    if (requireApproval && !actorIsAdmin) {
      if (!approvedByAdminId) return false;
      // An id on its own proves nothing — every active admin's id is on the
      // login screen. Require the token `auth:verifyManagerPin` issues, the
      // same rule the LAN route enforces, or a waiter can void their own
      // items and pin the approval on a manager who never saw the ticket.
      if (!isApprovalValidFor(approvedByAdminToken, approvedByAdminId)) {
        return false;
      }
      const approver = await prisma.user
        .findUnique({ where: { id: approvedByAdminId } })
        .catch(() => null);
      const approverIsAdmin =
        approver &&
        (approver as any).active !== false &&
        String((approver as any).role || '').toUpperCase() === 'ADMIN';
      if (!approverIsAdmin) return false;
    }
  } catch {
    return false;
  }

  // Ownership guard — same rule as `tickets:voidItem`. Stops a stale
  // device from wiping out a table that's been transferred away.
  // Scoped to the current session via `getCurrentSessionOwnerId`.
  // Only a verified approval may lift the ownership guard; an unbacked
  // `approvedByAdminId` must not be enough to void another waiter's table.
  const approvalLifts = isApprovalValidFor(
    approvedByAdminToken,
    approvedByAdminId,
  );
  const ownerId =
    actorIsAdmin || approvalLifts
      ? null
      : await getCurrentSessionOwnerId(area, tableLabel);
  if (
    voidBlockedByOtherOwner({
      actorIsAdmin,
      actorUserId: userId,
      ownerId,
      approvalLifts,
    })
  ) {
    return false;
  }
  // Paid lines survive a ticket void: the money is taken and an invoice is
  // filed against them. If that is all this sitting has left, there is
  // nothing here a waiter may void — it needs an admin correction.
  // A retry of a void that already landed changes nothing.
  const voidKey = String((input as any)?.idempotencyKey || '').trim();
  if (voidKey) {
    const prior = await prisma.ticketLog
      .findFirst({ where: { idempotencyKey: voidKey } as any })
      .catch(() => null);
    if (prior) return true;
  }
  {
    const sitting = await findLatestTicketLogForCurrentSession(
      area,
      tableLabel,
    );
    if (planTicketVoid((sitting?.itemsJson as any[]) || []).outcome === 'paid')
      return false;
  }
  // One approval, one void (see `approvalUse.ts`).
  if (
    !actorIsAdmin &&
    approvedByAdminToken &&
    !claimApprovalFor(
      approvedByAdminToken,
      approvedByAdminId,
      approvalScope('VOID_TICKET', area, tableLabel),
      voidKey,
    )
  ) {
    return false;
  }

  const message = `${VOID_TICKET_PREFIX}${area} ${tableLabel}${reason ? `: ${reason}` : ''}${await verifiedApproverSuffix(actorIsAdmin, approvedByAdminToken)}`;
  // Notify actor + all admins (anti-theft audit trail)
  await prisma.notification
    .create({ data: { userId, type: 'OTHER' as any, message } })
    .catch(() => {});
  try {
    const admins = await prisma.user
      .findMany({
        where: { role: 'ADMIN', active: true },
        select: { id: true },
      } as any)
      .catch(() => []);
    for (const a of admins as any[]) {
      await prisma.notification
        .create({
          data: { userId: Number(a.id), type: 'OTHER' as any, message },
        })
        .catch(() => {});
    }
  } catch {
    // ignore
  }
  // Read before the void: it closes the sitting.
  const ownerBeforeVoid = await getCurrentSessionOwnerId(
    area,
    tableLabel,
  ).catch(() => null);
  const ticketVoidReport: { lines?: unknown[] } = {};
  // Bill, fiscal check, KDS and close in one table lock, so no Send can
  // land between the void and the close. The fiscal check and the KDS
  // cards need the sitting still open, so they run just before the close.
  const voided = await voidWholeTicket({
    area,
    tableLabel,
    reason,
    idempotencyKey: voidKey,
    report: ticketVoidReport,
    beforeClose: async () => {
      await flagVoidAfterFiscalization({
        area,
        tableLabel,
        reason: `Ticket voided after the sale was fiscalized${reason ? `: ${reason}` : ''}`,
        actorUserId: Number(userId) || undefined,
      }).catch(() => false);
      await applyKdsVoidTicket({ userId, area, tableLabel, reason }).catch(
        () => false,
      );
    },
  });
  if (voided === 'paid') return false;
  if (voided === 'ok') {
    // Kept for good, under the person signed in (`billEvents.ts`).
    {
      const lines = billEventLines(ticketVoidReport.lines);
      const actor = Number(ctx?.session?.userId || 0) || userId;
      await recordBillEvent({
        kind: 'VOID_TICKET',
        area,
        tableLabel,
        actorUserId: actor,
        approvedById: verifiedApproverId(
          actorIsAdmin,
          actor,
          approvedByAdminToken,
        ),
        amount: billEventLinesAmount(lines),
        reason: reason || null,
        source: 'till',
        details: { lines },
      });
    }
    await notifyOwnerOfVoid({
      area,
      tableLabel,
      actorUserId: userId,
      message,
      ownerId: ownerBeforeVoid,
    });
    void printVoidSlip({
      area,
      tableLabel,
      lines: ticketVoidReport.lines || [],
      actorUserId: userId,
      whole: true,
      reason,
    });
    // Unusual-activity checks, as for a void from a phone.
    void checkVoidForAlerts({
      actorUserId: Number(userId),
      area,
      tableLabel,
      kind: 'VOID_TICKET',
    });
  }
  try {
    broadcastTicketsChanged({
      area,
      tableLabel,
      userId: Number(userId),
    });
  } catch {
    // best-effort
  }
  return true;
});

ipcHandle('admin:listFiscalSales', async (_e, input) => {
  const startIso = String((input as any)?.startIso || '').trim();
  const endIso = String((input as any)?.endIso || '').trim();
  return listFiscalizedSales({
    from: startIso ? new Date(startIso) : undefined,
    to: endIso ? new Date(endIso) : undefined,
    limit: Number((input as any)?.limit) || undefined,
  });
});

/**
 * Reverse a settled sale.
 *
 * The ADMIN session gets you the screen; the manager PIN gets you the
 * write. An admin window left unlocked on the counter must not be enough
 * to void a fiscalized invoice, so the approval token `auth:verifyManagerPin`
 * issues is required here the same way the till requires it for a void.
 */
ipcHandle('admin:correctSale', async (_e, input, ctx) => {
  const orderId = Number((input as any)?.orderId);
  const kind = String((input as any)?.kind || '').toUpperCase();
  const reason = String((input as any)?.reason || '');
  if (kind !== 'CANCEL' && kind !== 'CORRECTIVE') {
    return { ok: false, error: 'invalid-kind' };
  }

  const approvedByAdminId = Number((input as any)?.approvedByAdminId) || 0;
  const approvedByAdminToken = String(
    (input as any)?.approvedByAdminToken || '',
  );
  if (
    !claimApprovalFor(
      approvedByAdminToken,
      approvedByAdminId,
      approvalScope('CORRECT_SALE', orderId, kind),
      String((input as any)?.idempotencyKey || ''),
      { anyKeyInScope: true },
    )
  ) {
    return { ok: false, error: 'approval-required' };
  }
  const approver = await prisma.user
    .findUnique({ where: { id: approvedByAdminId } })
    .catch(() => null);
  const approverIsAdmin =
    approver &&
    (approver as any).active !== false &&
    String((approver as any).role || '').toUpperCase() === 'ADMIN';
  if (!approverIsAdmin) return { ok: false, error: 'approval-required' };

  const rawItemIds = (input as any)?.itemIds;
  const itemIds = Array.isArray(rawItemIds)
    ? rawItemIds.map((id: unknown) => Number(id)).filter(Number.isFinite)
    : undefined;

  return applySaleCorrection({
    orderId,
    kind: kind as 'CANCEL' | 'CORRECTIVE',
    itemIds,
    reason,
    actorUserId: resolveActorUserId(ctx, approvedByAdminId),
    approvedById: approvedByAdminId,
    restockStore: storePlanBlocksTables(),
    idempotencyKey: String((input as any)?.idempotencyKey || '') || null,
  });
});

// A late-filed invoice's receipt with its NIVF and QR (`fiscalReceiptReprint`).
ipcHandle('admin:printFiscalReceipt', async (_e, input) =>
  printFiscalReceiptForSale(Number((input as any)?.orderId)),
);

// Z report: the end-of-day close (`services/zReport.ts`).
ipcHandle('admin:issueZReport', async (_e, input, ctx) => {
  const { issueZReport } = await import('./services/zReport');
  let r: Awaited<ReturnType<typeof issueZReport>>;
  try {
    r = await issueZReport({
      actorUserId: ctx?.session?.userId ?? null,
      confirmEmpty: (input as any)?.confirmEmpty === true,
    });
  } catch (e: any) {
    // Nothing was numbered or kept (`zReport.ts`); say why.
    return {
      ok: false,
      code: String(e?.code || 'Z_FAILED'),
      error: String(e?.message || e),
    };
  }
  if ('empty' in r) {
    return {
      ok: false,
      code: 'Z_EMPTY',
      from: r.from,
      lastNumber: r.lastNumber,
    };
  }
  logSecurityEvent('z_report_issued', {
    number: r.report.number,
    userId: ctx?.session?.userId ?? null,
  });
  return { ok: true, ...r };
});
ipcHandle('admin:listZReports', async () => {
  const { listZReports } = await import('./services/zReport');
  return listZReports();
});
ipcHandle('admin:reprintZReport', async (_e, input) => {
  const { reprintZReport } = await import('./services/zReport');
  return reprintZReport(Number((input as any)?.number));
});

ipcHandle('admin:listTicketsByUser', async (_e, input) => {
  return listAdminTicketsByUser(input);
});

ipcHandle('notifications:list', async (_e, input, ctx) => {
  const onlyUnread = Boolean(input?.onlyUnread);
  const userId = resolveActorUserId(ctx, input?.userId);
  if (!userId) return [];
  const limit = Math.min(500, Math.max(1, Number(input?.limit || 100)));
  const rows = await prisma.notification.findMany({
    where: { userId, ...(onlyUnread ? { readAt: null } : {}) },
    orderBy: { id: 'desc' },
    take: limit,
  } as any);
  return rows.map((n: any) => ({
    id: n.id,
    type: n.type,
    message: n.message,
    readAt: n.readAt ? new Date(n.readAt).toISOString() : null,
    createdAt: new Date(n.createdAt).toISOString(),
  }));
});

ipcHandle('notifications:markAllRead', async (_e, input, ctx) => {
  const userId = resolveActorUserId(ctx, input?.userId);
  if (!userId) return false;
  await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return true;
});

ipcHandle('admin:listTicketCounts', async (_e, input) => {
  return listAdminTicketCounts(input);
});

ipcHandle('admin:eraseTickets', async (_e, input, ctx) => {
  if (!eraseTicketsConfirmMatches((input as any)?.confirm)) {
    return { ok: false, error: 'confirm-required' };
  }
  const result = await eraseAllTicketsAfterBackup(createDbBackupNow);
  if (result.ok) {
    logSecurityEvent('tickets_erased', {
      userId: ctx.session?.userId,
      ticketLogs: result.ticketLogs,
      orders: result.orders,
      backupFile: result.backupFile,
    });
  }
  return result;
});

ipcHandle('admin:listShifts', async (_e, input) => {
  const where: any = {};
  const start = parseOptionalIsoDate(input?.startIso, 'startIso');
  const end = parseOptionalIsoDate(input?.endIso, 'endIso');
  if (!start.ok) throw new Error(start.error);
  if (!end.ok) throw new Error(end.error);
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
  return rows.map((r: any) => {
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
  });
});

ipcHandle('admin:listNotifications', async (_e, input) => {
  const onlyUnread = Boolean(input?.onlyUnread);
  const limit = Math.min(500, Math.max(1, Number(input?.limit || 100)));
  // Notifications are per-recipient. The admin panel must only show rows
  // addressed to the currently signed-in admin, otherwise it leaks every
  // waiter's personal notification feed (approvals, "your request was
  // approved", etc.) into the admin view.
  const userId = Number(input?.userId || 0);
  if (!userId) return [];
  // Defensive: confirm the caller is actually an active admin in this DB
  // before returning anything. The IPC isn't reachable from non-admin
  // windows in practice, but the cost is one indexed lookup.
  const u = await prisma.user
    .findFirst({ where: { id: userId, active: true } as any })
    .catch(() => null);
  if (!u || String((u as any).role || '').toUpperCase() !== 'ADMIN') return [];

  const rows = await prisma.notification.findMany({
    where: { userId, ...(onlyUnread ? { readAt: null } : {}) },
    orderBy: { id: 'desc' },
    take: limit,
    include: { user: true },
  } as any);
  return rows.map((n: any) => ({
    id: n.id,
    userId: n.userId,
    userName: n.user?.displayName ?? `#${n.userId}`,
    type: n.type,
    message: n.message,
    readAt: n.readAt ? new Date(n.readAt).toISOString() : null,
    createdAt: new Date(n.createdAt).toISOString(),
  }));
});

// Voids, discounts and corrections, kept for good (`billEvents.ts`).
ipcHandle('admin:listBillEvents', async (_e, input) =>
  listBillEvents({
    from: input?.from ? new Date(input.from) : null,
    to: input?.to ? new Date(input.to) : null,
    kinds: Array.isArray(input?.kinds) ? input.kinds.map(String) : null,
    actorUserId: Number(input?.actorUserId) || null,
    limit: Number(input?.limit) || undefined,
    beforeId: Number(input?.beforeId) || null,
  }),
);

ipcHandle('admin:markAllNotificationsRead', async (_e, input) => {
  // Only mark the calling admin's own notifications as read — never wipe
  // every user's unread badge.
  const userId = Number(input?.userId || 0);
  if (!userId) return true;
  await prisma.notification.updateMany({
    where: { userId, readAt: null },
    data: { readAt: new Date() },
  });
  return true;
});

// Top selling item today from paid Order lines
ipcHandle('admin:getTopSellingToday', async (_e) => {
  const start = new Date(new Date().setHours(0, 0, 0, 0));
  const end = new Date(new Date().setHours(23, 59, 59, 999));
  const sales = await fetchPaidSales({ from: start, to: end });
  return topSellingFromSales(sales);
});

// Sales trends (daily/weekly/monthly) from paid Orders
ipcHandle('admin:getSalesTrends', async (_e, input) => {
  const range = (input?.range as any) || 'daily';
  const trendRange =
    range === 'weekly' || range === 'monthly' ? range : 'daily';
  const buckets = buildSalesTrendBuckets(trendRange);
  const sales = await fetchPaidSales({
    from: buckets[0].from,
    to: buckets[buckets.length - 1].to,
  });
  return { range: trendRange, points: fillTrendPoints(sales, buckets) };
});

// Waiter-facing reports (per-user)
// Security log (admin only)
ipcHandle('admin:getSecurityLog', async (_e, input) => {
  const limit = sanitizeNumber(input?.limit, 1, 1000, 100);
  // The saved log, newest first. The in-memory list only if it cannot be
  // read (ledger locked, table missing on a database mid-upgrade).
  try {
    await securityEvents.flush();
    return await securityEvents.list(limit);
  } catch (e) {
    console.warn('[security] saved log unavailable:', e);
    return getSecurityLog(limit).reverse();
  }
});

// =====================================================================
// Admin Business Review — settled Order ledger (paid receipts).
// =====================================================================
ipcHandle('admin:getReview', async (_e, input) => {
  return getAdminReview(input);
});

ipcHandle('reports:getMyOverview', async (_e, input, ctx) => {
  const userId = resolveActorUserId(ctx, input?.userId);
  if (!userId) return { revenueTodayNet: 0, revenueTodayVat: 0, openOrders: 0 };
  const settings = await readSettings().catch(() => ({}));
  const fiscalVatEnabled = isVatEnabledFromSettings(settings);
  const start = new Date(new Date().setHours(0, 0, 0, 0));
  const end = new Date();
  const sales = await fetchServedSales({ from: start, to: end, userId });
  const { revenueNet, revenueVat } = sumPaidRevenue(sales, {
    vatEnabled: fiscalVatEnabled,
  });
  // Open orders: open tables where latest ticket owner is this user.
  const openList = await coreServices.listOpenTables().catch(() => []);
  const openKeys = openList.map((t) => `${t.area}:${t.label}`);
  const latests = await Promise.all(
    openKeys.map(async (k: string) => {
      const parsed = splitTableKey(k);
      if (!parsed) return false;
      const { area, label } = parsed;
      const last = await prisma.ticketLog
        .findFirst({
          where: { area, tableLabel: label },
          orderBy: { id: 'desc' },
        })
        .catch(() => null);
      return Boolean(last && Number(last.userId) === Number(userId));
    }),
  );
  const openOrders = latests.filter(Boolean).length;
  return {
    revenueTodayNet: revenueNet,
    revenueTodayVat: revenueVat,
    openOrders,
    fiscalEnabled: fiscalVatEnabled,
  };
});

ipcHandle('reports:getMyTopSellingToday', async (_e, input, ctx) => {
  const userId = resolveActorUserId(ctx, input?.userId);
  if (!userId) return null;
  const start = new Date(new Date().setHours(0, 0, 0, 0));
  const end = new Date(new Date().setHours(23, 59, 59, 999));
  const sales = await fetchServedSales({ from: start, to: end, userId });
  return topSellingFromSales(sales);
});

ipcHandle('reports:getMySalesTrends', async (_e, input, ctx) => {
  const userId = resolveActorUserId(ctx, input?.userId);
  const range = (input?.range as any) || 'daily';
  const trendRange =
    range === 'weekly' || range === 'monthly' ? range : 'daily';
  if (!userId) return { range: trendRange, points: [] } as any;
  const buckets = buildSalesTrendBuckets(trendRange);
  const sales = await fetchServedSales({
    from: buckets[0].from,
    to: buckets[buckets.length - 1].to,
    userId,
  });
  return { range: trendRange, points: fillTrendPoints(sales, buckets) };
});
// Covers API
ipcHandle('covers:save', async (_e, { area, label, covers }) => {
  const num = validCoversCount(covers);
  if (!area || !label || num == null) return false;
  assertStoreCounterAllowed(area);
  await prisma.covers.create({ data: { area, label, covers: num } });
  await compactCoversForTable(area, label);
  return true;
});

ipcHandle('covers:getLast', async (_e, { area, label }) =>
  currentSittingCovers(String(area || ''), String(label || '')),
);

// Layout persistence via SyncState.
//
// As of the centralised-layout migration, every floor view (waiter,
// host, admin) reads from a single shared key per area:
//   layout:global:<area>
//
// The legacy per-user / per-scope keys are still consulted on read as a
// migration fallback so an existing restaurant doesn't lose its tables
// the first time it boots the new code. The first time the admin saves
// from the new editor, the global key is written and from then on it
// is the authoritative source for all clients.
function globalLayoutKey(area: string): string {
  return `layout:global:${String(area)}`;
}

async function readSharedLayoutNodes(area: string): Promise<any[] | null> {
  if (!area) return null;
  const globalRow = await prisma.syncState
    .findUnique({ where: { key: globalLayoutKey(area) } })
    .catch(() => null);
  const globalNodes = (globalRow?.valueJson as any)?.nodes;
  if (Array.isArray(globalNodes)) return globalNodes;

  // Migration fallback: surface an existing per-user / per-scope layout
  // for this area so admins see what waiters/hosts were already using
  // when they open the editor for the first time. We pick the most
  // recently updated row to favour the freshest layout. The key shape
  // is `layout:<userId>:<area>` (waiter) or `layout:<scope>:<userId>:<area>`
  // (host etc.) — both end with `:<area>` so a prefix scan + suffix
  // filter is enough.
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
    if (row.key === globalLayoutKey(area)) continue; // already tried
    if (!row.key.endsWith(suffix)) continue;
    const nodes = (row?.valueJson as any)?.nodes;
    if (Array.isArray(nodes) && nodes.length) return nodes;
  }
  return null;
}

ipcHandle('layout:get', async (_e, { area }) => {
  assertDiningFloorEnabled();
  return await readSharedLayoutNodes(String(area || ''));
});

ipcHandle('layout:getMerges', async (_e, { area }) => {
  assertDiningFloorEnabled();
  return await readTableMerges(String(area || ''));
});

ipcHandle('layout:setMerges', async (_e, { area, groups, base }) => {
  assertDiningFloorEnabled();
  return await writeTableMerges(String(area || ''), groups, base);
});

ipcHandle('layout:save', async (_e, { area, nodes }) => {
  assertDiningFloorEnabled();
  const a = String(area || '');
  if (!a || !Array.isArray(nodes)) return false;
  // The shared floor layout is centrally managed: waiters and hosts must not
  // be able to overwrite it. This used to read the caller's identity out of
  // the payload, which meant anyone could claim to be an admin by passing an
  // admin's id. The session is the only trustworthy source.
  if (getSession(_e.sender.id)?.role !== 'ADMIN') {
    throw new IpcAuthorizationError('forbidden');
  }
  const problem = floorLayoutProblem(nodes);
  if (problem) throw new Error(describeFloorLayoutProblem(problem));
  await prisma.syncState.upsert({
    where: { key: globalLayoutKey(a) },
    create: { key: globalLayoutKey(a), valueJson: { nodes } },
    update: { valueJson: { nodes } },
  });
  try {
    broadcastLayoutChanged({ area: a });
  } catch {
    // best-effort
  }
  return true;
});

// Create a request from non-owner
ipcHandle('requests:create', async (_e, input, ctx) => {
  assertDiningFloorEnabled();
  const { requesterId, ownerId, area, tableLabel, items, note } = input || {};
  if (!requesterId || !ownerId || !area || !tableLabel || !Array.isArray(items))
    return false;
  // The request (and the owner's notification) names the requester; it has
  // to be whoever is signed in, as on the phone route.
  if (!actorIdentityAllows(ctx, Number(requesterId))) return false;

  const made = await createTicketRequest({
    requesterId: Number(requesterId),
    ownerId: Number(ownerId),
    area: String(area),
    tableLabel: String(tableLabel),
    items,
    note,
  });
  return { ok: true, ...made };
});

// The signed-in waiter's own requests for one table (see `/requests/mine`).
ipcHandle('requests:listMine', async (_e, input, ctx) => {
  assertDiningFloorEnabled();
  const requesterId = Number(ctx.session?.userId || 0);
  if (!requesterId) return [];
  return listRequesterTicketRequests({
    requesterId,
    area: String(input?.area || ''),
    tableLabel: String(input?.tableLabel || ''),
  });
});

// List pending requests for owner
ipcHandle('requests:listForOwner', async (_e, input, ctx) => {
  const ownerId = resolveActorUserId(ctx, input?.ownerId);
  if (!ownerId) return [];
  const rows = await prisma.ticketRequest.findMany({
    where: { ownerId, status: 'PENDING' as any },
    orderBy: { id: 'desc' },
  } as any);
  return rows.map((r: any) => ({
    id: r.id,
    area: r.area,
    tableLabel: r.tableLabel,
    requesterId: r.requesterId,
    items: r.itemsJson,
    note: r.note,
    createdAt: r.createdAt.toISOString(),
  }));
});

// Approve or reject. Status only — the owner's order screen adds the items
// (see `services/ticketRequests.ts`).
ipcHandle('requests:approve', async (_e, input, ctx) => {
  // Deciding a request addressed to a colleague adds items to their check.
  return decideTicketRequest({
    id: Number(input?.id),
    ownerId: resolveActorUserId(ctx, input?.ownerId),
    decision: 'APPROVED',
  });
});

ipcHandle('requests:reject', async (_e, input, ctx) => {
  return decideTicketRequest({
    id: Number(input?.id),
    ownerId: resolveActorUserId(ctx, input?.ownerId),
    decision: 'REJECTED',
  });
});

// Owner's OrderPage polls approved requests for current table
ipcHandle('requests:pollApprovedForTable', async (_e, input, ctx) => {
  const ownerId = resolveActorUserId(ctx, input?.ownerId);
  const area = String(input?.area || '');
  const tableLabel = String(input?.tableLabel || '');
  if (!ownerId || !area || !tableLabel) return [];
  const rows = await prisma.ticketRequest.findMany({
    where: { ownerId, area, tableLabel, status: 'APPROVED' as any },
    orderBy: { id: 'asc' },
  } as any);
  return rows.map((r: any) => ({ id: r.id, items: r.itemsJson, note: r.note }));
});

// Mark applied so we don’t re-apply
ipcHandle('requests:markApplied', async (_e, input, ctx) => {
  const ids: number[] = Array.isArray(input?.ids) ? input.ids : [];
  if (!ids.length) return false;
  // Owner (or admin) only: see `markTicketRequestsApplied`.
  const changed = await markTicketRequestsApplied({
    ids,
    actorUserId: resolveActorUserId(ctx, (input as any)?.ownerId),
    actorIsAdmin: ctx?.session?.role === 'ADMIN',
  });
  return changed > 0;
});
