import { useCallback } from 'react';

import { readTicketForTable } from '../../../../utils/ticketRead';

import { hasLocalCovers } from '../../../../utils/tableSessionKeepOpen';

import { sessionHasCovers, tablePendingSend } from '../orderTables';

import type { TicketRead } from '../../../../utils/ticketRead';

export type useSyncOpenTableBillInput = {
  hydrateGenRef: React.RefObject<number>;
  coversKnownRef: React.RefObject<number | null | undefined>;
  applyHostBill: (
    read: TicketRead,
    opts: {
      mayCloseTable: boolean;
      hasCovers: boolean;
      area: string;
      label: string;
      pendingSend?: boolean | undefined;
    },
  ) => void;
};

export function useSyncOpenTableBill({
  hydrateGenRef,
  coversKnownRef,
  applyHostBill,
}: useSyncOpenTableBillInput) {
  return useCallback(
    async (
      area: string,
      label: string,
      gen: number,
      opts: { mayCloseTable: boolean; cancelled?: () => boolean },
    ) => {
      const read = await readTicketForTable(area, label);
      if (opts.cancelled?.() || gen !== hydrateGenRef.current) {
        return;
      }
      let hasCovers = hasLocalCovers(coversKnownRef.current);
      if (
        read.ok &&
        !read.items.some((it) => it && it.voided !== true) &&
        !hasCovers &&
        opts.mayCloseTable
      ) {
        hasCovers = await sessionHasCovers(area, label, coversKnownRef.current);
        if (opts.cancelled?.() || gen !== hydrateGenRef.current) {
          return;
        }
      }
      applyHostBill(read, {
        mayCloseTable: opts.mayCloseTable,
        hasCovers,
        area,
        label,
        pendingSend: await tablePendingSend(area, label),
      });
    },
    [applyHostBill],
  );
}
