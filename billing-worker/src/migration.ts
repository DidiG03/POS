/**
 * Moving licence keys to a new signing secret.
 *
 * The old LICENSE_SIGNING_SECRET cannot be read back from Vercel, so keys
 * signed with it cannot be checked by signature. Until OLD_KEYS_UNTIL, such
 * a key is accepted when Stripe confirms what it claims: the customer exists
 * and its email is the one in the key. /license/validate then returns a key
 * signed with the new secret, and the till saves it
 * (`resolveStoredLicenseRecord` in the POS), so every till moves over on its
 * next check without anyone retyping a key.
 *
 * Trade-off while open: someone who knows a customer's Stripe customer id
 * and email could make a key for that customer's subscription. Customer ids
 * are not public (they only appear inside that customer's own key). Close
 * the window after the fleet has moved; restore-by-email still works.
 */
import type Stripe from 'stripe';
import {
  normalizeLicenseEmail,
  parseLicenseEdition,
  type LicensePayload,
} from '../../server/src/licenseKey';

export function migrationOpen(untilIso: string, nowMs: number): boolean {
  const t = Date.parse(String(untilIso || ''));
  return Number.isFinite(t) && nowMs < t;
}

/** The claims inside a `POS1.<body>.<mac>` key, without checking the mac. */
export function unsignedClaims(raw: string): LicensePayload | null {
  const parts = String(raw || '').trim().split('.');
  if (parts.length !== 3 || parts[0] !== 'POS1') return null;
  if (parts[1].length > 2048 || !parts[2]) return null;
  try {
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const json = JSON.parse(atob(b64 + pad));
    const cid = String(json?.cid || '').trim();
    const em = normalizeLicenseEmail(String(json?.em || ''));
    if (!/^cus_[A-Za-z0-9]{6,64}$/.test(cid) || !em.includes('@')) return null;
    if (json?.v === 2) {
      const ed = parseLicenseEdition(json.ed);
      return ed ? { v: 2, cid, em, ed } : null;
    }
    if (json?.v === 1) return { v: 1, cid, em };
    return null;
  } catch {
    return null;
  }
}

export async function acceptOldKey(
  raw: string,
  retrieveCustomer: (
    cid: string,
  ) => Promise<Stripe.Customer | Stripe.DeletedCustomer>,
): Promise<{ payload: LicensePayload; customer: Stripe.Customer } | null> {
  const claims = unsignedClaims(raw);
  if (!claims) return null;
  let customer: Stripe.Customer | Stripe.DeletedCustomer;
  try {
    customer = await retrieveCustomer(claims.cid);
  } catch {
    return null;
  }
  if (!customer || (customer as Stripe.DeletedCustomer).deleted) return null;
  const c = customer as Stripe.Customer;
  if (normalizeLicenseEmail(c.email || '') !== claims.em) return null;
  return { payload: claims, customer: c };
}
