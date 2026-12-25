/**
 * Durable claim on a fiscal registration.
 *
 * Registering an invoice is a side effect on a remote tax service that we
 * cannot undo, so the only defence against registering the same sale twice
 * is a record written BEFORE the request that survives a crash, a lost
 * response, and a retry arriving while the first call is still in flight.
 *
 * Two deliberate choices:
 *
 *   - The claim lives in `SyncState`, not `PrintJob`. Receipt history,
 *     shift summaries and the waiter reports all select `PrintJob` rows by
 *     `type: 'RECEIPT', attempts: 0` with no status filter, so a
 *     placeholder row there would be counted as revenue before the payment
 *     had been fiscalized at all.
 *   - It is also the FIRST place NSLF/NIVF are stored. The `PrintJob`
 *     audit row is written after the print dispatch and can fail; if the
 *     identifiers only lived in its payload, a failed insert would leave
 *     the tax service holding an invoice this POS has no trace of.
 */

import crypto from 'node:crypto';
import { prisma } from '@db/client';
import { notifyAdminsAndActor } from '../adminAlerts';
import type { FiscalDocInfo } from './completion';
import { logIgnored } from '../logIgnored';

const KEY_PREFIX = 'fiscal:claim:';
/** First key past every claim — `;` sorts right after `:`. */
const KEY_END = 'fiscal:claim;';

/**
 * How long a PENDING claim can sit before we stop believing another
 * attempt is still working on it.
 *
 * Must comfortably exceed the longest a single registration can legitimately
 * take, which is now the recovery sequence's wall-clock budget in
 * `recover.ts` (`DEFAULT_DEADLINE_MS`, 90s) rather than the old
 * `easyPosRequest` retry loop. Past this point the process almost certainly
 * died mid-request and the true outcome is unknowable without checking
 * easyPos.
 */
export const STALE_PENDING_MS = 5 * 60_000;

/**
 * When this process started. A PENDING claim last touched before it belongs
 * to an attempt from an earlier run: that attempt is gone (crash, power cut,
 * restart), so the claim is dead however young it is. Waiting out
 * `STALE_PENDING_MS` for it after a quick reboot is exactly the window in
 * which a waiter pays the same table again.
 */
export const PROCESS_STARTED_AT = Date.now();

/** Settled claims are audit trail, but not forever. */
const CLAIM_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
let lastPruneAt = 0;

export type FiscalClaimState =
  /** A registration request is in flight. */
  | 'PENDING'
  /** The provider accepted the invoice. Never register this sale again. */
  | 'REGISTERED'
  /** The provider definitively did not register it. Safe to retry. */
  | 'FAILED'
  /**
   * Nothing was filed (CIS/internet down) but the sale was taken. The host
   * must transmit this exact draft within the legal 48-hour window.
   */
  | 'DEFERRED'
  /**
   * The sale was voided before the deferred invoice was transmitted.
   * Never send this draft; nothing exists upstream.
   */
  | 'ABANDONED'
  /** Outcome indeterminate. A human must check easyPos before retrying. */
  | 'UNKNOWN'
  /**
   * The invoice was filed and then the sale changed underneath it — the
   * ticket was voided after payment. The declared document no longer
   * matches what happened, and only a corrective invoice in easyPos can
   * reconcile that.
   */
  | 'CORRECTION_REQUIRED'
  /** An admin confirmed the corrective invoice was filed. */
  | 'CORRECTED';

const CLAIM_STATES: FiscalClaimState[] = [
  'PENDING',
  'REGISTERED',
  'FAILED',
  'DEFERRED',
  'ABANDONED',
  'UNKNOWN',
  'CORRECTION_REQUIRED',
  'CORRECTED',
];

/** States that mean a person still has work to do in easyPos. */
const REVIEW_STATES = new Set<FiscalClaimState>([
  'UNKNOWN',
  'CORRECTION_REQUIRED',
]);

/** Must survive prune: still in flight, still to send, or still for a human. */
const KEEP_FROM_PRUNE = new Set<FiscalClaimState>([
  'PENDING',
  'DEFERRED',
  'UNKNOWN',
  'CORRECTION_REQUIRED',
]);

export interface StoredFiscalResult {
  nslf?: string;
  nivf?: string;
  /**
   * Electronic invoice identifier. Stored because a P9/P10 corrective can
   * only reference an invoice that has one — without it there is no way to
   * tell later whether a filed invoice can be cancelled electronically.
   */
  eic?: string;
  link?: string;
  qrCode?: string;
  status?: 'accepted' | 'pending';
  warning?: string;
  /** Invoice number and codes for the printed receipt. */
  doc?: FiscalDocInfo;
}

export interface FiscalClaimRecord {
  state: FiscalClaimState;
  /** Identifies the attempt that currently owns a PENDING claim. */
  attemptId: string;
  attempts: number;
  createdAt: string;
  updatedAt: string;
  context?: {
    area?: string;
    tableLabel?: string;
    total?: number;
    /**
     * The payment's idempotency key — what `PrintJob` and `Payment` are
     * stored under. Usually identical to the claim key, but not after a
     * payment reuses an invoice filed by an interrupted attempt, or after a
     * correction restates a deferred invoice under a new docId.
     */
    saleKey?: string;
    /** Fiscal payment type the invoice was filed with (CASH, CARD, …). */
    method?: string;
    /**
     * The easyPos environment (test or live) this invoice belongs to. Work
     * queued on one is never sent to the other: a sandbox sale must not
     * reach the tax service when the till goes live.
     */
    environment?: 'dev' | 'prod' | 'local';
  };
  result?: StoredFiscalResult;
  lastError?: string;
  /** Frozen invoice body for a deferred transmit. Byte-identical on replay. */
  draft?: unknown;
  /** ISO time the host should next try a deferred transmit. */
  nextAttemptAt?: string;
  /** Last 48h-window alert that was sent, so we do not spam. */
  lastAlertKey?: string;
  /**
   * Set when an invoice was filed but no sale was ever saved for it (the
   * till died between the two). Cleared when a sale is recorded against it.
   */
  orphanDetectedAt?: string;
  /**
   * On an ABANDONED claim: the docId of the invoice that replaced it, when a
   * correction restated an unsent invoice instead of just withdrawing it.
   */
  replacedBy?: string;
  /**
   * An earlier send of this docId may have reached easyPos and its outcome
   * was never confirmed. The next send asks `/invoice/status` first.
   */
  checkStatusFirst?: boolean;
  /**
   * On a DEFERRED claim: queued, but not to be sent until a person has
   * looked. Set when an earlier send may have been filed and easyPos cannot
   * be asked (the local middleware), or when easyPos refused the invoice.
   * The sale itself is recorded; only the filing waits. Listed for review;
   * the transmit loop skips it. Cleared by "Send again" in the review list.
   */
  holdReason?: string;
  /**
   * Why it is held, when that is known for certain (QA v0.2.104, #11):
   *   - `rejected`: easyPos answered with a refusal (4xx validation), so it
   *     was not filed;
   *   - `fiscal-off`: never sent (fiskalizimi off for that staff member).
   * Either way the invoice is definitely not filed (unless an earlier send
   * is unconfirmed, `checkStatusFirst`), so "Send again" needs no lookup.
   * Unset: the outcome of a send is unknown, or a sitting may be covered.
   */
  holdKind?: FiscalHoldKind;
}

