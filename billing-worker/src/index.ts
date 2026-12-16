/**
 * Worker entry for the OneTap billing API (see app.ts).
 * Secrets: STRIPE_SECRET_KEY, LICENSE_SIGNING_SECRET, RESEND_API_KEY,
 * optional STRIPE_WEBHOOK_SECRET, optional OLD_LICENSE_SIGNING_SECRET.
 */
import Stripe from 'stripe';
import { createBillingApp, type StripeLike } from './app';
import { emailSenders } from './email';

export interface Env {
  STRIPE_SECRET_KEY: string;
  STRIPE_PRICE_ID_RESTAURANT: string;
  STRIPE_PRICE_ID_STORE: string;
  STRIPE_WEBHOOK_SECRET?: string;
  LICENSE_SIGNING_SECRET: string;
  OLD_LICENSE_SIGNING_SECRET?: string;
  OLD_KEYS_UNTIL?: string;
  APP_BASE_URL: string;
  CORS_ORIGINS?: string;
  RESEND_API_KEY?: string;
  LICENSE_EMAIL_FROM?: string;
}

function missingConfig(env: Env): string[] {
  const out: string[] = [];
  if (String(env.STRIPE_SECRET_KEY || '').length < 8) out.push('STRIPE_SECRET_KEY');
  if (String(env.STRIPE_PRICE_ID_RESTAURANT || '').length < 4) out.push('STRIPE_PRICE_ID_RESTAURANT');
  if (String(env.STRIPE_PRICE_ID_STORE || '').length < 4) out.push('STRIPE_PRICE_ID_STORE');
  if (String(env.LICENSE_SIGNING_SECRET || '').length < 16) out.push('LICENSE_SIGNING_SECRET');
  if (String(env.APP_BASE_URL || '').length < 8) out.push('APP_BASE_URL');
  return out;
}

let cached: { env: Env; app: (req: Request) => Promise<Response> } | null = null;

function appFor(env: Env) {
  if (cached?.env === env) return cached.app;
  const sdk = new Stripe(env.STRIPE_SECRET_KEY, {
    httpClient: Stripe.createFetchHttpClient(),
  });
  const crypto = Stripe.createSubtleCryptoProvider();
  const stripe: StripeLike = {
    prices: sdk.prices,
    customers: sdk.customers,
    subscriptions: sdk.subscriptions as any,
    checkout: sdk.checkout as any,
    billingPortal: sdk.billingPortal as any,
    async verifyWebhook(body, signature, secret) {
      await sdk.webhooks.constructEventAsync(body, signature, secret, undefined, crypto);
      return true;
    },
  };
  const app = createBillingApp({
    config: {
      stripePriceIdRestaurant: env.STRIPE_PRICE_ID_RESTAURANT.trim(),
      stripePriceIdStore: env.STRIPE_PRICE_ID_STORE.trim(),
      licenseSigningSecret: env.LICENSE_SIGNING_SECRET.trim(),
      oldLicenseSigningSecret: String(env.OLD_LICENSE_SIGNING_SECRET || '').trim(),
      oldKeysUntil: String(env.OLD_KEYS_UNTIL || '').trim(),
      appBaseUrl: env.APP_BASE_URL.trim().replace(/\/+$/g, ''),
      corsOrigins: String(env.CORS_ORIGINS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      stripeWebhookSecret: String(env.STRIPE_WEBHOOK_SECRET || '').trim(),
    },
    stripe,
    ...emailSenders({
      resendApiKey: String(env.RESEND_API_KEY || '').trim(),
      from: String(env.LICENSE_EMAIL_FROM || '').trim(),
    }),
  });
  cached = { env, app };
  return app;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const missing = missingConfig(env);
    if (missing.length) {
      const health = new URL(request.url).pathname === '/health';
      return new Response(
        JSON.stringify({ ok: false, error: `Billing is not configured: ${missing.join(', ')}` }),
        { status: health ? 503 : 503, headers: { 'content-type': 'application/json' } },
      );
    }
    return await appFor(env)(request);
  },
} satisfies ExportedHandler<Env>;
