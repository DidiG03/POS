import { useEffect } from 'react';

import { useTicketStore } from '../../../../stores/ticket';

import { tableKey } from '@shared/utils/tableKey';

import { invalidateTicketCache } from '../../../../utils/posReadCache';

import { peekTableBill } from '../../../../utils/tableBill';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';

export type useHydrateOpenTableInput = {
  ticketSyncing: false;
  hydrateGenRef: React.RefObject<number>;
  ticketPersistReady: boolean;
  openLoaded: boolean;
  selectedTable: SelectedTable | null;
  setTicketLoaded: React.Dispatch<React.SetStateAction<boolean>>;
  isOpen: (area: string, label: string) => boolean;
  adoptedHostOpenRef: React.RefObject<string | null>;
  setOpen: (area: string, label: string, open: boolean) => void;
  syncOpenTableBill: (
    area: string,
    label: string,
    gen: number,
    opts: { mayCloseTable: boolean; cancelled?: (() => boolean) | undefined },
  ) => Promise<void>;
  ticketReloadNonce: number;
};

export function useHydrateOpenTable({
  ticketSyncing,
  hydrateGenRef,
  ticketPersistReady,
  openLoaded,
  selectedTable,
  setTicketLoaded,
  isOpen,
  adoptedHostOpenRef,
  setOpen,
  syncOpenTableBill,
  ticketReloadNonce,
}: useHydrateOpenTableInput) {
  return useEffect(() => {
    if (ticketSyncing) return;
    let cancelled = false;
    const gen = hydrateGenRef.current;
    (async () => {
      if (!ticketPersistReady || !openLoaded) {
        return;
      }
      if (!selectedTable) {
        setTicketLoaded(true);
        return;
      }
      const openLocal = isOpen(selectedTable.area, selectedTable.label);
      // Closed tables keep the persisted local draft (unsent items + add mode).
      // But "closed" here is a local flag, and a wrong one hides a live bill:
      // every ticket read below is skipped, so the panel shows an empty cart
      // for an occupied table. Confirm with the host in the background —
      // awaiting that GET on a native shell (10s × 2) left the menu on screen
      // while the WebView was busy, which on a phone felt like a dead UI.
      if (!openLocal) {
        const table = selectedTable;
        const key = tableKey(table.area, table.label);
        // Once per table only. A sitting with neither lines nor covers gets
        // freed further down, and if that close cannot reach the host we
        // would otherwise keep re-adopting its "still open" answer.
        if (adoptedHostOpenRef.current === key) {
          setTicketLoaded(true);
          return;
        }
        setTicketLoaded(true);
        void window.api.tables
          .listOpen()
          .then((open) => {
            if (cancelled || gen !== hydrateGenRef.current) return;
            const hostSaysOpen =
              Array.isArray(open) &&
              open.some(
                (row: { area?: string; label?: string }) =>
                  row?.area === table.area && row?.label === table.label,
              );
            if (!hostSaysOpen) {
              invalidateTicketCache(table.area, table.label);
              useTicketStore.getState().bindTable(key, { keepLiveBill: false });
              return;
            }
            adoptedHostOpenRef.current = key;
            setOpen(table.area, table.label, true);
          })
          .catch(() => undefined);
        return;
      }
      const peeked = peekTableBill(selectedTable.area, selectedTable.label);
      if (peeked) {
        useTicketStore.getState().hydrate({
          items: peeked.items as any,
          note: peeked.note,
        });
        setTicketLoaded(true);
      } else {
        setTicketLoaded(false);
      }
      try {
        await syncOpenTableBill(selectedTable.area, selectedTable.label, gen, {
          mayCloseTable: true,
          cancelled: () => cancelled,
        });
      } finally {
        if (!cancelled && gen === hydrateGenRef.current) {
          setTicketLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    openLoaded,
    ticketPersistReady,
    selectedTable?.area,
    selectedTable?.label,
    isOpen(selectedTable?.area || '', selectedTable?.label || ''),
    ticketReloadNonce,
    syncOpenTableBill,
    setOpen,
    ticketSyncing,
  ]);
}
