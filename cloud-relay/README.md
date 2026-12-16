# OneTap remote-view relay

A Cloudflare Worker with one Durable Object per venue. Tills push an encrypted
snapshot here; paired Admin apps read it from anywhere. The relay only stores
ciphertext and whether each till is online. Design notes: `src/shared/remoteView.ts`.

## Deploy (once)

```bash
cd cloud-relay
npm install
npx wrangler login
npx wrangler secret put LICENSE_SIGNING_SECRET   # same value as the billing server
npm run deploy
```

Then put the printed `https://onetap-remote-relay.<account>.workers.dev` URL in
`REMOTE_RELAY_URL` in `src/main/entry.ts` (packaged tills), or set
`POS_REMOTE_URL` for a dev till, and release the till.

## Local

`npm run dev` (port 8787) with `LICENSE_SIGNING_SECRET=...` in `.dev.vars`.
A dev till without a licence can use `POS_REMOTE_LICENSE_KEY` (unpackaged only).

## Cost

Runs inside the Workers Paid plan: about one request per venue per 1–2 minutes
while the till is on, plus reads while an owner has the app open. Idle viewer
sockets hibernate. Pushes are capped at one per 10 s per venue.
