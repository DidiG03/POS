/**
 * Host license: Stripe Checkout + a key stored in userData.
 * Tablets never see this — they talk to the LAN API on a licensed till.
 */
import { app, net } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { LicenseEdition } from '@shared/ipc';
import {
  editionAllowsStaffRole,
  isStoreCounterArea,
  peekLicenseEditionFromKey,
  resolveActiveLicenseEdition,
} from '@shared/editionCapabilities';
import { writeFileDurably } from './durableFile';
import { resolveStoredLicenseRecord } from './licenseEditionPersist';
import { parseStoredLicenseStatus } from './licenseStatus';
import { licenseBypassAllowed } from './devSwitches';

export type LicenseStatus = 'ACTIVE' | 'PAST_DUE' | 'PAUSED';

export interface StoredLicense {
  key: string;
  email: string;
  status: LicenseStatus;
  currentPeriodEnd: string | null;
  lastValidatedAt: number;
  edition?: LicenseEdition;
  /**
   * The billing server's verdict at `lastValidatedAt`. Missing on files
   * written before it was recorded; those were only ever saved as valid.
   */
  valid?: boolean;
}

export interface LicensePlanQuote {
  amount: number;
  currency: string;
  interval: string;
  formatted: string;
}

export interface LicensePlans {
  restaurant: LicensePlanQuote | null;
  store: LicensePlanQuote | null;
}

export interface LicensePublicStatus {
  /** This process is the till host and must be licensed. */
  required: boolean;
  licensed: boolean;
  email?: string;
  key?: string;
  status?: LicenseStatus;
  currentPeriodEnd?: string | null;
  message?: string | null;
  billingConfigured: boolean;
  edition?: LicenseEdition;
  /** Unpackaged only. Never set in production builds. */
  devEditionSwitch?: boolean;
}

const OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * How long a successful check answers for the subscription before the
 * billing server is asked again. Until then the saved result is returned at
 * once: the till used to call the billing server on every status read — at
 * startup before the tablets' server could start, and every 30s while
 * signed in — each waiting up to 30s on a poor connection.
 */
export const LICENSE_REVALIDATE_MS = 15 * 60 * 1000;
const PROTOCOL = 'codeorbit-pos';

function isUnpackagedDev(): boolean {
  try {
    return !app.isPackaged;
  } catch {
    return true;
  }
}

function billingBase(): string {
  return String(process.env.POS_BILLING_URL || '')
    .trim()
    .replace(/\/+$/g, '');
}

export function isLicenseRequired(): boolean {
  // Development only: the packaged release always checks (`devSwitches.ts`).
  if (
    licenseBypassAllowed(process.env.POS_LICENSE_BYPASS, !isUnpackagedDev())
  ) {
    return false;
  }
  // Unpackaged `npm run dev` skips the license gate so LAN tablets stay
  // usable. Set POS_LICENSE_REQUIRE=1 to preview the subscribe/restore
  // screen without packaging (e.g. designing Store vs Restaurant checkout).
  if (String(process.env.POS_LICENSE_REQUIRE || '').trim() === '1') {
    return true;
  }
  // Packaged builds bake POS_BILLING_URL in entry.ts and must be licensed.
  try {
    if (!app.isPackaged) return false;
  } catch {
    // `app` is unavailable in some unit-test imports.
  }
  return Boolean(billingBase());
}

export function licenseFilePath(): string {
  return path.join(app.getPath('userData'), 'license.json');
}

/**
 * Edition checks run several times per request (every Send and payment
 * asks whether the Store plan blocks the floor), and each used to read and
 * parse the license file from disk (QA v0.2.103, performance). Kept for a
 * moment; a write from this process clears it, and a change made to the
 * file by hand is seen within `LICENSE_CACHE_MS`.
 */
const LICENSE_CACHE_MS = 2_000;
let licenseCache: { at: number; value: StoredLicense | null } | null = null;

function parseLicenseFile(suffix: '' | '.tmp'): StoredLicense | null {
  try {
    const raw = fs.readFileSync(`${licenseFilePath()}${suffix}`, 'utf8');
    const j = JSON.parse(raw) as StoredLicense;
    return j?.key ? j : null;
  } catch {
    return null;
  }
}

