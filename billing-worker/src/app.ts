/**
 * OneTap billing API on Cloudflare Workers: Stripe Checkout + licence keys.
 * Port of `server/src/index.ts` (Express on Vercel) with the same routes,
 * request bodies and responses, so tills need only the new base URL.
 *
 * No database: Stripe is the source of truth, keys are HMAC-signed.
 * Key format and billing rules are imported from `server/src` unchanged.
 *
 * Everything outside (Stripe, email, clock) comes in through `BillingDeps`
 * so the routes can be tested without the network.
 */
import type Stripe from 'stripe';
import {
  issueLicenseKey,
  normalizeLicenseEmail,
  parseLicenseEdition,
  parseLicenseKey,
  type LicenseEdition,
  type LicensePayload,
} from '../../server/src/licenseKey';
import {
  allowRateLimit,
  canIssueLicense,
  mapSubStatus,
  rateLimitAddress,
  shouldUpdatePaymentInsteadOfCheckout,
  type LicenseSubStatus,
} from '../../server/src/billingGuards';
import { resolveValidatedLicenseEdition } from '../../server/src/licenseEdition';
import { acceptOldKey, migrationOpen } from './migration';

export interface BillingConfig {
  stripePriceIdRestaurant: string;
  stripePriceIdStore: string;
  licenseSigningSecret: string;
  /** Old secret, if it is ever found: old keys are then checked properly. */
  oldLicenseSigningSecret: string;
  /** ISO date. Until then, keys not signed with the current secret are
   *  accepted when Stripe confirms their customer and email (see migration.ts). */
  oldKeysUntil: string;
  appBaseUrl: string;
  corsOrigins: string[];
  stripeWebhookSecret: string;
}

/** The slice of the Stripe SDK the routes use. */
export interface StripeLike {
  prices: { retrieve(id: string): Promise<Stripe.Price> };
  customers: {
    retrieve(id: string): Promise<Stripe.Customer | Stripe.DeletedCustomer>;
    list(p: { email: string; limit: number }): Promise<{ data: Stripe.Customer[] }>;
  };
  subscriptions: {
    list(p: {
      customer: string;
      status: 'all';
      limit: number;
    }): Promise<{ data: Stripe.Subscription[] }>;
  };
  checkout: {
    sessions: {
      create(p: Stripe.Checkout.SessionCreateParams): Promise<{ url: string | null }>;
      retrieve(
        id: string,
        p: { expand: string[] },
      ): Promise<Stripe.Checkout.Session>;
    };
  };
  billingPortal: {
    sessions: {
      create(p: { customer: string; return_url: string }): Promise<{ url: string }>;
    };
  };
  verifyWebhook(body: string, signature: string, secret: string): Promise<boolean>;
}

export interface BillingDeps {
  config: BillingConfig;
  stripe: StripeLike;
  sendLicenseKeyEmail(input: { to: string; licenseKey: string }): Promise<void>;
  sendBillingPortalEmail(input: { to: string; url: string }): Promise<void>;
  now?: () => number;
  log?: (msg: string, err?: unknown) => void;
}

type PlanQuote = {
  amount: number;
  currency: string;
  interval: string;
  formatted: string;
};

const ACTIVE_SUB_STATUSES = new Set(['active', 'trialing']);
const ZERO_DECIMAL = new Set([
  'bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga',
  'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf',
]);
const MAX_BODY_BYTES = 32 * 1024;
/** Emails one address may be sent in an hour, whoever asks for them. */
const MAX_EMAILS_PER_HOUR = 5;

function formatStripeAmount(unitAmount: number | null | undefined, currency: string): string {
  const cur = String(currency || 'eur').toLowerCase();
  const amount = Number(unitAmount || 0);
  const major = ZERO_DECIMAL.has(cur) ? amount : amount / 100;
  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency: cur.toUpperCase(),
    minimumFractionDigits: Number.isInteger(major) ? 0 : 2,
  }).format(major);
}

