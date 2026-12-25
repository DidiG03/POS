import { useEffect, useState } from 'react';
import { announceHostBack, hostCameBack } from '../utils/hostBackEvent';

const CHECK_MS = 15_000;
const CHECK_WHILE_AWAY_MS = 5_000;
/** One lost answer on a busy Wi-Fi does not mean the till is away. */
const MISSES_FOR_AWAY = 2;

export type TillConnection = {
  reachable: boolean;
  /** Time one small request took, `null` until the till has answered. */
  latencyMs: number | null;
  checkedAt: number;
};

/**
 * Whether the till answers, and how fast, for the Admin header. Asks the
 * till itself (`/health`): settings are answered from a saved copy
 * (`posReadCache.ts`), and a check through them said "Great" with the till
 * switched off. Tells what failed to load when the till is back
 * (`hostBackEvent.ts`).
 */
export function useTillConnection(): TillConnection {
  const [state, setState] = useState<TillConnection>({
    reachable: true,
    latencyMs: null,
    checkedAt: 0,
  });

  useEffect(() => {
    let cancelled = false;
    let misses = 0;
    let checking = false;
    let timer: number | undefined;

    const check = async () => {
      if (cancelled || checking) return;
      window.clearTimeout(timer);
      if (document.visibilityState !== 'hidden') {
        checking = true;
        const startedAt = Date.now();
        try {
          const ping = (window.api as any).health?.ping;
          await (ping ? ping() : window.api.settings.get());
          const checkedAt = Date.now();
          const back = hostCameBack({ hadFailure: misses > 0, ok: true });
          misses = 0;
          if (!cancelled) {
            setState({
              reachable: true,
              latencyMs: checkedAt - startedAt,
              checkedAt,
            });
            if (back) announceHostBack();
          }
        } catch {
          misses += 1;
          if (!cancelled && misses >= MISSES_FOR_AWAY) {
            setState({
              reachable: false,
              latencyMs: null,
              checkedAt: Date.now(),
            });
          }
        } finally {
          checking = false;
        }
      }
      if (!cancelled) {
        timer = window.setTimeout(
          () => void check(),
          misses ? CHECK_WHILE_AWAY_MS : CHECK_MS,
        );
      }
    };
    const now = () => void check();

    now();
    window.addEventListener('online', now);
    window.addEventListener('offline', now);
    document.addEventListener('visibilitychange', now);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('online', now);
      window.removeEventListener('offline', now);
      document.removeEventListener('visibilitychange', now);
    };
  }, []);

  return state;
}