export function readStoredLicense(): StoredLicense | null {
  const now = Date.now();
  if (licenseCache && now - licenseCache.at < LICENSE_CACHE_MS) {
    return licenseCache.value;
  }
  // `.tmp`: the complete new copy, when a power cut stopped the swap.
  const value = parseLicenseFile('') ?? parseLicenseFile('.tmp');
  licenseCache = { at: now, value };
  return value;
}

/**
 * Written after every subscription check. Half a file after a power cut
 * read as "no licence": a paying venue got the subscribe screen.
 */
export function writeStoredLicense(next: StoredLicense): void {
  licenseCache = null;
  writeFileDurably(licenseFilePath(), JSON.stringify(next, null, 2));
}

/** @internal tests */
export function clearStoredLicenseCacheForTests(): void {
  licenseCache = null;
}

async function billingFetch(url: string, init: RequestInit): Promise<Response> {
  // Electron's Node `fetch` (undici) often hangs on TLS to Vercel; Chromium's
  // net.fetch uses the same stack as the rest of the app.
  if (app.isReady()) {
    return await net.fetch(url, init);
  }
  return await fetch(url, init);
}

async function billingRequest<T>(
  pathName: string,
  init: { method: 'GET' } | { method: 'POST'; body: unknown },
): Promise<T> {
  const base = billingBase();
  if (!base)
    throw new Error('Billing server is not configured (POS_BILLING_URL)');
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), 30_000);
  try {
    const res = await billingFetch(`${base}${pathName}`, {
      method: init.method,
      headers: {
        Accept: 'application/json',
        ...(init.method === 'POST'
          ? { 'Content-Type': 'application/json' }
          : {}),
      },
      body: init.method === 'POST' ? JSON.stringify(init.body) : undefined,
      signal: ac.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(
        String(
          (data as any)?.error || res.statusText || 'Billing request failed',
        ),
      );
    }
    return data as T;
  } catch (e: any) {
    const cause = e?.cause?.message || e?.cause?.code || '';
    const msg = String(e?.message || 'Billing request failed');
    throw new Error(cause ? `${msg} (${cause})` : msg);
  } finally {
    clearTimeout(t);
  }
}

async function billingJson<T>(pathName: string, body: unknown): Promise<T> {
  return billingRequest<T>(pathName, { method: 'POST', body });
}

function unpackagedSwitch(): { devEditionSwitch?: true } {
  return isUnpackagedDev() ? { devEditionSwitch: true } : {};
}

function parseEdition(raw: unknown): LicenseEdition | undefined {
  const v = String(raw || '')
    .trim()
    .toUpperCase();
  return v === 'STORE' || v === 'RESTAURANT' ? v : undefined;
}

function persistFromRemote(
  r: {
    licenseKey?: string;
    email?: string;
    status?: string;
    currentPeriodEnd?: string | null;
    edition?: string;
  },
  presentedKey?: string,
): StoredLicense {
  const prev = readStoredLicense();
  const resolved = resolveStoredLicenseRecord({
    remoteEdition: r.edition,
    storedEdition: prev?.edition,
    incomingKey: r.licenseKey,
    previousKey: prev?.key,
    presentedKey,
  });
  const stored: StoredLicense = {
    key: resolved.key,
    email: String(r.email || ''),
    status: parseStoredLicenseStatus(r.status),
    currentPeriodEnd: r.currentPeriodEnd ? String(r.currentPeriodEnd) : null,
    lastValidatedAt: Date.now(),
    edition: resolved.edition,
    valid: true,
  };
  if (!stored.key)
    throw new Error('Billing server did not return a license key');
  if (stored.status !== 'ACTIVE') {
    throw new Error('Subscription is not active');
  }
  writeStoredLicense(stored);
  return stored;
}

/**
 * Subscription status.
 *
 * Answered from the saved check while it is recent and was an active,
 * valid subscription; a check older than `LICENSE_REVALIDATE_MS` is
 * refreshed in the background. `live` always asks the billing server.
 */
