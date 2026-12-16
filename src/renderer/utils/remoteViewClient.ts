/**
 * Admin app side of remote view (`@shared/remoteView`): keeps the pairing
 * this device got from the till, reads the snapshot from the relay and
 * decrypts it here. The relay only ever sees ciphertext.
 */
import {
  REMOTE_PATHS,
  openJson,
  parsePairing,
  sealAad,
  type RemotePairing,
  type RemoteRelayMessage,
  type RemoteSealed,
  type RemoteSnapshot,
  type RemoteSnapshotEnvelope,
  type RemoteStatusEnvelope,
} from '@shared/remoteView';

const STORAGE_KEY = 'onetap_remote_pairings_v1';

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Pairings on this device, one per venue (newest wins). */
export function readPairings(): RemotePairing[] {
  try {
    const raw = JSON.parse(storage()?.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(raw)
      ? (raw.map(parsePairing).filter(Boolean) as RemotePairing[])
      : [];
  } catch {
    return [];
  }
}

export function hasPairings(): boolean {
  return readPairings().length > 0;
}

export function savePairing(p: RemotePairing): void {
  const rest = readPairings().filter((x) => x.venueId !== p.venueId);
  storage()?.setItem(STORAGE_KEY, JSON.stringify([p, ...rest]));
}

export function forgetPairing(venueId: string): void {
  const rest = readPairings().filter((x) => x.venueId !== venueId);
  storage()?.setItem(STORAGE_KEY, JSON.stringify(rest));
}

/** Is this device's pairing for the till's venue still listed there? */
export function pairingForVenue(venueId: string | null): RemotePairing | null {
  if (!venueId) return null;
  return readPairings().find((p) => p.venueId === venueId) ?? null;
}

export async function openSnapshot(
  p: RemotePairing,
  sealed: RemoteSealed,
): Promise<RemoteSnapshot> {
  return await openJson<RemoteSnapshot>(
    p.key,
    sealed,
    sealAad(p.venueId, p.deviceId),
  );
}

export type RemoteReadError = 'revoked' | 'network' | 'unknown';

export class RemoteViewError extends Error {
  constructor(
    public kind: RemoteReadError,
    message: string,
  ) {
    super(message);
  }
}

export async function fetchRemoteSnapshot(p: RemotePairing): Promise<{
  status: RemoteStatusEnvelope;
  snapshot: RemoteSnapshot | null;
  envelope: RemoteSnapshotEnvelope | null;
}> {
  let res: Response;
  try {
    res = await fetch(`${p.relayUrl}${REMOTE_PATHS.snapshot(p.venueId)}`, {
      headers: { authorization: `Bearer ${p.deviceId}.${p.token}` },
      cache: 'no-store',
    });
  } catch (e: any) {
    throw new RemoteViewError('network', String(e?.message || e));
  }
  if (res.status === 401 || res.status === 403) {
    throw new RemoteViewError('revoked', 'This device was removed');
  }
  if (!res.ok) throw new RemoteViewError('unknown', `relay ${res.status}`);
  const body = (await res.json()) as {
    status: RemoteStatusEnvelope;
    snapshot: RemoteSnapshotEnvelope | null;
  };
  const snapshot = body.snapshot
    ? await openSnapshot(p, body.snapshot.payload)
    : null;
  return { status: body.status, snapshot, envelope: body.snapshot };
}

export interface LiveHandlers {
  onSnapshot(s: RemoteSnapshot, env: RemoteSnapshotEnvelope): void;
  onStatus(s: RemoteStatusEnvelope): void;
  onConnection(state: 'connecting' | 'live' | 'offline'): void;
  onRevoked(): void;
}

/**
 * Live updates over a WebSocket, reconnecting with backoff. Returns a stop
 * function. The secret goes in the first message, not the URL.
 */
export function connectRemoteLive(
  p: RemotePairing,
  h: LiveHandlers,
): () => void {
  let ws: WebSocket | null = null;
  let stopped = false;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;

  const wsUrl = `${p.relayUrl.replace(/^http/, 'ws')}${REMOTE_PATHS.live(p.venueId)}`;

  const open = () => {
    if (stopped) return;
    h.onConnection('connecting');
    try {
      ws = new WebSocket(wsUrl);
    } catch {
      schedule();
      return;
    }
    ws.onopen = () => {
      attempt = 0;
      ws?.send(
        JSON.stringify({ type: 'auth', deviceId: p.deviceId, token: p.token }),
      );
      h.onConnection('live');
      ping = setInterval(() => {
        try {
          ws?.send('{"type":"ping"}');
        } catch {
          // reconnect handles it
        }
      }, 45_000);
    };
    ws.onmessage = (ev) => {
      let msg: RemoteRelayMessage;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.type === 'status') h.onStatus(msg);
      if (msg.type === 'snapshot') {
        void openSnapshot(p, msg.payload)
          .then((s) => h.onSnapshot(s, msg as RemoteSnapshotEnvelope))
          .catch(() => undefined);
      }
    };
    ws.onclose = (ev) => {
      if (ping) clearInterval(ping);
      ping = null;
      ws = null;
      if (ev.code === 4003) {
        stopped = true;
        h.onRevoked();
        return;
      }
      h.onConnection('offline');
      schedule();
    };
    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        // ignore
      }
    };
  };

  const schedule = () => {
    if (stopped) return;
    attempt += 1;
    const wait = Math.min(60_000, 1_000 * 2 ** Math.min(attempt, 6));
    retry = setTimeout(open, wait);
  };

  open();
  return () => {
    stopped = true;
    if (retry) clearTimeout(retry);
    if (ping) clearInterval(ping);
    try {
      ws?.close(1000, 'bye');
    } catch {
      // ignore
    }
  };
}

/** A name for this device, shown in the till's list of paired devices. */
export function defaultDeviceName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Macintosh/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows PC';
  return 'Admin device';
}

/** "16.12.2026, 14:19": 24-hour, no seconds, same order in every locale. */
export function formatShortDateTime(d: Date): string {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}