function quoteFromPrice(price: Stripe.Price): PlanQuote {
  return {
    amount: Number(price.unit_amount || 0),
    currency: String(price.currency || 'eur'),
    interval: String(price.recurring?.interval || 'month'),
    formatted: formatStripeAmount(price.unit_amount, price.currency),
  };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function createBillingApp(deps: BillingDeps) {
  const { config, stripe } = deps;
  const now = deps.now ?? (() => Date.now());
  const log = deps.log ?? ((m: string, e?: unknown) => console.error(m, e));
  let plansCache: { at: number; restaurant: PlanQuote; store: PlanQuote } | null = null;

  // --------------------------------------------------------------- helpers

  const priceIdForEdition = (edition: LicenseEdition) =>
    edition === 'STORE' ? config.stripePriceIdStore : config.stripePriceIdRestaurant;

  function editionFromPriceId(priceId: string): LicenseEdition | '' {
    if (priceId && priceId === config.stripePriceIdStore) return 'STORE';
    if (priceId && priceId === config.stripePriceIdRestaurant) return 'RESTAURANT';
    return '';
  }

  function explicitEditionFromSubscription(sub: Stripe.Subscription): LicenseEdition | '' {
    const fromMeta = parseLicenseEdition(sub.metadata?.edition);
    if (fromMeta) return fromMeta;
    for (const item of sub.items?.data || []) {
      const id = typeof item.price === 'string' ? item.price : String(item.price?.id || '');
      const edition = editionFromPriceId(id);
      if (edition) return edition;
    }
    return '';
  }

  async function loadPlans() {
    const t = now();
    if (plansCache && t - plansCache.at < 5 * 60 * 1000) {
      return { restaurant: plansCache.restaurant, store: plansCache.store };
    }
    const [r, s] = await Promise.all([
      stripe.prices.retrieve(config.stripePriceIdRestaurant),
      stripe.prices.retrieve(config.stripePriceIdStore),
    ]);
    plansCache = { at: t, restaurant: quoteFromPrice(r), store: quoteFromPrice(s) };
    return { restaurant: plansCache.restaurant, store: plansCache.store };
  }

  async function portalUrlForCustomer(customerId: string): Promise<string | undefined> {
    try {
      const portal = await stripe.billingPortal.sessions.create({
        customer: customerId,
        return_url: `${config.appBaseUrl}/return`,
      });
      return portal.url || undefined;
    } catch (e) {
      log('billing portal', e);
      return undefined;
    }
  }

  async function subscriptionForCustomer(customerId: string, keyEdition: LicenseEdition | '' = '') {
    const list = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 10 });
    const preferred =
      list.data.find((s) => ACTIVE_SUB_STATUSES.has(String(s.status))) ||
      list.data.find((s) => String(s.status) === 'past_due') ||
      list.data[0] ||
      null;
    if (!preferred) return null;
    const periodEnd = Number((preferred as any).current_period_end || 0);
    const resolved = resolveValidatedLicenseEdition({
      keyEdition,
      stripeEdition: explicitEditionFromSubscription(preferred),
    });
    return {
      status: String(preferred.status || ''),
      periodEnd: periodEnd > 0 ? periodEnd : null,
      id: preferred.id,
      edition: resolved.edition,
      mismatch: resolved.mismatch,
    };
  }

  async function findCustomerByEmail(email: string): Promise<Stripe.Customer | null> {
    const list = await stripe.customers.list({ email, limit: 10 });
    return list.data[0] || null;
  }

  async function licenseInfoForCustomer(
    customer: Stripe.Customer,
    emailFallback: string,
    keyEdition: LicenseEdition | '' = '',
  ) {
    const email = normalizeLicenseEmail(customer.email || emailFallback || '');
    if (!email) return null;
    const sub = await subscriptionForCustomer(customer.id, keyEdition);
    if (!sub) return null;
    const status = mapSubStatus(sub.status);
    return {
      customerId: customer.id,
      email,
      status,
      periodEnd: sub.periodEnd ? new Date(sub.periodEnd * 1000).toISOString() : null,
      subscriptionId: sub.id,
      edition: sub.edition,
      mismatch: sub.mismatch,
      licenseKey: issueLicenseKey(customer.id, email, config.licenseSigningSecret, sub.edition),
    };
  }

  /**
   * False once this address has had its emails for the hour. Asking for one
   * takes no proof that the address is yours, so anyone could have filled a
   * customer's inbox.
   */
  const mayEmail = (to: string) =>
    allowRateLimit(`email:${to}`, MAX_EMAILS_PER_HOUR, 60 * 60_000, now());

  async function emailKeyIfActive(
    email: string,
  ): Promise<{ sent: true } | { sent: false; reason: 'none' | 'email' | 'limit' }> {
    const customer = await findCustomerByEmail(email);
    if (!customer) return { sent: false, reason: 'none' };
    const info = await licenseInfoForCustomer(customer, email);
    if (!info || info.status !== 'ACTIVE') return { sent: false, reason: 'none' };
    if (!mayEmail(info.email)) return { sent: false, reason: 'limit' };
    try {
      await deps.sendLicenseKeyEmail({ to: info.email, licenseKey: info.licenseKey });
      return { sent: true };
    } catch (e) {
      log('license email', e);
      return { sent: false, reason: 'email' };
    }
  }

  /**
   * A key from a till: signed with the current secret, or (while migration
   * is open) an older key that Stripe vouches for. `migrated` keys get a
   * freshly signed one back from /license/validate, which the till saves.
   */
  async function readTillKey(
    raw: string,
  ): Promise<{ payload: LicensePayload; customer: Stripe.Customer | null } | null> {
    const current = parseLicenseKey(raw, config.licenseSigningSecret);
    if (current) return { payload: current, customer: null };
    if (config.oldLicenseSigningSecret) {
      const old = parseLicenseKey(raw, config.oldLicenseSigningSecret);
      if (old) return { payload: old, customer: null };
    }
    if (!migrationOpen(config.oldKeysUntil, now())) return null;
    return await acceptOldKey(raw, (cid) => stripe.customers.retrieve(cid));
  }

  // ---------------------------------------------------------------- routes

  type Handler = (req: Request, body: any, ip: string) => Promise<Response>;

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    });

  const limited = (ip: string, bucket: string, max: number, windowMs: number) =>
    !allowRateLimit(`${bucket}:${rateLimitAddress(ip)}`, max, windowMs, now());

  const emailedEnough = () =>
    json(
      {
        error:
          'We already emailed this address several times. Check the inbox and the spam folder, or try again in an hour.',
      },
      429,
    );

  const plans: Handler = async () => {
    try {
      return json(await loadPlans());
    } catch (e) {
      log('plans', e);
      return json({ error: 'Could not load plans' }, 500);
    }
  };

  const checkoutCreate: Handler = async (_req, body, ip) => {
    if (limited(ip, 'checkout', 10, 60_000)) return json({ error: 'Too many checkout attempts' }, 429);
    try {
      const email = normalizeLicenseEmail(String(body?.email || ''));
      if (!email || !email.includes('@')) return json({ error: 'Valid email is required' }, 400);
      const existing = await findCustomerByEmail(email);
      if (existing) {
        const info = await licenseInfoForCustomer(existing, email);
        if (info && canIssueLicense(info.status)) {
          const mailed = await emailKeyIfActive(email);
          if (mailed.sent) return json({ alreadyLicensed: true, emailed: true });
          if (mailed.reason === 'limit') return emailedEnough();
          return json({ error: 'Could not email the license key. Try Already a customer.' }, 500);
        }
        if (info && shouldUpdatePaymentInsteadOfCheckout(info.status)) {
          if (!mayEmail(info.email)) return emailedEnough();
          const url = await portalUrlForCustomer(existing.id);
          if (!url) return json({ error: 'Could not open billing. Try Already a customer.' }, 500);
          try {
            await deps.sendBillingPortalEmail({ to: info.email, url });
          } catch (e) {
            log('billing portal email', e);
            return json({ error: 'Could not email the payment link. Try again.' }, 500);
          }
          return json({
            needsPaymentUpdate: true,
            alreadyLicensed: false,
            emailed: true,
            error: 'Your last payment did not go through. We emailed you a link to update your card.',
          });
        }
      }
      const clip = (v: unknown, n: number) => String(v || '').trim().slice(0, n);
      const edition = parseLicenseEdition(body?.edition);
      if (!edition) return json({ error: 'Choose Restaurant or Store to continue' }, 400);
      const name = clip(body?.name, 200);
      const phone = clip(body?.phone, 40);
      const businessName = clip(body?.businessName, 200);
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: existing?.id,
        customer_email: existing?.id ? undefined : email,
        line_items: [{ price: priceIdForEdition(edition), quantity: 1 }],
        allow_promotion_codes: true,
        success_url: `${config.appBaseUrl}/return?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${config.appBaseUrl}/return?ok=0`,
        client_reference_id: email.slice(0, 200),
        metadata: {
          email,
          edition,
          ...(name ? { name } : {}),
          ...(phone ? { phone } : {}),
          ...(businessName ? { businessName } : {}),
        },
        subscription_data: { metadata: { email, edition } },
      });
      return json({ url: session.url, alreadyLicensed: false });
    } catch (e) {
      log('checkout/create', e);
      return json({ error: 'Could not start checkout' }, 500);
    }
  };

  const activateSession: Handler = async (_req, body, ip) => {
    if (limited(ip, 'activate', 20, 60_000)) return json({ error: 'Too many activation attempts' }, 429);
    try {
      const sessionId = String(body?.sessionId || '').trim();
      if (!sessionId.startsWith('cs_')) return json({ error: 'Invalid checkout session' }, 400);
      const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ['customer'] });
      const paid =
        session.status === 'complete' ||
        session.payment_status === 'paid' ||
        session.payment_status === 'no_payment_required';
      if (!paid) return json({ error: 'Payment not completed' }, 402);
      const customer =
        typeof session.customer === 'object' && session.customer
          ? (session.customer as Stripe.Customer | Stripe.DeletedCustomer)
          : session.customer
            ? await stripe.customers.retrieve(String(session.customer))
            : null;
      if (!customer || (customer as Stripe.DeletedCustomer).deleted) {
        return json({ error: 'No customer on session' }, 400);
      }
      const c = customer as Stripe.Customer;
      const email = normalizeLicenseEmail(
        c.email || session.customer_details?.email || session.customer_email || '',
      );
      const info = await licenseInfoForCustomer(c, email);
      if (!info || !canIssueLicense(info.status)) {
        return json({
          valid: false,
          status: (info?.status || 'PAUSED') as LicenseSubStatus,
          email: info?.email || email,
          portalUrl: await portalUrlForCustomer(c.id),
          error: 'Subscription is not active. Update your payment method.',
        });
      }
      return json({
        valid: true,
        licenseKey: info.licenseKey,
        email: info.email,
        status: info.status,
        currentPeriodEnd: info.periodEnd,
        edition: info.edition,
      });
    } catch (e) {
      log('license/activate-session', e);
      return json({ error: 'Could not activate license' }, 500);
    }
  };

  const validate: Handler = async (_req, body, ip) => {
    if (limited(ip, 'validate', 60, 60_000)) return json({ error: 'Too many validation attempts' }, 429);
    try {
      const key = await readTillKey(String(body?.key || ''));
      if (!key) return json({ error: 'Invalid license key' }, 400);
      const parsed = key.payload;
      const customer = key.customer ?? (await stripe.customers.retrieve(parsed.cid));
      if (!customer || (customer as Stripe.DeletedCustomer).deleted) {
        return json({ error: 'License not found' }, 404);
      }
      const info = await licenseInfoForCustomer(customer as Stripe.Customer, parsed.em, parsed.ed || '');
      if (!info) return json({ valid: false, status: 'PAUSED', email: parsed.em });
      if (info.mismatch) {
        return json({ valid: false, status: info.status, email: info.email, edition: info.edition });
      }
      const valid = canIssueLicense(info.status);
      return json({
        valid,
        status: info.status,
        email: info.email,
        currentPeriodEnd: info.periodEnd,
        edition: info.edition,
        // A till saves this key, which is how old keys move to the new secret.
        ...(valid ? { licenseKey: info.licenseKey } : {}),
      });
    } catch (e) {
      log('license/validate', e);
      return json({ error: 'Could not validate license' }, 500);
    }
  };

  const restore: Handler = async (_req, body, ip) => {
    if (limited(ip, 'restore', 8, 60 * 60_000)) return json({ error: 'Too many restore attempts' }, 429);
    try {
      const email = normalizeLicenseEmail(String(body?.email || ''));
      if (!email || !email.includes('@')) return json({ error: 'Valid email is required' }, 400);
      const emailed = await emailKeyIfActive(email);
      if (emailed.sent) return json({ sent: true });
      if (emailed.reason === 'limit') return emailedEnough();
      if (emailed.reason === 'email') {
        return json({ error: 'Could not send the license email. Try again.' }, 500);
      }
      return json({ sent: false, error: 'No active license for that email.' });
    } catch (e) {
      log('license/restore', e);
      return json({ error: 'Could not restore license' }, 500);
    }
  };

  const portal: Handler = async (_req, body, ip) => {
    if (limited(ip, 'portal', 10, 60_000)) return json({ error: 'Too many billing portal attempts' }, 429);
    try {
      const key = await readTillKey(String(body?.key || ''));
      if (!key) return json({ error: 'Invalid license key' }, 400);
      const url = await portalUrlForCustomer(key.payload.cid);
      if (!url) return json({ error: 'Could not open billing portal' }, 500);
      return json({ url });
    } catch (e) {
      log('license/portal', e);
      return json({ error: 'Could not open billing portal' }, 500);
    }
  };

  function returnPage(url: URL): Response {
    const sessionId = String(url.searchParams.get('session_id') || '').trim();
    const ok = String(url.searchParams.get('ok') || '').trim() !== '0';
    const deep = sessionId
      ? `codeorbit-pos://activate?session_id=${encodeURIComponent(sessionId)}`
      : '';
    const title = ok && sessionId ? 'Payment received' : 'Returned from Stripe';
    const body =
      ok && sessionId
        ? 'Return to OneTap POS. If the app does not open, it will pick up this payment automatically — or paste your email under “I already paid”.'
        : 'No payment was completed. You can close this tab and try again in the app.';
    const html = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      body { font-family: system-ui, sans-serif; background:#0b1220; color:#e5e7eb; margin:0; padding:24px; }
      .card { max-width:640px; margin:0 auto; background:#111827; border:1px solid #374151; border-radius:12px; padding:20px; }
      a { color:#93c5fd; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${title}</h1>
      <p>${body}</p>
      ${deep ? `<p><a href="${escapeHtml(deep)}">Open OneTap POS</a></p>
<script>location.href=${JSON.stringify(deep)};</script>` : ''}
    </div>
  </body>
</html>`;
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
  }

  const POST: Record<string, Handler> = {
    '/checkout/create': checkoutCreate,
    '/license/activate-session': activateSession,
    '/license/validate': validate,
    '/license/restore': restore,
    '/license/portal': portal,
  };

  function corsHeaders(req: Request): Record<string, string> {
    const origin = req.headers.get('origin') || '';
    if (!origin || !config.corsOrigins.includes(origin)) return {};
    return {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      vary: 'origin',
    };
  }

  async function route(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/g, '') || '/';
    const ip = req.headers.get('cf-connecting-ip') || 'unknown';

    if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
    if (req.method === 'GET' && path === '/health') return json({ ok: true });
    if (req.method === 'GET' && path === '/plans') return await plans(req, null, ip);
    if (req.method === 'GET' && path === '/return') return returnPage(url);

    if (req.method === 'POST' && path === '/stripe/webhook') {
      const raw = await req.text();
      if (!config.stripeWebhookSecret) return json({ ok: true, ignored: true });
      const sig = req.headers.get('stripe-signature') || '';
      const ok = await stripe.verifyWebhook(raw, sig, config.stripeWebhookSecret).catch(() => false);
      if (!ok) return json({ error: 'invalid signature' }, 400);
      // No local DB to update: tills redeem sessions and keys against Stripe.
      return json({ ok: true });
    }

    const handler = req.method === 'POST' ? POST[path] : undefined;
    if (!handler) return json({ error: 'Not found' }, 404);
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return json({ error: 'Request too large' }, 413);
    let body: any = {};
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        return json({ error: 'Body must be JSON' }, 400);
      }
    }
    return await handler(req, body, ip);
  }

  return async function fetch(req: Request): Promise<Response> {
    const res = await route(req);
    const cors = corsHeaders(req);
    if (!Object.keys(cors).length) return res;
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  };
}
