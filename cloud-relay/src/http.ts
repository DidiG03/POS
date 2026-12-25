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
 * The request's body as text, or null once it passes `maxBytes`. The rest is
 * not read: without a `content-length` the size is only known by reading,
 * and a Worker has 128 MB of memory for all its requests.
 */
export async function readTextUpTo(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  if (Number(request.headers.get('content-length') || 0) > maxBytes)
    return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return await new Blob(chunks).text();
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

/**
 * The Worker hands an unchecked licence to the venue's Durable Object in this
 * header (no LICENSE_SIGNING_SECRET mode). Not exported from index.ts: a
 * Worker's main module may only export handlers and classes.
 */
export const TILL_LICENSE_HEADER = 'x-onetap-till-license';
