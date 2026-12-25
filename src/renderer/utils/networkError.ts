/** The till could not be reached, or did not answer in time. */
const TRANSIENT_NETWORK = [
  /\bFailed to fetch\b/i,
  /\bNetworkError\b/i,
  /\bNetwork request failed\b/i,
  /\bLoad failed\b/i,
  // The KDS / Admin desktop apps reach the till through the main process
  // (`companionLanProxy.ts`), which reports these (Sentry JAVASCRIPT-T).
  /^till_unreachable$/i,
  /^till_timeout$/i,
];

export function isTransientNetworkError(error: unknown): boolean {
  const anyE = error as { message?: unknown; name?: unknown } | null;
  const parts = [
    typeof error === 'string' ? error : '',
    String(anyE?.name || ''),
    String(anyE?.message || ''),
  ];
  return parts.some(
    (text) =>
      Boolean(text.trim()) && TRANSIENT_NETWORK.some((re) => re.test(text)),
  );
}

/** We stopped waiting; the till may still be doing what was asked. */
export function isTimeoutError(error: unknown): boolean {
  const e = error as { message?: unknown; name?: unknown } | null | undefined;
  const name = String(e?.name || '');
  return (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    /^till_timeout$/i.test(String(e?.message || ''))
  );
}
