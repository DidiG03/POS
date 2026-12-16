/**
 * OneTap remote-view relay (Cloudflare Worker).
 *
 *   POST /v1/till/push                 till → relay, `Authorization: License <key>`
 *   GET  /v1/venues/:venueId/snapshot  device, `Authorization: Bearer <deviceId>.<token>`
 *   GET  /v1/venues/:venueId/live      device WebSocket; first message authenticates
 *
 * The Worker checks the licence and routes to the venue's Durable Object.
 * Everything it stores is ciphertext that only paired devices can open.
 */
import {
  REMOTE_MAX_PUSH_BYTES,
  isRemoteId,
  licenseCustomerId,
  venueIdForCustomer,
} from '../../src/shared/remoteView';
import { CORS_HEADERS, TILL_LICENSE_HEADER, json } from './http';
import { licenseFromHeader, verifyLicenseKey } from './license';

export { VenueRelay } from './venue';

export interface Env {
  VENUES: DurableObjectNamespace;
  /**
   * Optional. When set, licence keys are checked here with it. When not,
   * the venue's Durable Object asks the billing server (BILLING_URL).
   */
  LICENSE_SIGNING_SECRET?: string;
  BILLING_URL: string;
  /** Service binding to the billing Worker (`billing-worker/`). */
  BILLING?: Fetcher;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (url.pathname === '/health') return json({ ok: true });

    if (url.pathname === '/v1/till/push') {
      if (request.method !== 'POST') return json({ error: 'Use POST' }, 405);
      const length = Number(request.headers.get('content-length') || 0);
      if (length > REMOTE_MAX_PUSH_BYTES) {
        return json({ error: 'Push too large' }, 413);
      }
      const key = licenseFromHeader(request.headers.get('authorization'));
      if (!key) return json({ error: 'Licence not accepted' }, 401);
      const headers: Record<string, string> = {
        'content-type': 'application/json',
      };
      let cid: string | null;
      if (env.LICENSE_SIGNING_SECRET) {
        cid = (await verifyLicenseKey(key, env.LICENSE_SIGNING_SECRET))?.cid ?? null;
      } else {
        // Not verified yet: the venue's DO asks the billing server before
        // it stores anything. A forged key only reaches an empty DO.
        cid = licenseCustomerId(key);
        headers[TILL_LICENSE_HEADER] = key;
      }
      if (!cid) return json({ error: 'Licence not accepted' }, 401);
      const venueId = await venueIdForCustomer(cid);
      const body = await request.text();
      if (body.length > REMOTE_MAX_PUSH_BYTES) {
        return json({ error: 'Push too large' }, 413);
      }
      const stub = env.VENUES.get(env.VENUES.idFromName(venueId));
      const res = await stub.fetch('https://venue/push', {
        method: 'POST',
        headers,
        body,
      });
      // Tell the till its public id so it can hand it to devices it pairs.
      if (res.ok) {
        const out = (await res.json()) as Record<string, unknown>;
        return json({ ...out, venueId });
      }
      return withCors(res);
    }

    const m = /^\/v1\/venues\/([^/]+)\/(snapshot|live)$/.exec(url.pathname);
    if (m) {
      const venueId = decodeURIComponent(m[1]);
      if (!isRemoteId(venueId)) return json({ error: 'Unknown venue' }, 404);
      const stub = env.VENUES.get(env.VENUES.idFromName(venueId));
      const res = await stub.fetch(`https://venue/${m[2]}`, request);
      return m[2] === 'live' ? res : withCors(res);
    }

    return json({ error: 'Not found' }, 404);
  },
} satisfies ExportedHandler<Env>;

function withCors(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(CORS_HEADERS)) out.headers.set(k, v);
  return out;
}