export async function getLicenseStatus(options?: {
  live?: boolean;
}): Promise<LicensePublicStatus> {
  const required = isLicenseRequired();
  const configured = Boolean(billingBase());
  if (!required) {
    return {
      required: false,
      licensed: true,
      billingConfigured: configured,
      edition: getActiveLicenseEdition(),
      ...unpackagedSwitch(),
    };
  }
  if (!configured) {
    return {
      required: true,
      licensed: false,
      billingConfigured: false,
      message:
        'POS_BILLING_URL is not set. Deploy the billing server and set that URL on this till.',
      ...unpackagedSwitch(),
    };
  }
  const stored = readStoredLicense();
  if (!stored?.key) {
    return {
      required: true,
      licensed: false,
      billingConfigured: true,
      message: 'Subscribe to unlock this POS.',
      edition: getActiveLicenseEdition(),
      ...unpackagedSwitch(),
    };
  }
  const age = Date.now() - Number(stored.lastValidatedAt || 0);
  const trusted =
    stored.status === 'ACTIVE' &&
    stored.valid !== false &&
    Number.isFinite(age) &&
    age >= 0 &&
    age < OFFLINE_GRACE_MS;
  if (!options?.live && trusted && age < LICENSE_REVALIDATE_MS) {
    return statusFromStored(stored, null);
  }
  if (!options?.live && trusted) {
    // Stale but still within the offline grace: answer now, refresh behind.
    void validateStoredLicense().catch(() => undefined);
    return statusFromStored(stored, null);
  }
  return validateStoredLicense();
}

function statusFromStored(
  stored: StoredLicense,
  message: string | null,
): LicensePublicStatus {
  return {
    required: true,
    licensed: true,
    email: stored.email,
    key: stored.key,
    status: stored.status,
    currentPeriodEnd: stored.currentPeriodEnd,
    billingConfigured: true,
    edition: getActiveLicenseEdition(),
    ...unpackagedSwitch(),
    message,
  };
}

let validationInflight: Promise<LicensePublicStatus> | null = null;

/** Ask the billing server. Concurrent callers share one request. */
function validateStoredLicense(): Promise<LicensePublicStatus> {
  if (!validationInflight) {
    validationInflight = validateStoredLicenseNow().finally(() => {
      validationInflight = null;
    });
  }
  return validationInflight;
}

async function validateStoredLicenseNow(): Promise<LicensePublicStatus> {
  const stored = readStoredLicense();
  if (!stored?.key) {
    return {
      required: true,
      licensed: false,
      billingConfigured: true,
      message: 'Subscribe to unlock this POS.',
      edition: getActiveLicenseEdition(),
      ...unpackagedSwitch(),
    };
  }
  try {
    const remote = await billingJson<{
      valid?: boolean;
      status?: string;
      email?: string;
      currentPeriodEnd?: string | null;
      licenseKey?: string;
      edition?: string;
    }>('/license/validate', { key: stored.key });
    const status = parseStoredLicenseStatus(remote.status || 'PAUSED');
    const resolved = resolveStoredLicenseRecord({
      remoteEdition: remote.edition,
      storedEdition: stored.edition,
      incomingKey: remote.licenseKey || stored.key,
      previousKey: stored.key,
      presentedKey: stored.key,
    });
    const next: StoredLicense = {
      key: resolved.key,
      email: String(remote.email || stored.email),
      status,
      currentPeriodEnd: remote.currentPeriodEnd
        ? String(remote.currentPeriodEnd)
        : stored.currentPeriodEnd,
      lastValidatedAt: Date.now(),
      edition: resolved.edition || stored.edition,
      valid: Boolean(remote.valid),
    };
    writeStoredLicense(next);
    const licensed = Boolean(remote.valid) && status === 'ACTIVE';
    return {
      required: true,
      licensed,
      email: next.email,
      key: next.key,
      status: next.status,
      currentPeriodEnd: next.currentPeriodEnd,
      billingConfigured: true,
      edition: getActiveLicenseEdition(),
      ...unpackagedSwitch(),
      message: licensed
        ? null
        : 'Subscription is not active. Update payment or restore your license.',
    };
  } catch (e: any) {
    const age = Date.now() - Number(stored.lastValidatedAt || 0);
    const offlineOk =
      stored.status === 'ACTIVE' &&
      stored.valid !== false &&
      Number.isFinite(age) &&
      age >= 0 &&
      age < OFFLINE_GRACE_MS;
    return {
      required: true,
      licensed: offlineOk,
      email: stored.email,
      key: stored.key,
      status: stored.status,
      currentPeriodEnd: stored.currentPeriodEnd,
      billingConfigured: true,
      edition: getActiveLicenseEdition(),
      ...unpackagedSwitch(),
      message: offlineOk
        ? 'Could not reach billing server; using the last successful check.'
        : String(e?.message || 'Could not validate license'),
    };
  }
}

