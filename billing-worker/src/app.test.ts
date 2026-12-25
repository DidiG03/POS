import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  issueLicenseKey,
  parseLicenseKey,
} from '../../server/src/licenseKey';
import { resetRateLimitsForTests } from '../../server/src/billingGuards';
import { createBillingApp, type BillingConfig, type StripeLike } from './app';
import { unsignedClaims } from './migration';

const NEW = 'new-secret-0123456789abcdef';
const OLD = 'old-secret-lost-on-vercel-xyz';
const NOW = Date.parse('2026-12-20T00:00:00Z');

type Sub = { status: string; edition?: string; price?: string };

function fakeStripe(state: {
  customers: Record<string, { email: string; deleted?: boolean }>;
  subs: Record<string, Sub[]>;
}) {
  const calls: string[] = [];
  const stripe: StripeLike = {
    prices: {
      retrieve: async (id: string) =>
        ({ id, unit_amount: id === 'price_r' ? 2900 : 1900, currency: 'eur', recurring: { interval: 'month' } }) as any,
    },
    customers: {
      retrieve: async (id: string) => {
        calls.push(`customers.retrieve:${id}`);
        const c = state.customers[id];
        if (!c) throw new Error('No such customer');
        return (c.deleted ? { id, deleted: true } : { id, email: c.email }) as any;
      },
      list: async ({ email }) => ({
        data: Object.entries(state.customers)
          .filter(([, c]) => c.email === email && !c.deleted)
          .map(([id, c]) => ({ id, email: c.email }) as any),
      }),
    },
    subscriptions: {
      list: async ({ customer }) => ({
        data: (state.subs[customer] || []).map((s, i) => ({
          id: `sub_${i}`,
          status: s.status,
          metadata: s.edition ? { edition: s.edition } : {},
          items: { data: s.price ? [{ price: s.price }] : [] },
          current_period_end: 1_800_000_000,
        })) as any,
      }),
    },
    checkout: {
      sessions: {
        create: async (p: any) => {
          calls.push(`checkout.create:${p.line_items[0].price}`);
          return { url: 'https://checkout.stripe.test/s' };
        },
        retrieve: async (id: string) =>
          ({
            id,
            status: id === 'cs_paid' ? 'complete' : 'open',
            payment_status: id === 'cs_paid' ? 'paid' : 'unpaid',
            customer: 'cus_aaaaaaaa',
          }) as any,
      },
    },
    billingPortal: {
      sessions: { create: async () => ({ url: 'https://billing.stripe.test/p' }) },
    },
    verifyWebhook: async (_b, sig) => sig === 'good',
  };
  return { stripe, calls };
}

const baseConfig: BillingConfig = {
  stripePriceIdRestaurant: 'price_r',
  stripePriceIdStore: 'price_s',
  licenseSigningSecret: NEW,
  oldLicenseSigningSecret: '',
  oldKeysUntil: '2027-03-31T00:00:00Z',
  appBaseUrl: 'https://billing.test',
  corsOrigins: [],
  stripeWebhookSecret: '',
};