export type FiscalHoldKind = 'rejected' | 'fiscal-off';

/** Held, and certainly not filed: no "I checked easyPos" needed. */
export function heldClaimIsDefinitelyNotFiled(
  record: Pick<
    FiscalClaimRecord,
    'state' | 'holdReason' | 'holdKind' | 'checkStatusFirst' | 'result'
  >,
): boolean {
  return (
    record.state === 'DEFERRED' &&
    Boolean(record.holdReason) &&
    (record.holdKind === 'rejected' || record.holdKind === 'fiscal-off') &&
    record.checkStatusFirst !== true &&
    !String(record.result?.nivf || '').trim()
  );
}

export type FiscalClaimDecision =
  /** No prior registration. Caller owns the claim and should fiscalize. */
  | { outcome: 'proceed'; attemptId: string }
  /** Already registered — reuse these identifiers, do not call the provider. */
  | { outcome: 'replay'; result: StoredFiscalResult }
  /**
   * The invoice was withdrawn before CIS accepted it. Do not file it, and
   * do not treat the payment as fiscalized.
   */
  | { outcome: 'withdrawn'; reason: string; replacedBy?: string }
  /** Another attempt is mid-flight. Back off and let it finish. */
  | { outcome: 'in-flight' }
  /** Outcome unknowable. Needs a human to reconcile against easyPos. */
  | {
      outcome: 'needs-review';
      reason: string;
      /**
       * True when an earlier attempt already raised this for review, so a
       * replay of the same payment doesn't re-alert every admin.
       */
      alreadyReported: boolean;
    };

