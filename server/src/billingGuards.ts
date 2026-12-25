/**
 * Pure billing rules used by the Stripe license API.
 * Kept free of Stripe/Express so they can be unit-tested.
 */

export type LicenseSubStatus = 'ACTIVE' | 'PAST_DUE' | 'PAUSED';

export function mapSubStatus(raw: string): LicenseSubStatus {
  const s = String(raw || '').toLowerCase();
  if (s === 'active' || s === 'trialing') return 'ACTIVE';
  if (s === 'past_due' || s === 'unpaid' || s === 'incomplete')
    return 'PAST_DUE';
  return 'PAUSED';
}

/** Only an active (or trialing) sub may mint or refresh a POS license key. */
export function canIssueLicense(status: LicenseSubStatus): boolean {
  return status === 'ACTIVE';
}

/**
 * past_due / unpaid / incomplete already have a subscription. Opening Checkout
 * would create a second one and double-charge. Send them to the portal.
 */
export function shouldUpdatePaymentInsteadOfCheckout(
  status: LicenseSubStatus,
): boolean {
  return status === 'PAST_DUE';
}

function headerFirst(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return String(raw || '')
    .split(',')[0]
    .trim();
}

/**
 * Client IP for rate limits. Prefer platform-set headers (Vercel overwrites
 * x-real-ip). Never take the first X-Forwarded-For hop — that value is
 * caller-controlled.
 */
export function clientIpFromHeaders(
  headers: Record<string, string | string[] | undefined>,
  remoteAddress?: string | null,
): string {
  const real =
    headerFirst(headers['x-real-ip']) ||
    headerFirst(headers['x-vercel-forwarded-for']);
  if (real) return real;
  const xff = String(headers['x-forwarded-for'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (xff.length > 0) return xff[xff.length - 1]!;
  const sock = String(remoteAddress || '').trim();
  return sock || 'unknown';
}

/**
 * The address to count a caller under. An IPv6 line has a whole /64 of
 * addresses to pick from, so it is counted as one.
 */
export function rateLimitAddress(ip: string): string {
  const v = String(ip || '')
    .trim()
    .toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return mapped[1]!;
  if (!v.includes(':')) return v || 'unknown';
  const [head, tail] = v.split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const zeros = Array<string>(Math.max(0, 8 - start.length - end.length)).fill(
    '0',
  );
  const groups = tail === undefined ? start : [...start, ...zeros, ...end];
  return `${groups
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}

type HitBucket = { count: number; resetAt: number };

const hits = new Map<string, HitBucket>();
/** Counters kept at once; over this, finished ones go, then the oldest. */
export const MAX_RATE_LIMIT_BUCKETS = 5_000;

function pruneBuckets(now: number): void {
  if (hits.size < MAX_RATE_LIMIT_BUCKETS) return;
  for (const [key, bucket] of hits) {
    if (bucket.resetAt <= now) hits.delete(key);
  }
  for (const key of hits.keys()) {
    if (hits.size < MAX_RATE_LIMIT_BUCKETS) break;
    hits.delete(key);
  }
}

export function allowRateLimit(
  key: string,
  max: number,
  windowMs: number,
  now = Date.now(),
): boolean {
  const cur = hits.get(key);
  if (!cur || cur.resetAt <= now) {
    pruneBuckets(now);
    hits.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (cur.count >= max) return false;
  cur.count += 1;
  return true;
}

/** Test-only. */
export function rateLimitBucketsForTests(): number {
  return hits.size;
}

/** Test-only. */
export function resetRateLimitsForTests(): void {
  hits.clear();
}