export async function getBillingPlans(): Promise<LicensePlans> {
  try {
    const r = await billingRequest<{
      restaurant?: LicensePlanQuote;
      store?: LicensePlanQuote;
    }>('/plans', { method: 'GET' });
    return {
      restaurant: r.restaurant || null,
      store: r.store || null,
    };
  } catch {
    return { restaurant: null, store: null };
  }
}

export async function createCheckout(input: {
  email: string;
  name?: string;
  phone?: string;
  businessName?: string;
  edition?: string;
}): Promise<{
  url?: string;
  alreadyLicensed?: boolean;
  emailed?: boolean;
  needsPaymentUpdate?: boolean;
  error?: string;
}> {
  const edition = parseEdition(input.edition);
  if (!edition) {
    return { error: 'Choose Restaurant or Store to continue' };
  }
  try {
    const r = await billingJson<{
      url?: string;
      alreadyLicensed?: boolean;
      emailed?: boolean;
      needsPaymentUpdate?: boolean;
      error?: string;
    }>('/checkout/create', {
      email: String(input.email || '').trim(),
      name: String(input.name || '')
        .trim()
        .slice(0, 200),
      phone: String(input.phone || '')
        .trim()
        .slice(0, 40),
      businessName: String(input.businessName || '')
        .trim()
        .slice(0, 200),
      edition,
    });
    if (r.alreadyLicensed) {
      return {
        alreadyLicensed: true,
        emailed: Boolean(r.emailed),
      };
    }
    return r;
  } catch (e: any) {
    return { error: String(e?.message || 'Could not start checkout') };
  }
}

export async function activateSession(sessionId: string): Promise<{
  ok: boolean;
  error?: string;
  portalUrl?: string;
}> {
  try {
    const r = await billingJson<{
      valid?: boolean;
      licenseKey?: string;
      email?: string;
      status?: string;
      currentPeriodEnd?: string | null;
      edition?: string;
      portalUrl?: string;
      error?: string;
    }>('/license/activate-session', { sessionId });
    if (!r.valid || parseStoredLicenseStatus(r.status) !== 'ACTIVE') {
      return {
        ok: false,
        error: String(
          r.error || 'Subscription is not active. Update your payment method.',
        ),
        portalUrl: r.portalUrl,
      };
    }
    persistFromRemote(r);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || 'Could not activate') };
  }
}

export async function activateKey(key: string): Promise<{
  ok: boolean;
  error?: string;
}> {
  try {
    const r = await billingJson<{
      valid?: boolean;
      licenseKey?: string;
      email?: string;
      status?: string;
      currentPeriodEnd?: string | null;
      edition?: string;
      error?: string;
    }>('/license/validate', { key });
    if (!r.valid) {
      return { ok: false, error: 'This key is not active' };
    }
    persistFromRemote({ ...r, licenseKey: r.licenseKey || key }, key);
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || 'Could not activate key') };
  }
}