export function fiscalClaimKey(idempotencyKey: string): string {
  return `${KEY_PREFIX}${idempotencyKey}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function newAttemptId(): string {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : crypto.randomBytes(16).toString('hex');
}

function parseRecord(valueJson: unknown): FiscalClaimRecord | null {
  if (!valueJson || typeof valueJson !== 'object') return null;
  const raw = valueJson as Record<string, unknown>;
  const state = String(raw.state || '') as FiscalClaimState;
  if (!CLAIM_STATES.includes(state)) return null;
  return {
    state,
    attemptId: String(raw.attemptId || ''),
    attempts: Number(raw.attempts || 0),
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
    context: (raw.context as FiscalClaimRecord['context']) || undefined,
    result: (raw.result as StoredFiscalResult) || undefined,
    lastError: raw.lastError ? String(raw.lastError) : undefined,
    draft: raw.draft !== undefined ? raw.draft : undefined,
    nextAttemptAt: raw.nextAttemptAt ? String(raw.nextAttemptAt) : undefined,
    lastAlertKey: raw.lastAlertKey ? String(raw.lastAlertKey) : undefined,
    orphanDetectedAt: raw.orphanDetectedAt
      ? String(raw.orphanDetectedAt)
      : undefined,
    replacedBy: raw.replacedBy ? String(raw.replacedBy) : undefined,
    checkStatusFirst: raw.checkStatusFirst === true ? true : undefined,
    holdReason: raw.holdReason ? String(raw.holdReason) : undefined,
    holdKind:
      raw.holdKind === 'rejected' || raw.holdKind === 'fiscal-off'
        ? raw.holdKind
        : undefined,
  };
}

/**
 * Serialise everything that moves one claim between states.
 *
 * The claim is read, decided on and rewritten in several steps, and three
 * independent actors do that: a payment (and its replays), the deferred
 * transmit loop, and a void or admin reversal withdrawing an unsent invoice.
 * Interleaved, a reversal could mark a claim ABANDONED while the loop was
 * already sending it — and the loop's settle would then record the invoice
 * as filed for a sale that had been cancelled. Every such sequence runs
 * under this per-claim lock. It is not re-entrant: never call it for a key
 * from inside a section already holding that key.
 */
const claimLocks = new Map<string, Promise<void>>();

/** Long enough for a full recovery sequence (90s) plus request timeouts. */
export const CLAIM_LOCK_WAIT_MS = 150_000;

export class FiscalClaimBusyError extends Error {
  readonly code = 'FISCAL_CLAIM_BUSY';
  constructor(idempotencyKey: string) {
    super(
      `The invoice for docId ${idempotencyKey} is being sent to fiskalizimi right now. Try again in a minute.`,
    );
  }
}

export function withFiscalClaimLock<T>(
  idempotencyKey: string,
  fn: () => Promise<T>,
  waitMs: number = CLAIM_LOCK_WAIT_MS,
): Promise<T> {
  const key = String(idempotencyKey || '');
  const previous = claimLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => mine);
  claimLocks.set(key, tail);
  void tail.then(() => {
    if (claimLocks.get(key) === tail) claimLocks.delete(key);
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const acquired = new Promise<void>((resolve, reject) => {
    void previous.then(() => {
      if (timer) clearTimeout(timer);
      if (timedOut) {
        release();
        return;
      }
      resolve();
    });
    if (waitMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        reject(new FiscalClaimBusyError(key));
      }, waitMs);
    }
  });

  return acquired.then(async () => {
    try {
      return await fn();
    } finally {
      release();
    }
  });
}

/** True while some sequence holds the lock for this claim. */
export function isFiscalClaimLocked(idempotencyKey: string): boolean {
  return claimLocks.has(String(idempotencyKey || ''));
}

/**
 * A PENDING claim whose attempt can no longer be running: it was started by
 * an earlier process, or it has outlived the longest a registration can
 * take. Its invoice may or may not exist upstream.
 */
export function isDeadPendingClaim(
  record: Pick<FiscalClaimRecord, 'state' | 'updatedAt' | 'createdAt'>,
  now: number = Date.now(),
): boolean {
  if (record.state !== 'PENDING') return false;
  const touched = Date.parse(record.updatedAt || record.createdAt);
  if (!Number.isFinite(touched)) return true;
  return touched < PROCESS_STARTED_AT || now - touched >= STALE_PENDING_MS;
}

export async function readFiscalClaim(
  idempotencyKey: string,
): Promise<FiscalClaimRecord | null> {
  if (!idempotencyKey) return null;
  const row = await prisma.syncState
    .findUnique({ where: { key: fiscalClaimKey(idempotencyKey) } })
    .catch(logIgnored('claims:381', null));
  return parseRecord((row as any)?.valueJson);
}

async function writeClaim(
  idempotencyKey: string,
  record: FiscalClaimRecord,
): Promise<void> {
  const key = fiscalClaimKey(idempotencyKey);
  if (record.state === 'DEFERRED') noteDeferredClaimWritten();
  await prisma.syncState.upsert({
    where: { key },
    create: { key, valueJson: record as any },
    update: { valueJson: record as any },
  });
}

/**
 * Decide whether this attempt may call the fiscal provider, and record the
 * intent durably before it does.
 *
 * Throws if the claim cannot be persisted. That is deliberate: without a
 * durable claim there is nothing stopping a retry from registering the sale
 * a second time, so refusing the payment is the safer failure.
 */
export async function claimFiscalRegistration(
  idempotencyKey: string,
  context?: FiscalClaimRecord['context'],
): Promise<FiscalClaimDecision> {
  if (!idempotencyKey) {
    throw new Error('A fiscal claim requires an idempotency key.');
  }
  void pruneFiscalClaims().catch(logIgnored('claims:413', undefined));

  const attemptId = newAttemptId();
  const key = fiscalClaimKey(idempotencyKey);
  const fresh: FiscalClaimRecord = {
    state: 'PENDING',
    attemptId,
    attempts: 1,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    context,
  };

  try {
    await prisma.syncState.create({
      data: { key, valueJson: fresh as any },
    });
    return { outcome: 'proceed', attemptId };
  } catch (e: any) {
    // P2002 = a claim for this sale already exists. Anything else is a
    // storage failure, and proceeding unclaimed risks a duplicate invoice.
    if (e?.code !== 'P2002') throw e;
  }

  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing) {
    // Row exists but is unreadable. Treat as unknown rather than guessing.
    return {
      outcome: 'needs-review',
      reason: 'Fiscal claim record is corrupt and cannot be interpreted.',
      alreadyReported: false,
    };
  }

  // An invoice exists upstream in all three cases, so never send again.
  if (
    existing.state === 'REGISTERED' ||
    existing.state === 'CORRECTION_REQUIRED' ||
    existing.state === 'CORRECTED'
  ) {
    return { outcome: 'replay', result: existing.result || {} };
  }

  if (existing.state === 'ABANDONED') {
    // A NIVF on a withdrawn claim means CIS already has the invoice. Replaying
    // it as an empty success would record a sale with no fiscal codes, and
    // rejecting it would invite a new Pay tap to file a second one.
    const nivf = String(existing.result?.nivf || '').trim();
    if (nivf) {
      return {
        outcome: 'needs-review',
        reason:
          `This payment was marked withdrawn, but NIVF ${nivf} is stored on it.` +
          ' Check this docId in easyPos before taking the payment again.',
        alreadyReported: false,
      };
    }
    const replacedBy = String(existing.replacedBy || '').trim();
    return {
      outcome: 'withdrawn',
      ...(replacedBy ? { replacedBy } : {}),
      reason: replacedBy
        ? `This payment was withdrawn before fiskalizimi received it. A replacement invoice is queued under docId ${replacedBy}, so this payment will not be sent.`
        : 'This payment was withdrawn before fiskalizimi received it (the ticket was voided or the invoice was dropped). It will not be sent. Take a new payment if the sale is still owed.',
    };
  }

  if (existing.state === 'UNKNOWN') {
    return {
      outcome: 'needs-review',
      reason:
        existing.lastError ||
        'A previous attempt ended without a confirmed fiscal outcome.',
      alreadyReported: true,
    };
  }

  if (existing.state === 'PENDING') {
    if (!isDeadPendingClaim(existing)) {
      return { outcome: 'in-flight' };
    }
    // Nothing settled this claim within the provider's whole budget, so the
    // process died mid-request. The invoice may or may not exist upstream.
    await writeClaim(idempotencyKey, {
      ...existing,
      state: 'UNKNOWN',
      updatedAt: nowIso(),
      lastError:
        'Fiscalization was interrupted; the provider outcome was never confirmed.',
    });
    return {
      outcome: 'needs-review',
      reason:
        'Fiscalization was interrupted before the provider confirmed the invoice.',
      alreadyReported: false,
    };
  }

  // Queued but waiting for a person (an earlier send may have been filed,
  // or easyPos refused it): a replay of the payment must not send it.
  if (existing.state === 'DEFERRED' && existing.holdReason) {
    return {
      outcome: 'needs-review',
      reason: existing.holdReason,
      alreadyReported: true,
    };
  }

  // FAILED / DEFERRED: nothing was filed, so a retry is safe.
  // Take ownership with a new attempt id, then confirm we won the race —
  // if another attempt wrote after us, let that one proceed instead.
  const retry: FiscalClaimRecord = {
    ...existing,
    state: 'PENDING',
    attemptId,
    attempts: existing.attempts + 1,
    updatedAt: nowIso(),
    lastError: undefined,
  };
  await writeClaim(idempotencyKey, retry);
  const confirmed = await readFiscalClaim(idempotencyKey);
  if (confirmed?.attemptId !== attemptId) {
    return { outcome: 'in-flight' };
  }
  return { outcome: 'proceed', attemptId };
}

async function settle(
  idempotencyKey: string,
  attemptId: string,
  patch: Partial<FiscalClaimRecord> & { state: FiscalClaimState },
): Promise<void> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing) return;
  // A settle from a superseded attempt must not overwrite the owner's
  // outcome — in particular it must never downgrade REGISTERED.
  if (existing.attemptId !== attemptId) return;
  await writeClaim(idempotencyKey, {
    ...existing,
    ...patch,
    updatedAt: nowIso(),
  });
}

/** The provider accepted the invoice. This sale must never be sent again. */
export async function settleFiscalClaimRegistered(
  idempotencyKey: string,
  attemptId: string,
  result: StoredFiscalResult,
): Promise<void> {
  await settle(idempotencyKey, attemptId, {
    state: 'REGISTERED',
    result,
    lastError: undefined,
  });
}

/** The provider definitively did not register it. A retry is safe. */
export async function settleFiscalClaimFailed(
  idempotencyKey: string,
  attemptId: string,
  error: string,
): Promise<void> {
  await settle(idempotencyKey, attemptId, {
    state: 'FAILED',
    lastError: error,
  });
}

/**
 * CIS/internet was unreachable. The sale may complete; this draft is
 * transmitted later under the same docId.
 */
export async function settleFiscalClaimDeferred(
  idempotencyKey: string,
  attemptId: string,
  error: string,
  draft: unknown,
  nextAttemptAt: string,
  options?: {
    checkStatusFirst?: boolean;
    holdReason?: string;
    holdKind?: FiscalHoldKind;
  },
): Promise<void> {
  const existing = await readFiscalClaim(idempotencyKey);
  // Once set, the flag stays until the docId is confirmed one way or the
  // other: a later offline failure says nothing about the earlier send.
  const checkStatusFirst =
    existing?.checkStatusFirst === true || options?.checkStatusFirst === true;
  await settle(idempotencyKey, attemptId, {
    state: 'DEFERRED',
    lastError: error,
    draft: draft ?? existing?.draft,
    nextAttemptAt,
    ...(checkStatusFirst ? { checkStatusFirst: true } : {}),
    // Each deferral decides afresh whether a person must look first.
    holdReason: options?.holdReason || undefined,
    holdKind: options?.holdReason ? options?.holdKind : undefined,
  });
}

/** Short pauses between claim writes. The first attempt does not wait. */
const CLAIM_WRITE_DELAYS_MS = [0, 15, 40, 120];

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function holdsRegistration(
  saved: FiscalClaimRecord | null,
  result: StoredFiscalResult,
): boolean {
  if (!saved) return false;
  if (
    saved.state !== 'REGISTERED' &&
    saved.state !== 'CORRECTED' &&
    saved.state !== 'CORRECTION_REQUIRED'
  ) {
    return false;
  }
  const wantedNivf = String(result.nivf || '').trim();
  const savedNivf = String(saved.result?.nivf || '').trim();
  if (wantedNivf) return savedNivf === wantedNivf;
  const wantedNslf = String(result.nslf || '').trim();
  const savedNslf = String(saved.result?.nslf || '').trim();
  if (wantedNslf) return savedNslf === wantedNslf;
  return false;
}

/**
 * The sentence admins see when CIS already issued a NIVF and the claim
 * store did not keep it. The identifiers have to be in the text: if the
 * write keeps failing, this notification is the only local copy.
 */
export function acceptedButUnstoredMessage(
  result: StoredFiscalResult,
  detail: string,
): string {
  const ids = [
    result.nivf ? `NIVF ${result.nivf}` : '',
    result.nslf ? `NSLF ${result.nslf}` : '',
    result.eic ? `EIC ${result.eic}` : '',
  ].filter(Boolean);
  return (
    `Fiskalizimi accepted this invoice${ids.length ? ` (${ids.join(', ')})` : ''}` +
    ` but the local record could not be saved: ${detail}.` +
    ' Do not take this payment again until this docId is resolved in Settings › Fiskalizimi.'
  );
}

export interface RegisteredCommit {
  /** The claim is REGISTERED and holds the identifiers CIS returned. */
  ok: boolean;
  /**
   * CIS accepted the invoice and the claim was parked as UNKNOWN with those
   * identifiers, so a retry will not file it again.
   */
  parkedUnknown: boolean;
  message?: string;
}

/**
 * Persist a registration CIS has already confirmed.
 *
 * The write is retried and then read back. A thrown error, or a settle that
 * quietly no-ops, must not be reported as success: the claim is the only
 * durable trace of the NIVF if the receipt row never lands. When REGISTERED
 * cannot be written, the claim is parked UNKNOWN with the identifiers on it
 * so the review queue has them and nothing sends the invoice again.
 */
export async function commitRegisteredFiscalClaim(
  idempotencyKey: string,
  attemptId: string,
  result: StoredFiscalResult,
  options?: { sleep?: (ms: number) => Promise<void> },
): Promise<RegisteredCommit> {
  const sleep = options?.sleep ?? pause;
  let lastError = 'the fiscal claim could not be saved';
  for (let i = 0; i < CLAIM_WRITE_DELAYS_MS.length; i++) {
    if (CLAIM_WRITE_DELAYS_MS[i]) await sleep(CLAIM_WRITE_DELAYS_MS[i]);
    try {
      await settleFiscalClaimRegistered(idempotencyKey, attemptId, result);
    } catch (e: any) {
      lastError = String(e?.message || e);
    }
    try {
      const saved = await readFiscalClaim(idempotencyKey);
      if (holdsRegistration(saved, result)) {
        return { ok: true, parkedUnknown: false };
      }
    } catch (e: any) {
      lastError = String(e?.message || e);
    }
  }

  const message = acceptedButUnstoredMessage(result, lastError);
  for (let i = 0; i < 2; i++) {
    if (i) await sleep(CLAIM_WRITE_DELAYS_MS[1] || 15);
    try {
      await parkAcceptedRegistration(
        idempotencyKey,
        attemptId,
        result,
        message,
      );
      const saved = await readFiscalClaim(idempotencyKey);
      if (holdsRegistration(saved, result)) {
        return { ok: true, parkedUnknown: false };
      }
      const ids = String(
        saved?.result?.nivf || saved?.result?.nslf || '',
      ).trim();
      if (saved?.state === 'UNKNOWN' && ids) {
        return { ok: false, parkedUnknown: true, message };
      }
    } catch (e: any) {
      lastError = String(e?.message || e);
    }
  }
  return {
    ok: false,
    parkedUnknown: false,
    message: acceptedButUnstoredMessage(result, lastError),
  };
}

/**
 * CIS accepted the invoice and REGISTERED would not stick. Park the
 * identifiers on UNKNOWN so a retry cannot file a second document.
 * Caller must hold the claim lock. Never downgrades a registration.
 */
async function parkAcceptedRegistration(
  idempotencyKey: string,
  attemptId: string,
  result: StoredFiscalResult,
  message: string,
): Promise<void> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing || existing.attemptId !== attemptId) return;
  if (
    existing.state === 'REGISTERED' ||
    existing.state === 'CORRECTED' ||
    existing.state === 'CORRECTION_REQUIRED'
  ) {
    return;
  }
  await writeClaim(idempotencyKey, {
    ...existing,
    state: 'UNKNOWN',
    result,
    lastError: message,
    updatedAt: nowIso(),
  });
}

/**
 * Queue an invoice CIS never received.
 *
 * Read back DEFERRED with the draft attached. `releaseOnFailure` marks the
 * claim FAILED when the queue write does not stick, so a payment that was
 * not recorded can be sent on the next tap. The transmit loop leaves the
 * claim PENDING (the draft is already on it); the sweep puts a dead PENDING
 * claim that still has a draft back on the queue.
 */
export async function commitDeferredFiscalClaim(
  idempotencyKey: string,
  attemptId: string,
  error: string,
  draft: unknown,
  nextAttemptAt: string,
  options?: {
    sleep?: (ms: number) => Promise<void>;
    /** Mark FAILED so an unrecorded payment can be sent on the next tap. */
    releaseOnFailure?: boolean;
    /** An earlier send may have reached easyPos; check status before resending. */
    checkStatusFirst?: boolean;
    /** Queue it, but leave it for a person before sending (see `holdReason`). */
    holdReason?: string;
    holdKind?: FiscalHoldKind;
  },
): Promise<boolean> {
  const sleep = options?.sleep ?? pause;
  for (let i = 0; i < CLAIM_WRITE_DELAYS_MS.length; i++) {
    if (CLAIM_WRITE_DELAYS_MS[i]) await sleep(CLAIM_WRITE_DELAYS_MS[i]);
    try {
      await settleFiscalClaimDeferred(
        idempotencyKey,
        attemptId,
        error,
        draft,
        nextAttemptAt,
        {
          checkStatusFirst: options?.checkStatusFirst,
          holdReason: options?.holdReason,
          holdKind: options?.holdKind,
        },
      );
    } catch {
      // The read-back is the proof, not the absence of a throw.
    }
    const saved = await readFiscalClaim(idempotencyKey).catch(
      logIgnored('claims:814', null),
    );
    if (saved?.state === 'DEFERRED' && saved.draft != null) return true;
  }
  // FAILED lets the next tap send without asking first, so it is only safe
  // when nothing may have reached easyPos.
  if (options?.releaseOnFailure && !options?.checkStatusFirst) {
    try {
      await settleFiscalClaimFailed(
        idempotencyKey,
        attemptId,
        `Could not queue the invoice for later transmission: ${error}`,
      );
    } catch {
      // The claim stays PENDING. Nothing was filed.
    }
  }
  return false;
}

/**
 * A deferred retry died after the claim had already moved to PENDING, draft
 * still attached. Put it back on the queue, marked so the next send asks
 * `/invoice/status` first: the interrupted send may have been filed. A
 * PENDING claim with no draft has no body to check against and stays for
 * review. Caller must hold the claim lock.
 */
export async function requeueDeadDeferredDraftUnlocked(
  idempotencyKey: string,
): Promise<boolean> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing || !isDeadPendingClaim(existing) || existing.draft == null) {
    return false;
  }
  await writeClaim(idempotencyKey, {
    ...existing,
    state: 'DEFERRED',
    checkStatusFirst: true,
    nextAttemptAt: nowIso(),
    updatedAt: nowIso(),
    lastError:
      existing.lastError ||
      'Interrupted while sending a queued invoice. Queued again under the same docId.',
  });
  return true;
}

/**
 * The sitting was voided before a deferred invoice went out. Drop the
 * draft so the host loop cannot file a tax document for a cancelled sale.
 */
export async function abandonUnsentFiscalClaim(
  idempotencyKey: string,
  reason: string,
): Promise<boolean> {
  return withFiscalClaimLock(idempotencyKey, () =>
    abandonUnsentFiscalClaimUnlocked(idempotencyKey, reason),
  );
}

/**
 * The body of {@link abandonUnsentFiscalClaim}, for callers that already
 * hold the claim lock.
 *
 * Only DEFERRED and FAILED are provably unsent. A PENDING claim is either
 * being sent right now or was interrupted mid-send, and in both cases the
 * invoice may exist — marking it ABANDONED would hide a filed invoice for a
 * cancelled sale. Those are left for {@link markDeadPendingUnknown} and the
 * review queue instead.
 *
 * A claim marked `checkStatusFirst` is not provably unsent either: an
 * earlier send may have reached easyPos. It is withdrawn only after
 * easyPos said it has never seen the docId (`statusConfirmedAbsent`).
 */
export async function abandonUnsentFiscalClaimUnlocked(
  idempotencyKey: string,
  reason: string,
  options?: { replacedBy?: string; statusConfirmedAbsent?: boolean },
): Promise<boolean> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing) return false;
  if (existing.state !== 'DEFERRED' && existing.state !== 'FAILED') {
    return false;
  }
  if (existing.checkStatusFirst && !options?.statusConfirmedAbsent) {
    return false;
  }
  await writeClaim(idempotencyKey, {
    ...existing,
    state: 'ABANDONED',
    updatedAt: nowIso(),
    lastError: reason,
    draft: undefined,
    nextAttemptAt: undefined,
    ...(options?.replacedBy ? { replacedBy: options.replacedBy } : {}),
  });
  return true;
}

/**
 * Move an interrupted (dead) PENDING claim to UNKNOWN so it reaches the
 * review queue. Returns true when it did. Caller must hold the claim lock.
 */
export async function markDeadPendingUnknownUnlocked(
  idempotencyKey: string,
  note?: string,
): Promise<boolean> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing || !isDeadPendingClaim(existing)) return false;
  await writeClaim(idempotencyKey, {
    ...existing,
    state: 'UNKNOWN',
    updatedAt: nowIso(),
    lastError:
      note ||
      'Fiscalization was interrupted (the till closed or lost power mid-send); easyPos never confirmed whether the invoice was filed.',
  });
  return true;
}

/**
 * A queued invoice whose earlier send was never confirmed, met by a void.
 * It must not go out for a cancelled sale, and it may already exist, so it
 * stops here and goes to review. Caller must hold the claim lock.
 */
export async function parkUnconfirmedClaimUnlocked(
  idempotencyKey: string,
  note: string,
): Promise<boolean> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing || !existing.checkStatusFirst) return false;
  if (existing.state !== 'DEFERRED' && existing.state !== 'FAILED') {
    return false;
  }
  await writeClaim(idempotencyKey, {
    ...existing,
    state: 'UNKNOWN',
    updatedAt: nowIso(),
    nextAttemptAt: undefined,
    lastError: `${existing.lastError ? `${existing.lastError} · ` : ''}${note}`,
  });
  return true;
}

/**
 * Hold a queued invoice for a person (`holdReason`), as a refusal is held
 * today. For claims queued by older versions that read a refusal as an
 * outage and kept resending it (`reviewBackfill.ts`). Caller holds the lock.
 */
export async function holdDeferredClaimForReviewUnlocked(
  idempotencyKey: string,
  holdReason: string,
): Promise<boolean> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing || existing.state !== 'DEFERRED' || existing.holdReason) {
    return false;
  }
  await writeClaim(idempotencyKey, {
    ...existing,
    holdReason,
    holdKind: 'rejected',
    updatedAt: nowIso(),
  });
  return true;
}

/**
 * A review entry for a sale that has no invoice and no record of one: a
 * person checks easyPos for the docId. Never overwrites an existing claim.
 */
export async function createReviewFiscalClaim(
  idempotencyKey: string,
  input: {
    context: FiscalClaimRecord['context'];
    reason: string;
    createdAt?: string;
  },
): Promise<boolean> {
  const at = nowIso();
  try {
    await prisma.syncState.create({
      data: {
        key: fiscalClaimKey(idempotencyKey),
        valueJson: {
          state: 'UNKNOWN',
          attemptId: newAttemptId(),
          attempts: 0,
          createdAt: input.createdAt || at,
          updatedAt: at,
          context: input.context,
          lastError: input.reason,
        } satisfies FiscalClaimRecord as any,
      },
    });
    return true;
  } catch (e: any) {
    if (e?.code === 'P2002') return false;
    throw e;
  }
}

/** Record extra context on a claim without changing its state. */
export async function annotateFiscalClaimUnlocked(
  idempotencyKey: string,
  patch: Partial<
    Pick<FiscalClaimRecord, 'lastError' | 'orphanDetectedAt' | 'draft'>
  > & {
    saleKey?: string;
  },
): Promise<void> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing) return;
  const { saleKey, ...rest } = patch;
  await writeClaim(idempotencyKey, {
    ...existing,
    ...rest,
    ...(saleKey ? { context: { ...(existing.context || {}), saleKey } } : {}),
    updatedAt: nowIso(),
  });
}

/**
 * Put a reviewed claim back on the transmit queue (its draft is kept), due
 * now, with any hold cleared. Caller holds the claim lock and has
 * established that easyPos does not have this docId.
 */
export async function requeueReviewedClaimUnlocked(
  idempotencyKey: string,
  options: { checkStatusFirst: boolean; note: string },
): Promise<boolean> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing || existing.draft == null) return false;
  await writeClaim(idempotencyKey, {
    ...existing,
    state: 'DEFERRED',
    nextAttemptAt: nowIso(),
    updatedAt: nowIso(),
    lastError: options.note,
    holdReason: undefined,
    holdKind: undefined,
    checkStatusFirst: options.checkStatusFirst ? true : undefined,
  });
  const saved = await readFiscalClaim(idempotencyKey);
  return saved?.state === 'DEFERRED' && !saved.holdReason;
}

/**
 * A reviewed claim with no stored draft (written before drafts were kept on
 * review claims): release it so the parked payment can be sent again under
 * the same docId. Caller holds the claim lock.
 */
export async function releaseReviewedClaimUnlocked(
  idempotencyKey: string,
  options: { checkStatusFirst: boolean; note: string },
): Promise<boolean> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing) return false;
  await writeClaim(idempotencyKey, {
    ...existing,
    state: 'FAILED',
    updatedAt: nowIso(),
    lastError: options.note,
    holdReason: undefined,
    holdKind: undefined,
    checkStatusFirst: options.checkStatusFirst ? true : undefined,
  });
  return true;
}

/** Write a brand-new claim (a restated invoice replacing an unsent one). */
export async function createDeferredFiscalClaim(
  idempotencyKey: string,
  input: {
    context: FiscalClaimRecord['context'];
    draft: unknown;
    reason: string;
    /**
     * When the sale happened. The 48-hour transmit window runs from the
     * sale, not from when a correction restated its invoice.
     */
    createdAt?: string;
  },
): Promise<void> {
  const at = nowIso();
  noteDeferredClaimWritten();
  await prisma.syncState.create({
    data: {
      key: fiscalClaimKey(idempotencyKey),
      valueJson: {
        state: 'DEFERRED',
        attemptId: newAttemptId(),
        attempts: 0,
        createdAt: input.createdAt || at,
        updatedAt: at,
        context: input.context,
        draft: input.draft,
        nextAttemptAt: at,
        lastError: input.reason,
      } satisfies FiscalClaimRecord as any,
    },
  });
}

/** Every claim touched at or after `since`, parsed. */
export async function listFiscalClaimsUpdatedSince(
  since: Date,
): Promise<Array<{ idempotencyKey: string; record: FiscalClaimRecord }>> {
  const rows = await prisma.syncState
    .findMany({
      where: { key: { startsWith: KEY_PREFIX }, updatedAt: { gte: since } },
    })
    .catch(() => [] as any[]);
  const out: Array<{ idempotencyKey: string; record: FiscalClaimRecord }> = [];
  for (const row of rows as any[]) {
    const record = parseRecord(row?.valueJson);
    if (record) {
      out.push({
        idempotencyKey: String(row.key).slice(KEY_PREFIX.length),
        record,
      });
    }
  }
  return out;
}

/** SQL for the claims of one table (`listFiscalClaimsForTableSince`). */
export function tableClaimsQuery(
  area: string,
  tableLabel: string,
): { sql: string; args: string[] } {
  const ctx = (field: string) =>
    `(CASE WHEN json_valid("valueJson") THEN json_extract("valueJson", '$.context.${field}') END)`;
  return {
    sql:
      `SELECT "key", "valueJson", "updatedAt" FROM "SyncState" ` +
      `WHERE "key" >= ? AND "key" < ? AND ${ctx('area')} = ? AND ${ctx('tableLabel')} = ?`,
    args: [KEY_PREFIX, KEY_END, area, tableLabel],
  };
}

function updatedAtMs(row: any, record: FiscalClaimRecord): number {
  const raw = row?.updatedAt;
  const fromRow =
    raw instanceof Date
      ? raw.getTime()
      : typeof raw === 'number'
        ? raw
        : Date.parse(String(raw ?? ''));
  if (Number.isFinite(fromRow)) return fromRow;
  return Date.parse(record.updatedAt) || 0;
}

/**
 * This table's claims updated since `since`. Every payment looks here
 * (the sitting check, H1) and so does every void. They used to load every
 * claim of every table updated since then, parse them all and keep this
 * table's: the work per payment grew with the day's sales, which is how
 * CPU and memory rose under load (QA v0.2.104, #16). The table is matched
 * in SQL; the time in JS (SQLite DateTime is stored in mixed formats).
 */
export async function listFiscalClaimsForTableSince(input: {
  area: string;
  tableLabel: string;
  since: Date;
}): Promise<Array<{ idempotencyKey: string; record: FiscalClaimRecord }>> {
  const sinceMs = input.since.getTime();
  let rows: any[];
  try {
    const { sql, args } = tableClaimsQuery(input.area, input.tableLabel);
    rows = (await prisma.$queryRawUnsafe(sql, ...args)) as any[];
  } catch {
    // Never miss an invoice over a query: the old scan still works.
    return (await listFiscalClaimsUpdatedSince(input.since)).filter(
      (r) =>
        r.record.context?.area === input.area &&
        r.record.context?.tableLabel === input.tableLabel,
    );
  }
  const out: Array<{ idempotencyKey: string; record: FiscalClaimRecord }> = [];
  for (const row of rows) {
    const key = String(row?.key || '');
    if (!key.startsWith(KEY_PREFIX)) continue;
    let value = row?.valueJson;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        continue;
      }
    }
    const record = parseRecord(value);
    if (!record) continue;
    if (record.context?.area !== input.area) continue;
    if (record.context?.tableLabel !== input.tableLabel) continue;
    if (updatedAtMs(row, record) < sinceMs) continue;
    out.push({ idempotencyKey: key.slice(KEY_PREFIX.length), record });
  }
  return out;
}

/** We cannot tell whether the invoice registered. Block automatic retries. */
export async function settleFiscalClaimUnknown(
  idempotencyKey: string,
  attemptId: string,
  error: string,
): Promise<void> {
  await settle(idempotencyKey, attemptId, {
    state: 'UNKNOWN',
    lastError: error,
  });
}

/**
 * Resolve a claim a human has reconciled against easyPos, so the sale can
 * either be retried or recorded without another registration.
 */
export async function resolveFiscalClaim(
  idempotencyKey: string,
  resolution: 'retry' | 'registered' | 'corrected',
  result?: StoredFiscalResult,
): Promise<boolean> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing) return false;
  if (resolution === 'corrected') {
    await writeClaim(idempotencyKey, {
      ...existing,
      state: 'CORRECTED',
      updatedAt: nowIso(),
      lastError: undefined,
    });
    return true;
  }
  await writeClaim(idempotencyKey, {
    ...existing,
    state: resolution === 'registered' ? 'REGISTERED' : 'FAILED',
    result: resolution === 'registered' ? result || existing.result : undefined,
    updatedAt: nowIso(),
    lastError:
      resolution === 'registered'
        ? undefined
        : 'Cleared for retry by an admin.',
  });
  return true;
}

/**
 * Record that a filed invoice no longer matches reality.
 *
 * This POS cannot issue the corrective document itself, and quietly
 * closing the table would leave the tax service holding an invoice for a
 * sale that did not happen. So the divergence is stored against the
 * original claim — with the NSLF/NIVF needed to correct it — and pushed to
 * the same review queue as an unconfirmed outcome.
 *
 * Returns false when there was no fiscalized payment to correct.
 */
export async function flagFiscalCorrectionRequired(input: {
  idempotencyKey: string;
  reason: string;
  /** easyPos was unreachable; the document is queued and resent on its own. */
  queued?: boolean;
  actorUserId?: number;
  context?: FiscalClaimRecord['context'];
  result?: StoredFiscalResult;
}): Promise<boolean> {
  const key = String(input.idempotencyKey || '').trim();
  if (!key) return false;
  const existing = await readFiscalClaim(key);
  // Already flagged: don't re-alert on a second void of the same ticket.
  if (existing?.state === 'CORRECTION_REQUIRED') return true;

  const record: FiscalClaimRecord = {
    state: 'CORRECTION_REQUIRED',
    attemptId: existing?.attemptId || newAttemptId(),
    attempts: existing?.attempts || 1,
    createdAt: existing?.createdAt || nowIso(),
    updatedAt: nowIso(),
    context: input.context || existing?.context,
    result: input.result || existing?.result,
    lastError: input.reason,
  };
  await writeClaim(key, record);

  const where = [
    record.context?.area,
    record.context?.tableLabel && `Table ${record.context.tableLabel}`,
  ]
    .filter(Boolean)
    .join(' ');
  const cancel = /cancel/i.test(input.reason);
  const doc = cancel ? 'cancellation' : 'corrective invoice';
  await notifyAdminsAndActor({
    message: input.queued
      ? `Fiskalizimi could not be reached, so the ${doc}${where ? ` for ${where}` : ''} is queued. It is sent automatically when the connection is back.`
      : `Fiskalizimi needs a ${doc}${where ? ` on ${where}` : ''}. File it in Settings › Fiskalizimi.`,
    actorUserId: input.actorUserId,
    type: 'SECURITY',
  }).catch(logIgnored('claims:1253', undefined));
  return true;
}

/**
 * Filed claims whose sale is saved: the claim's job (one invoice per sale)
 * is done once the payment row holds the invoice codes, and a replay of
 * the payment is answered from that row before fiskalizimi is reached.
 */
export const SETTLED_CLAIM_TTL_MS = 48 * 60 * 60 * 1000;
/** Refused or withdrawn claims: kept a week for "what happened?". */
export const DEAD_CLAIM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PRUNE_PAGE = 500;

/**
 * Which claims may go. Pure, for tests.
 *
 * Settled claims used to be kept 90 days, each with its whole invoice
 * draft: one busy service left 23k rows (11.7 MB). Now:
 *   - REGISTERED, its sale saved with the invoice codes: after 48 h;
 *   - FAILED / ABANDONED: after 7 days;
 *   - anything else settled: after 90 days, as before.
 * Never: anything in flight, queued, or waiting for a person, nor a filed
 * invoice no sale was matched to (`orphanDetectedAt`), whatever its age.
 */
export function claimMayBePruned(input: {
  record: FiscalClaimRecord | null;
  updatedAtMs: number;
  now: number;
  /** The sale for this claim is saved with its invoice codes. */
  saleSaved: boolean;
}): boolean {
  const { record, now } = input;
  const age = now - input.updatedAtMs;
  if (!record) return age >= CLAIM_TTL_MS;
  if (KEEP_FROM_PRUNE.has(record.state)) return false;
  if (record.state === 'REGISTERED') {
    if (record.orphanDetectedAt) return false;
    if (input.saleSaved && age >= SETTLED_CLAIM_TTL_MS) return true;
    return age >= CLAIM_TTL_MS;
  }
  if (record.state === 'FAILED' || record.state === 'ABANDONED') {
    return age >= DEAD_CLAIM_TTL_MS;
  }
  return age >= CLAIM_TTL_MS;
}

/**
 * Drop settled claims past their retention window (`claimMayBePruned`).
 *
 * Anything still awaiting a human is kept regardless of age — an
 * unreconciled sale does not stop mattering because it got old, and
 * deleting it would erase the only record that it needs attention.
 */
export async function pruneFiscalClaims(options?: {
  /** Skip the once-an-hour throttle that keeps payments from scanning. */
  force?: boolean;
  now?: number;
}): Promise<number> {
  const now = options?.now ?? Date.now();
  if (!options?.force && now - lastPruneAt < PRUNE_INTERVAL_MS) return 0;
  lastPruneAt = now;
  const cutoff = new Date(now - SETTLED_CLAIM_TTL_MS);
  let removed = 0;
  let after: string | undefined;
  // In pages, so a large backlog never loads every draft at once.
  for (;;) {
    const page = (await prisma.syncState
      .findMany({
        where: {
          key: after
            ? { startsWith: KEY_PREFIX, gt: after }
            : { startsWith: KEY_PREFIX },
          updatedAt: { lt: cutoff },
        } as any,
        orderBy: { key: 'asc' },
        take: PRUNE_PAGE,
      })
      .catch(() => [] as any[])) as any[];
    if (page.length === 0) break;
    after = String(page[page.length - 1].key);
    const parsed = page.map((row) => ({
      key: String(row.key),
      record: parseRecord(row?.valueJson),
      updatedAtMs: new Date(row.updatedAt).getTime(),
    }));
    const saleKeys = parsed
      .filter((p) => p.record?.state === 'REGISTERED')
      .map((p) => String(p.record?.context?.saleKey || '').trim())
      .filter(Boolean);
    const saved = new Set<string>();
    if (saleKeys.length) {
      let pays: Array<{ idempotencyKey: string | null }> = [];
      try {
        pays = await (prisma as any).payment.findMany({
          where: {
            idempotencyKey: { in: saleKeys },
            fiscalNivf: { not: null },
          },
          select: { idempotencyKey: true },
        });
      } catch {
        // Not known to be saved: such claims wait for the 90-day rule.
      }
      for (const p of pays) if (p.idempotencyKey) saved.add(p.idempotencyKey);
    }
    const expired = parsed
      .filter((p) =>
        claimMayBePruned({
          record: p.record,
          updatedAtMs: p.updatedAtMs,
          now,
          saleSaved: saved.has(String(p.record?.context?.saleKey || '')),
        }),
      )
      .map((p) => p.key);
    if (expired.length) {
      const res = await prisma.syncState
        .deleteMany({ where: { key: { in: expired } } })
        .catch(() => ({ count: 0 }));
      removed += res.count;
    }
    if (page.length < PRUNE_PAGE) break;
    // Let payments run between pages.
    await new Promise((r) => setImmediate(r));
  }
  return removed;
}

/**
 * Put a sale that needs manual reconciliation in front of admins.
 *
 * An indeterminate fiscal outcome cannot be resolved by the software:
 * someone has to look up the docId in easyPos and decide whether the
 * invoice exists. Failing quietly here would leave that sale unrecorded
 * with nobody aware of it.
 */
export async function notifyFiscalReviewNeeded(input: {
  idempotencyKey?: string;
  area?: string;
  tableLabel?: string;
  actorUserId?: number;
  message: string;
}): Promise<void> {
  const where = [input.area, input.tableLabel && `Table ${input.tableLabel}`]
    .filter(Boolean)
    .join(' ');
  const message =
    `Fiskalizimi needs review${where ? ` on ${where}` : ''}: ${input.message}` +
    (input.idempotencyKey ? ` · docId ${input.idempotencyKey}` : '') +
    ' · Check easyPos for this docId before taking the payment again.';
  await notifyAdminsAndActor({
    message,
    actorUserId: input.actorUserId,
    type: 'SECURITY',
  });
}

/**
 * The most recent invoice filed for this table since `since`.
 *
 * Reads the claim store rather than `PrintJob` on purpose: the claim is
 * written before the provider call and survives a failed audit insert, so
 * it still finds the invoice in exactly the case where the POS has no
 * receipt row for it.
 */
export async function findRegisteredClaimForTable(input: {
  area: string;
  tableLabel: string;
  since: Date;
}): Promise<{ idempotencyKey: string; record: FiscalClaimRecord } | null> {
  let best: { idempotencyKey: string; record: FiscalClaimRecord } | null = null;
  for (const row of await listFiscalClaimsForTableSince(input)) {
    if (row.record.state !== 'REGISTERED') continue;
    if (!best || row.record.updatedAt > best.record.updatedAt) best = row;
  }
  return best;
}

const UNSENT_STATES = new Set<FiscalClaimState>([
  'DEFERRED',
  'PENDING',
  'FAILED',
]);

/** Latest unsent claim for this table — void must drop it rather than file it. */
export async function findUnsentClaimForTable(input: {
  area: string;
  tableLabel: string;
  since: Date;
}): Promise<{ idempotencyKey: string; record: FiscalClaimRecord } | null> {
  let best: { idempotencyKey: string; record: FiscalClaimRecord } | null = null;
  for (const row of await listFiscalClaimsForTableSince(input)) {
    if (!UNSENT_STATES.has(row.record.state)) continue;
    if (!best || row.record.updatedAt > best.record.updatedAt) best = row;
  }
  return best;
}

export async function markFiscalDeferAlert(
  idempotencyKey: string,
  lastAlertKey: string,
): Promise<void> {
  const existing = await readFiscalClaim(idempotencyKey);
  if (!existing || existing.state !== 'DEFERRED') return;
  await writeClaim(idempotencyKey, {
    ...existing,
    lastAlertKey,
    updatedAt: nowIso(),
  });
}

/**
 * SQL for the claims in some states, filtered inside SQLite.
 *
 * The claim rows hold every sale for 90 days. Loading all of them to find
 * the few still waiting — which the deferred loop did every 20 seconds —
 * took ~370ms on a busy till's ledger, much of it blocking the main process
 * on the encrypted ledger. A key range (the primary key index) and a JSON
 * filter bring that to ~17ms. The filter is only ever looser than the
 * caller's own check on the parsed record, never stricter.
 */
export function claimStateQuery(
  states: readonly FiscalClaimState[],
  options?: { orphanedRegistered?: boolean; withStateAndTime?: boolean },
): { sql: string; args: string[] } {
  const state = `(CASE WHEN json_valid("valueJson") THEN json_extract("valueJson", '$.state') END)`;
  const orphaned = options?.orphanedRegistered
    ? ` OR (${state} = 'REGISTERED' AND json_extract("valueJson", '$.orphanDetectedAt') IS NOT NULL)`
    : '';
  const extra = options?.withStateAndTime
    ? `, "updatedAt", ${state} AS "state"`
    : '';
  return {
    sql:
      `SELECT "key", "valueJson"${extra} FROM "SyncState" ` +
      `WHERE "key" >= ? AND "key" < ? ` +
      `AND (${state} IN (${states.map(() => '?').join(', ')})${orphaned})`,
    args: [KEY_PREFIX, KEY_END, ...states],
  };
}

/**
 * The claims the 5-minute sweep (`sweepFiscalClaims`) looks at: PENDING and
 * REGISTERED ones updated since `since`. It used to load and parse every
 * claim of the last three days, whatever its state, every five minutes.
 * The state is matched in SQL; the time in JS (SQLite DateTime is stored
 * in mixed formats). REGISTERED claims in `skipRegistered` (already matched
 * to a saved sale) are dropped before their JSON is parsed.
 */
export async function listFiscalClaimsForSweep(
  since: Date,
  skipRegistered?: ReadonlySet<string>,
): Promise<Array<{ idempotencyKey: string; record: FiscalClaimRecord }>> {
  const sinceMs = since.getTime();
  let rows: any[];
  try {
    const { sql, args } = claimStateQuery(['PENDING', 'REGISTERED'], {
      withStateAndTime: true,
    });
    rows = (await prisma.$queryRawUnsafe(sql, ...args)) as any[];
  } catch {
    // Never miss a stuck invoice over a query: the old scan still works.
    return listFiscalClaimsUpdatedSince(since);
  }
  const out: Array<{ idempotencyKey: string; record: FiscalClaimRecord }> = [];
  for (const row of rows) {
    const key = String(row?.key || '');
    if (!key.startsWith(KEY_PREFIX)) continue;
    const idempotencyKey = key.slice(KEY_PREFIX.length);
    if (row?.state === 'REGISTERED' && skipRegistered?.has(idempotencyKey)) {
      continue;
    }
    let value = row?.valueJson;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        continue;
      }
    }
    const record = parseRecord(value);
    if (!record) continue;
    if (updatedAtMs(row, record) < sinceMs) continue;
    out.push({ idempotencyKey, record });
  }
  return out;
}

async function listClaimsWhere(
  states: readonly FiscalClaimState[],
  keep: (record: FiscalClaimRecord) => boolean,
  options?: { orphanedRegistered?: boolean },
): Promise<Array<{ idempotencyKey: string; record: FiscalClaimRecord }>> {
  let rows: any[];
  try {
    const { sql, args } = claimStateQuery(states, options);
    rows = (await prisma.$queryRawUnsafe(sql, ...args)) as any[];
  } catch (e) {
    // Never lose a deferred invoice over a query: fall back to the full scan.
    console.warn('[fiscal] filtered claim query failed, scanning all:', e);
    rows = await prisma.syncState
      .findMany({ where: { key: { startsWith: KEY_PREFIX } } })
      .catch(() => [] as any[]);
  }
  const out: Array<{ idempotencyKey: string; record: FiscalClaimRecord }> = [];
  for (const row of rows) {
    const key = String(row?.key || '');
    if (!key.startsWith(KEY_PREFIX)) continue;
    let value = row?.valueJson;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch {
        continue;
      }
    }
    const record = parseRecord(value);
    if (record && keep(record)) {
      out.push({ idempotencyKey: key.slice(KEY_PREFIX.length), record });
    }
  }
  return out;
}

/** Every claim awaiting human reconciliation. */
export async function listFiscalClaimsNeedingReview(): Promise<
  Array<{ idempotencyKey: string; record: FiscalClaimRecord }>
> {
  return listClaimsWhere(
    [...REVIEW_STATES, 'DEFERRED'],
    (record) =>
      REVIEW_STATES.has(record.state) ||
      // A sale taken with fiskalizimi off for that waiter is a plain sale
      // now (`waiterFiscal.ts`): holds left by older versions are not
      // review work, and are never sent.
      (record.state === 'DEFERRED' &&
        Boolean(record.holdReason) &&
        record.holdKind !== 'fiscal-off') ||
      (record.state === 'REGISTERED' && Boolean(record.orphanDetectedAt)),
    { orphanedRegistered: true },
  );
}

/**
 * Whether the deferred loop needs to look at all.
 *
 * Every DEFERRED claim is written in this process, and each write clears
 * the "nothing waiting" note, so while no sale has been taken offline the
 * loop skips the query entirely. It still looks every couple of minutes in
 * case something was written another way.
 */
const DEFERRED_RECHECK_MS = 2 * 60_000;
let deferredEmptySince = 0;
let deferredWrites = 0;

function noteDeferredClaimWritten(): void {
  deferredWrites += 1;
  deferredEmptySince = 0;
}

export function fiscalDeferredWorkMayExist(now = Date.now()): boolean {
  return !deferredEmptySince || now - deferredEmptySince >= DEFERRED_RECHECK_MS;
}

/** @internal vitest */
export function resetFiscalDeferredHint(): void {
  deferredEmptySince = 0;
}

/** Sales taken while CIS was unreachable — the host must still transmit them. */
export async function listFiscalClaimsDeferred(): Promise<
  Array<{ idempotencyKey: string; record: FiscalClaimRecord }>
> {
  const writesBefore = deferredWrites;
  // Held claims wait for a person (they are on the review list instead).
  const out = await listClaimsWhere(
    ['DEFERRED'],
    (record) => record.state === 'DEFERRED' && !record.holdReason,
  );
  // A claim deferred while this query ran may not be in `out`; only note
  // "nothing waiting" when no such write happened.
  if (out.length > 0) deferredEmptySince = 0;
  else if (deferredWrites === writesBefore) deferredEmptySince = Date.now();
  return out;
}
