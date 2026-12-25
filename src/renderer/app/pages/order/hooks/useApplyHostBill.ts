import { useCallback } from 'react';

import { useTicketStore } from '../../../../stores/ticket';

import { readTicketForTable } from '../../../../utils/ticketRead';
import {
  decideHostBill,
  peekTableBillTotal,
} from '../../../../utils/tableBill';

export type useApplyHostBillInput = {
  lastSendTableRef: React.RefObject<{ area: string; label: string } | null>;
  lastSendAtRef: React.RefObject<number>;
  suppressFreeOnEmptyRef: React.RefObject<boolean>;
  setBillUpdating: React.Dispatch<React.SetStateAction<boolean>>;
  setBillOffline: React.Dispatch<React.SetStateAction<boolean>>;
  setTicketLoadFailed: React.Dispatch<React.SetStateAction<boolean>>;
  closeOccupiedTable: (area: string, label: string) => void;
};

export function useApplyHostBill({
  lastSendTableRef,
  lastSendAtRef,
  suppressFreeOnEmptyRef,
  setBillUpdating,
  setBillOffline,
  setTicketLoadFailed,
  closeOccupiedTable,
}: useApplyHostBillInput) {
  return useCallback(
    (
      read: Awaited<ReturnType<typeof readTicketForTable>>,
      opts: {
        mayCloseTable: boolean;
        hasCovers: boolean;
        area: string;
        label: string;
        pendingSend?: boolean;
      },
    ) => {
      const currentLines = useTicketStore.getState().lines;
      const sentTable = lastSendTableRef.current;
      const withinPostSendGrace =
        currentLines.length > 0 &&
        Date.now() - lastSendAtRef.current < 5000 &&
        Boolean(
          sentTable &&
            sentTable.area === opts.area &&
            sentTable.label === opts.label,
        );
      const expectedTotal = peekTableBillTotal(opts.area, opts.label);
      const decision = decideHostBill({
        read,
        currentLines,
        hasCovers: opts.hasCovers,
        suppressClose: suppressFreeOnEmptyRef.current,
        withinPostSendGrace,
        expectedTotal,
        pendingSend: opts.pendingSend,
      });
      setBillUpdating(decision.kind === 'updating');
      if (decision.kind === 'updating') return;
      if (decision.kind === 'unreadable') {
        // Offline is the offline banner's to say; blocking Send here
        // contradicted "Will send when online" next to it.
        setBillOffline(decision.offline === true);
        setTicketLoadFailed(decision.offline !== true);
        return;
      }
      setTicketLoadFailed(false);
      setBillOffline(false);
      if (decision.kind === 'hydrate' || decision.kind === 'voided') {
        useTicketStore
          .getState()
          .hydrate({ items: decision.items as any, note: decision.note });
        if (
          decision.kind === 'voided' &&
          opts.mayCloseTable &&
          !suppressFreeOnEmptyRef.current
        ) {
          closeOccupiedTable(opts.area, opts.label);
        }
        return;
      }
      if (decision.kind === 'keep') {
        return;
      }
      if (opts.mayCloseTable) {
        useTicketStore.getState().hydrate({ items: [], note: decision.note });
        closeOccupiedTable(opts.area, opts.label);
      }
    },
    [closeOccupiedTable],
  );
}