export async function restoreByEmail(email: string): Promise<{
  ok: boolean;
  emailed?: boolean;
  error?: string;
  message?: string;
}> {
  try {
    const r = await billingJson<{
      sent?: boolean;
      found?: boolean;
      licenseKey?: string;
      email?: string;
      status?: string;
      currentPeriodEnd?: string | null;
      message?: string;
      error?: string;
    }>('/license/restore', { email });
    if (r.sent) {
      return { ok: true, emailed: true };
    }
    if (r.licenseKey) {
      return {
        ok: false,
        error:
          'Could not email the license key. Paste a key you already have, or try again after billing mail is enabled.',
      };
    }
    return {
      ok: false,
      error: String(
        r.error || r.message || 'No active license for that email.',
      ),
    };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || 'Could not restore') };
  }
}

export async function createPortalSession(): Promise<{
  url?: string;
  error?: string;
}> {
  const stored = readStoredLicense();
  if (!stored?.key) return { error: 'No license on this computer yet' };
  try {
    return await billingJson<{ url?: string }>('/license/portal', {
      key: stored.key,
    });
  } catch (e: any) {
    return { error: String(e?.message || 'Could not open billing portal') };
  }
}

export function getActiveLicenseEdition(): LicenseEdition | undefined {
  const stored = readStoredLicense();
  return resolveActiveLicenseEdition({
    unpackaged: isUnpackagedDev(),
    envEdition: process.env.POS_EDITION,
    storedEdition: stored?.edition || peekLicenseEditionFromKey(stored?.key),
    licenseKey: stored?.key,
  });
}

export function setUnpackagedDevEdition(raw: unknown): {
  ok: boolean;
  edition?: LicenseEdition;
} {
  if (!isUnpackagedDev()) return { ok: false };
  const edition = parseEdition(raw);
  if (!edition) return { ok: false };
  process.env.POS_EDITION = edition;
  return { ok: true, edition };
}

export function storePlanBlocksReservations(): boolean {
  return getActiveLicenseEdition() === 'STORE';
}

export function assertReservationsEnabled(): void {
  if (!storePlanBlocksReservations()) return;
  const err = new Error('Reservations are not available on the Store plan.');
  (err as any).statusCode = 403;
  throw err;
}

export function storePlanBlocksKds(): boolean {
  return getActiveLicenseEdition() === 'STORE';
}

export function assertKdsEnabled(): void {
  if (!storePlanBlocksKds()) return;
  const err = new Error('Kitchen display is not available on the Store plan.');
  (err as any).statusCode = 403;
  throw err;
}

export function storePlanBlocksTables(): boolean {
  return getActiveLicenseEdition() === 'STORE';
}

export function assertDiningFloorEnabled(): void {
  if (!storePlanBlocksTables()) return;
  const err = new Error('Dining floor is not available on the Store plan.');
  (err as any).statusCode = 403;
  throw err;
}

/** Store pay still opens a synthetic till (`Store` / `Till N`). Other areas are restaurant floor. */
export function assertStoreCounterAllowed(area?: string | null): void {
  if (!storePlanBlocksTables()) return;
  if (isStoreCounterArea(area)) return;
  assertDiningFloorEnabled();
}

export function assertStaffRoleAllowed(role: string): void {
  if (editionAllowsStaffRole(getActiveLicenseEdition(), role)) return;
  const err = new Error('That role is not available on the Store plan.');
  (err as any).statusCode = 403;
  throw err;
}

export function withLicenseEdition<T extends Record<string, unknown>>(
  settings: T,
): T & { licenseEdition: LicenseEdition | null } {
  return {
    ...settings,
    licenseEdition: getActiveLicenseEdition() ?? null,
    ...(isUnpackagedDev() ? { devEditionSwitch: true } : {}),
  };
}

export function registerLicenseProtocol(): void {
  try {
    if (process.defaultApp) {
      app.setAsDefaultProtocolClient(PROTOCOL, process.execPath, [
        path.resolve(process.argv[1] || '.'),
      ]);
    } else {
      app.setAsDefaultProtocolClient(PROTOCOL);
    }
  } catch {
    // ignore
  }
}

export function sessionIdFromProtocolUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== `${PROTOCOL}:`) return null;
    const id = String(u.searchParams.get('session_id') || '').trim();
    return id.startsWith('cs_') ? id : null;
  } catch {
    return null;
  }
}
