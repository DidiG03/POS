import { useEffect } from 'react';

import { KDS_BOARD_LIMIT, kdsBoardRows } from '../kdsPagination';

import i18n from '../../../i18n/config';
import { pollIntervalMs } from '../../../utils/netQuality';
import { reportAppError } from '../../../utils/reportAppError';

import { Tab, KdsTicket } from './kdsTickets';

import type { KdsStation } from '../../../../shared/kdsStations';
import { errorMessage } from '../../../utils/errorMessage';

export type useKdsFeedInput = {
  tab: Tab;
  setLoading: React.Dispatch<React.SetStateAction<boolean>>;
  errRef: React.RefObject<string | null>;
  setErr: React.Dispatch<React.SetStateAction<string | null>>;
  claimBoardWrite: () => number;
  station: KdsStation;
  cooker: boolean;
  setTicketsNotShown: React.Dispatch<React.SetStateAction<number>>;
  commitBoard: (seq: number, rows: KdsTicket[]) => void;
  setNeedsPairing: React.Dispatch<React.SetStateAction<boolean>>;
};

export function useKdsFeed({
  tab,
  setLoading,
  errRef,
  setErr,
  claimBoardWrite,
  station,
  cooker,
  setTicketsNotShown,
  commitBoard,
  setNeedsPairing,
}: useKdsFeedInput) {
  return useEffect(() => {
    if (tab === 'SETTINGS') {
      setLoading(false);
      return;
    }

    let alive = true;
    let pollTimer: number | null = null;
    let running = false;

    const loadTickets = async () => {
      if (!alive) return;
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      )
        return;
      if (errRef.current) setErr(null);
      const seq = claimBoardWrite();
      try {
        // Every open ticket up to KDS_BOARD_LIMIT, with how many there are
        // in all: the board used to stop at the till's 200 and say nothing
        // about the rest (QA v0.2.103).
        const res = (await window.api.kds.listTickets({
          station,
          status: tab,
          limit: tab === 'NEW' ? KDS_BOARD_LIMIT : 200,
          cooker,
          withTotal: true,
        })) as any;
        if (!alive) return;
        const { rows, notShown } = kdsBoardRows(res);
        setTicketsNotShown(notShown);
        commitBoard(seq, rows as KdsTicket[]);
        setLoading(false);
      } catch (e: any) {
        if (!alive) return;
        if (Number(e?.status) === 401 && window.api.kds.pair) {
          setNeedsPairing(true);
          setLoading(false);
          return;
        }
        setErr(errorMessage(e, i18n.t('kds.loadFailed')));
        reportAppError(e, {
          fallback: i18n.t('kds.loadFailed'),
          key: 'kds.listTickets',
        });
        setLoading(false);
      }
    };

    const start = () => {
      if (running) return;
      running = true;
      const poll = () => {
        void loadTickets().finally(() => {
          if (!alive || !running) return;
          pollTimer = window.setTimeout(poll, pollIntervalMs(3000));
        });
      };
      poll();
    };

    const stop = () => {
      running = false;
      if (pollTimer) window.clearTimeout(pollTimer);
      pollTimer = null;
    };

    let sseDebounce: number | null = null;
    const onSse = () => {
      if (sseDebounce != null) window.clearTimeout(sseDebounce);
      sseDebounce = window.setTimeout(() => {
        sseDebounce = null;
        void loadTickets();
      }, 400);
    };

    const onVis = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      )
        stop();
      else start();
    };

    start();
    try {
      document.addEventListener('visibilitychange', onVis);
    } catch {
      // ignore
    }
    window.addEventListener('pos:ticketsChanged', onSse);
    window.addEventListener('pos:tablesChanged', onSse);
    window.addEventListener('pos:syncCatchup', onSse);

    return () => {
      alive = false;
      stop();
      if (sseDebounce != null) window.clearTimeout(sseDebounce);
      try {
        document.removeEventListener('visibilitychange', onVis);
      } catch {
        // ignore
      }
      window.removeEventListener('pos:ticketsChanged', onSse);
      window.removeEventListener('pos:tablesChanged', onSse);
      window.removeEventListener('pos:syncCatchup', onSse);
    };
  }, [station, tab, cooker, claimBoardWrite, commitBoard]);
}
