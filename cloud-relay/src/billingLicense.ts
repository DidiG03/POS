/**
 * Licence check through the billing server, for when the relay does not hold
 * LICENSE_SIGNING_SECRET. `POST /license/validate` checks the key's signature
 * and that the Stripe subscription is ACTIVE, so a key it calls valid is
 * genuine and its customer id (read from the key body) can be trusted.
 *
 * Each venue's Durable Object remembers a good answer for a few hours, so the
 * billing server (and Stripe) are asked about once per venue per 6 hours.
 */

export type BillingVerdict = 'valid' | 'invalid' | 'unavailable';

/** A good answer is reused this long. */
export const LICENCE_OK_TTL_MS = 6 * 60 * 60 * 1000;
/** A refused key is not asked about again for this long (per DO instance). */
export const LICENCE_BAD_TTL_MS = 5 * 60 * 1000;
/** Billing server down: an earlier good answer still counts for this long. */
export const LICENCE_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

export async function askBilling(
  billingUrl: string,
  key: string,
  fetchFn: typeof fetch = fetch,
): Promise<BillingVerdict> {
  const base = String(billingUrl || '').replace(/\/+$/g, '');
  if (!base) return 'unavailable';
  let res: Response;
  try {
    res = await fetchFn(`${base}/license/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    });
  } catch {
    return 'unavailable';
  }
  // 400: bad signature, 404: no such customer.
  if (res.status === 400 || res.status === 404) return 'invalid';
  if (!res.ok) return 'unavailable';
  try {
    const body = (await res.json()) as { valid?: unknown };
    return body?.valid === true ? 'valid' : 'invalid';
  } catch {
    return 'unavailable';
  }
}

export interface StoredVerdict {
  /** When billing last said this key is valid. */
  okAt: number;
}

/**
 * Whether to accept a push, from what is remembered and (when that is not
 * enough) a fresh answer. `ask` is only called when needed.
 */
export async function licenceDecision(input: {
  stored: StoredVerdict | null;
  badUntil: number;
  now: number;
  ask: () => Promise<BillingVerdict>;
}): Promise<{ ok: boolean; store?: StoredVerdict | null; badUntil?: number }> {
  const { stored, now } = input;
  if (stored && now - stored.okAt < LICENCE_OK_TTL_MS) return { ok: true };
  if (now < input.badUntil) return { ok: false };
  const verdict = await input.ask();
  if (verdict === 'valid') return { ok: true, store: { okAt: now } };
  if (verdict === 'invalid') {
    return { ok: false, store: null, badUntil: now + LICENCE_BAD_TTL_MS };
  }
  // Billing unreachable: keep serving a venue that was valid recently.
  return { ok: Boolean(stored && now - stored.okAt < LICENCE_GRACE_MS) };
}
