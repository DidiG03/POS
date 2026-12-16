/**
 * Licence keys, checked with Web Crypto. Same format as
 * `server/src/licenseKey.ts`: `POS1.<base64url JSON>.<base64url HMAC-SHA256>`
 * signed with LICENSE_SIGNING_SECRET. The relay needs no Stripe call: a key
 * that verifies was issued by the billing server.
 *
 * A cancelled subscription keeps a valid signature, so this proves *who* is
 * pushing, not that they still pay. The till stops pushing when its own
 * licence check fails; Phase 2 can ask the billing server too.
 */
import { b64urlToBytes, bytesToB64url } from '../../src/shared/remoteView';

export interface VerifiedLicense {
  cid: string;
  em: string;
}

async function hmacB64url(secret: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(body),
  );
  return bytesToB64url(new Uint8Array(mac));
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyLicenseKey(
  key: string,
  secret: string,
): Promise<VerifiedLicense | null> {
  if (!secret) return null;
  const parts = String(key || '')
    .trim()
    .split('.');
  if (parts.length !== 3 || parts[0] !== 'POS1') return null;
  const [, body, mac] = parts;
  if (body.length > 2048 || mac.length > 128) return null;
  const expected = await hmacB64url(secret, body);
  if (!sameString(mac, expected)) return null;
  try {
    const json = JSON.parse(new TextDecoder().decode(b64urlToBytes(body)));
    const cid = String(json?.cid || '').trim();
    const em = String(json?.em || '')
      .trim()
      .toLowerCase();
    if (!cid || !em) return null;
    if (json?.v !== 1 && json?.v !== 2) return null;
    return { cid, em };
  } catch {
    return null;
  }
}

/** Reads `Authorization: License <key>`. */
export function licenseFromHeader(value: string | null): string | null {
  const m = /^License\s+(\S+)$/i.exec(String(value || '').trim());
  return m ? m[1] : null;
}

/** Test helper and dev tool: issue a key the way the billing server does. */
export async function issueLicenseKeyForTests(
  cid: string,
  em: string,
  secret: string,
): Promise<string> {
  const body = bytesToB64url(
    new TextEncoder().encode(JSON.stringify({ v: 2, cid, em, ed: 'RESTAURANT' })),
  );
  return `POS1.${body}.${await hmacB64url(secret, body)}`;
}