function setup(over: Partial<BillingConfig> = {}) {
  const state = {
    customers: {
      cus_aaaaaaaa: { email: 'owner@bar.al' },
      cus_bbbbbbbb: { email: 'late@cafe.al' },
      cus_gonegone: { email: 'gone@x.al', deleted: true },
    } as Record<string, { email: string; deleted?: boolean }>,
    subs: {
      cus_aaaaaaaa: [{ status: 'active', edition: 'RESTAURANT' }],
      cus_bbbbbbbb: [{ status: 'past_due', price: 'price_s' }],
    } as Record<string, Sub[]>,
  };
  const { stripe, calls } = fakeStripe(state);
  const sent: Array<{ kind: string; to: string; value: string }> = [];
  const app = createBillingApp({
    config: { ...baseConfig, ...over },
    stripe,
    now: () => NOW,
    log: () => undefined,
    sendLicenseKeyEmail: async ({ to, licenseKey }) => {
      sent.push({ kind: 'key', to, value: licenseKey });
    },
    sendBillingPortalEmail: async ({ to, url }) => {
      sent.push({ kind: 'portal', to, value: url });
    },
  });
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const res = await app(
      new Request(`https://billing.test${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4', ...headers },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
  const get = (path: string) => app(new Request(`https://billing.test${path}`));
  return { app, post, get, sent, calls, state };
}

beforeEach(() => resetRateLimitsForTests());

describe('licence validate', () => {
  it('accepts a key signed with the current secret', async () => {
    const t = setup();
    const key = issueLicenseKey('cus_aaaaaaaa', 'owner@bar.al', NEW, 'RESTAURANT');
    const r = await t.post('/license/validate', { key });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ valid: true, status: 'ACTIVE', email: 'owner@bar.al', edition: 'RESTAURANT', licenseKey: key });
  });

  it('moves an old key to the new secret when Stripe vouches for it', async () => {
    const t = setup();
    const old = issueLicenseKey('cus_aaaaaaaa', 'owner@bar.al', OLD, 'RESTAURANT');
    const r = await t.post('/license/validate', { key: old });
    expect(r.body.valid).toBe(true);
    expect(r.body.licenseKey).not.toBe(old);
    expect(parseLicenseKey(r.body.licenseKey, NEW)).toMatchObject({ cid: 'cus_aaaaaaaa', em: 'owner@bar.al', ed: 'RESTAURANT' });
    // One Stripe lookup for the customer, not two.
    expect(t.calls.filter((c) => c.startsWith('customers.retrieve'))).toHaveLength(1);
  });

  it('refuses an old key whose email does not match Stripe', async () => {
    const t = setup();
    const old = issueLicenseKey('cus_aaaaaaaa', 'someone@else.al', OLD, 'RESTAURANT');
    expect((await t.post('/license/validate', { key: old })).status).toBe(400);
  });

  it('refuses old keys for unknown or deleted customers', async () => {
    const t = setup();
    expect((await t.post('/license/validate', { key: issueLicenseKey('cus_unknown1', 'a@b.al', OLD, 'STORE') })).status).toBe(400);
    expect((await t.post('/license/validate', { key: issueLicenseKey('cus_gonegone', 'gone@x.al', OLD, 'STORE') })).status).toBe(400);
  });

  it('refuses old keys once the migration window has closed', async () => {
    const t = setup({ oldKeysUntil: '2026-12-01T00:00:00Z' });
    const old = issueLicenseKey('cus_aaaaaaaa', 'owner@bar.al', OLD, 'RESTAURANT');
    expect((await t.post('/license/validate', { key: old })).status).toBe(400);
  });

  it('checks old keys by signature when the old secret is known, window or not', async () => {
    const t = setup({ oldKeysUntil: '', oldLicenseSigningSecret: OLD });
    const old = issueLicenseKey('cus_aaaaaaaa', 'owner@bar.al', OLD, 'RESTAURANT');
    const r = await t.post('/license/validate', { key: old });
    expect(r.body.valid).toBe(true);
    expect(parseLicenseKey(r.body.licenseKey, NEW)).not.toBeNull();
  });

  it('reports a lapsed subscription without a key', async () => {
    const t = setup();
    const key = issueLicenseKey('cus_bbbbbbbb', 'late@cafe.al', NEW, 'STORE');
    const r = await t.post('/license/validate', { key });
    expect(r.body).toMatchObject({ valid: false, status: 'PAST_DUE', edition: 'STORE' });
    expect(r.body.licenseKey).toBeUndefined();
  });

  it('flags a key whose edition disagrees with the Stripe plan', async () => {
    const t = setup();
    const key = issueLicenseKey('cus_bbbbbbbb', 'late@cafe.al', NEW, 'RESTAURANT');
    t.state.subs.cus_bbbbbbbb = [{ status: 'active', price: 'price_s' }];
    const r = await t.post('/license/validate', { key });
    expect(r.body).toMatchObject({ valid: false, edition: 'RESTAURANT' });
  });

  it('refuses garbage', async () => {
    const t = setup();
    expect((await t.post('/license/validate', { key: 'nope' })).status).toBe(400);
    expect((await t.post('/license/validate', '{bad json')).status).toBe(400);
  });
});

