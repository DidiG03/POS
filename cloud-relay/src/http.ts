/** Admin apps call from capacitor://localhost and file:// — no cookies, so `*` is safe. */
export const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-max-age': '86400',
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

/**
 * The Worker hands an unchecked licence to the venue's Durable Object in this
 * header (no LICENSE_SIGNING_SECRET mode). Not exported from index.ts: a
 * Worker's main module may only export handlers and classes.
 */
export const TILL_LICENSE_HEADER = 'x-onetap-till-license';
