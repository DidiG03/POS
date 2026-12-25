import os from 'node:os';

/** Long enough for a burst of requests, short enough to follow a new Wi-Fi. */
const KEEP_MS = 2_000;

let last: { at: number; addresses: string[] } | null = null;

/**
 * Every address of this computer, loopback and IPv6 included. The LAN API
 * asks several times per request ("is this the till itself?") and Windows
 * takes milliseconds to answer, so one answer serves for two seconds.
 */
export function localAddresses(now: number = performance.now()): string[] {
  if (last && now - last.at < KEEP_MS) return last.addresses;
  try {
    const addresses = Object.values(os.networkInterfaces())
      .flatMap((list) => list ?? [])
      .map((ni) => ni.address)
      .filter(Boolean);
    last = { at: now, addresses };
    return addresses;
  } catch {
    return [];
  }
}