describe('other routes', () => {
  it('opens the portal for an old key during migration', async () => {
    const t = setup();
    const old = issueLicenseKey('cus_aaaaaaaa', 'owner@bar.al', OLD, 'RESTAURANT');
    const r = await t.post('/license/portal', { key: old });
    expect(r.body).toEqual({ url: 'https://billing.stripe.test/p' });
  });

  it('emails a new-secret key on restore', async () => {
    const t = setup();
    expect((await t.post('/license/restore', { email: 'Owner@Bar.al' })).body).toEqual({ sent: true });
    expect(parseLicenseKey(t.sent[0].value, NEW)).toMatchObject({ cid: 'cus_aaaaaaaa' });
    expect((await t.post('/license/restore', { email: 'nobody@x.al' })).body).toMatchObject({ sent: false });
  });

  it('checkout: new customer gets a session for the chosen plan', async () => {
    const t = setup();
    const r = await t.post('/checkout/create', { email: 'new@shop.al', edition: 'STORE' });
    expect(r.body).toEqual({ url: 'https://checkout.stripe.test/s', alreadyLicensed: false });
    expect(t.calls).toContain('checkout.create:price_s');
  });

  it('checkout: an active customer gets their key by email instead', async () => {
    const t = setup();
    const r = await t.post('/checkout/create', { email: 'owner@bar.al', edition: 'RESTAURANT' });
    expect(r.body).toEqual({ alreadyLicensed: true, emailed: true });
    expect(t.sent[0].kind).toBe('key');
  });

  it('checkout: a past-due customer gets the payment link, not a second subscription', async () => {
    const t = setup();
    const r = await t.post('/checkout/create', { email: 'late@cafe.al', edition: 'STORE' });
    expect(r.body).toMatchObject({ needsPaymentUpdate: true, emailed: true });
    expect(t.sent[0]).toMatchObject({ kind: 'portal', to: 'late@cafe.al' });
    expect(t.calls.some((c) => c.startsWith('checkout.create'))).toBe(false);
  });

  it('activates a paid checkout session', async () => {
    const t = setup();
    const r = await t.post('/license/activate-session', { sessionId: 'cs_paid' });
    expect(r.body.valid).toBe(true);
    expect(parseLicenseKey(r.body.licenseKey, NEW)).toMatchObject({ cid: 'cus_aaaaaaaa' });
    expect((await t.post('/license/activate-session', { sessionId: 'cs_open' })).status).toBe(402);
    expect((await t.post('/license/activate-session', { sessionId: 'x' })).status).toBe(400);
  });

  it('lists plans with formatted prices', async () => {
    const t = setup();
    const res = await t.get('/plans');
    expect(await res.json()).toMatchObject({
      restaurant: { amount: 2900, formatted: '€29' },
      store: { amount: 1900, formatted: '€19' },
    });
  });

  it('webhook: ignored without a secret, checked with one', async () => {
    expect((await setup().post('/stripe/webhook', '{}')).body).toEqual({ ok: true, ignored: true });
    const t = setup({ stripeWebhookSecret: 'whsec_x' });
    expect((await t.post('/stripe/webhook', '{}', { 'stripe-signature': 'bad' })).status).toBe(400);
    expect((await t.post('/stripe/webhook', '{}', { 'stripe-signature': 'good' })).status).toBe(200);
  });

  it('return page deep-links back to the app, escaped', async () => {
    const t = setup();
    const html = await (await t.get('/return?session_id=cs_1"><x')).text();
    expect(html).toContain('codeorbit-pos://activate?session_id=cs_1%22%3E%3Cx');
    expect(html).not.toContain('"><x');
  });

  it('rate-limits validation per address', async () => {
    const t = setup();
    for (let i = 0; i < 60; i++) await t.post('/license/validate', { key: 'x' });
    expect((await t.post('/license/validate', { key: 'x' })).status).toBe(429);
  });

  it('emails one address only so often, whoever asks and from wherever', async () => {
    const t = setup();
    const ask = (i: number, path = '/license/restore') =>
      t.post(path, { email: 'owner@bar.al' }, { 'cf-connecting-ip': `10.0.0.${i}` });
    for (let i = 0; i < 5; i++) expect((await ask(i)).status).toBe(200);
    expect((await ask(6)).status).toBe(429);
    expect((await ask(7, '/checkout/create')).status).toBe(429);
    expect(t.sent).toHaveLength(5);
    // Another customer is not held up by it.
    const other = await t.post('/checkout/create', { email: 'late@cafe.al', edition: 'STORE' });
    expect(other.body).toMatchObject({ emailed: true });
  });

  it('counts one IPv6 line as one caller', async () => {
    const t = setup();
    const ask = (last: string) =>
      t.post('/license/restore', { email: 'nobody@x.al' }, { 'cf-connecting-ip': `2001:db8:1:2::${last}` });
    for (let i = 0; i < 8; i++) expect((await ask(i.toString(16))).status).toBe(200);
    expect((await ask('ffff')).status).toBe(429);
  });

  it('keeps Stripe error details out of the answer', async () => {
    const t = setup();
    const app = createBillingApp({
      config: baseConfig,
      stripe: {
        ...fakeStripe(t.state).stripe,
        prices: {
          retrieve: async () => {
            throw new Error('Invalid API Key provided: sk_live_****1234');
          },
        },
      },
      log: () => undefined,
      sendLicenseKeyEmail: async () => undefined,
      sendBillingPortalEmail: async () => undefined,
    });
    const res = await app(new Request('https://billing.test/plans'));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('sk_live');
  });

  it('rejects oversized bodies and unknown routes', async () => {
    const t = setup();
    expect((await t.post('/license/validate', JSON.stringify({ key: 'x'.repeat(40_000) }))).status).toBe(413);
    expect((await t.post('/nope', {})).status).toBe(404);
  });
});

describe('unsignedClaims', () => {
  it('reads only well-formed claims', () => {
    expect(unsignedClaims(issueLicenseKey('cus_aaaaaaaa', 'a@b.al', OLD, 'STORE'))).toMatchObject({ cid: 'cus_aaaaaaaa', ed: 'STORE' });
    expect(unsignedClaims('POS1.e30.x')).toBeNull();
    expect(unsignedClaims('nope')).toBeNull();
  });
});

vi.setConfig({ testTimeout: 10_000 });
