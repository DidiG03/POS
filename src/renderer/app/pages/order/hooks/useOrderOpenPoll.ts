import { useEffect } from 'react';

import { applyHostOpenTables } from '../../../../utils/openTablesSync';

import { documentHidden, backgroundPollMs } from '../orderTables';

export type useOrderOpenPollInput = {
  orderPollGenRef: React.RefObject<number>;
  setOpenLoaded: React.Dispatch<React.SetStateAction<boolean>>;
  setOpenLoadError: React.Dispatch<React.SetStateAction<string | null>>;
};

export function useOrderOpenPoll({
  orderPollGenRef,
  setOpenLoaded,
  setOpenLoadError,
}: useOrderOpenPollInput) {
  return useEffect(() => {
    const gen = ++orderPollGenRef.current;
    let timer: any;
    let cancelled = false;
    const fetchOnce = async () => {
      try {
        if (documentHidden()) {
          if (!cancelled && gen === orderPollGenRef.current)
            setOpenLoaded(true);
          return;
        }
        const open = await window.api.tables.listOpen();
        if (cancelled || gen !== orderPollGenRef.current) return;
        if (Array.isArray(open)) applyHostOpenTables(open);
        setOpenLoaded(true);
        setOpenLoadError(null);
      } catch (e: any) {
        void e;
        if (!cancelled && gen === orderPollGenRef.current) {
          setOpenLoaded(true);
          setOpenLoadError('occ_tables_slow');
        }
      }
    };
    const poll = async () => {
      try {
        if (documentHidden()) return;
        const open = await window.api.tables.listOpen();
        if (cancelled || gen !== orderPollGenRef.current) return;
        if (Array.isArray(open)) applyHostOpenTables(open);
      } catch {
        // ignore poll errors
      } finally {
        if (!cancelled && gen === orderPollGenRef.current) {
          timer = setTimeout(poll, backgroundPollMs());
        }
      }
    };
    fetchOnce().then(() => {
      if (!cancelled && gen === orderPollGenRef.current) {
        timer = setTimeout(poll, backgroundPollMs());
      }
    });
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);
}
