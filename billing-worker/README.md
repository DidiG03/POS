# OneTap billing API on Cloudflare Workers

Replaces `server/` (Express on Vercel, `pos-billing-theta.vercel.app`, which
Vercel disabled). Same routes, bodies and responses; Stripe stays the only
data store. Licence-key code and billing rules are imported from `server/src`.

## Why there is a "migration window"

The old `LICENSE_SIGNING_SECRET` cannot be read back from Vercel, so this
server signs with a **new** secret. Until `OLD_KEYS_UNTIL`, an old key is
accepted when Stripe confirms its customer exists and has the same email.
`/license/validate` then returns a key signed with the new secret, which the
till saves on its own, so tills move over without anyone retyping a key.
See `src/migration.ts` for the trade-off. If the old secret ever turns up,
set it as `OLD_LICENSE_SIGNING_SECRET` and old keys are checked by signature.

## Deploy

1. Fill `STRIPE_PRICE_ID_RESTAURANT` and `STRIPE_PRICE_ID_STORE` in
   `wrangler.toml` (Stripe dashboard → Product catalogue → each plan's price id,
   `price_…`, **live** mode).
2. Secrets:
   ```bash
   cd billing-worker
   npx wrangler secret put STRIPE_SECRET_KEY        # live sk_… (or a restricted key)
   npx wrangler secret put RESEND_API_KEY
   openssl rand -base64 32                          # new signing secret: SAVE IT
   npx wrangler secret put LICENSE_SIGNING_SECRET   # paste the value above
   ```
   The worker answers 503 naming anything missing until all are set.
3. `npm run deploy`, then `curl https://onetap-billing.sefridkapllani.workers.dev/health`.
4. Deploy the relay again (`cd ../cloud-relay && npm run deploy`): it checks
   licences through a service binding to this Worker.
5. Release the till: `src/main/entry.ts` already points `POS_BILLING_URL`
   here. Tills update from GitHub Releases even while locked, then recover.
6. Stripe: if a webhook endpoint points at Vercel, change it to
   `…/stripe/webhook` (optional: the server does nothing with webhooks).
7. After `OLD_KEYS_UNTIL`, remove that var (or leave it in the past) and
   delete the Vercel project and `server/`.

## Local

`npm run dev` with `.dev.vars` holding test-mode values for the secrets and
price ids. Tests: `pnpm vitest run billing-worker` from the repo root.
