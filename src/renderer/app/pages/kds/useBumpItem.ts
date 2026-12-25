import { useCallback } from 'react';

import i18n from '../../../i18n/config';
import { reportAppError } from '../../../utils/reportAppError';

import {
  Tab,
  KdsTicket,
  markItemBumped,
  markItemCookerBumped,
  hasActiveItems,
} from './kdsTickets';

import type { KdsStation } from '../../../../shared/kdsStations';

export type useBumpItemInput = {
  tabRef: React.RefObject<Tab>;
  cookerRef: React.RefObject<boolean>;
  bumpingItems: React.RefObject<Set<string>>;
  patchBoard: (update: (arr: KdsTicket[]) => KdsTicket[]) => void;
  clearItemSelection: () => void;
  stationRef: React.RefObject<KdsStation>;
  setErr: React.Dispatch<React.SetStateAction<string | null>>;
};

export function useBumpItem({
  tabRef,
  cookerRef,
  bumpingItems,
  patchBoard,
  clearItemSelection,
  stationRef,
  setErr,
}: useBumpItemInput) {
  return useCallback(
    async (ticket: KdsTicket, itemListIdx: number) => {
      if (tabRef.current !== 'NEW') return;
      const it = ticket.items[itemListIdx];
      if (!it || it.voided) return;
      if (cookerRef.current) {
        if (it.cookerBumped) return;
      } else if (it.bumped) {
        return;
      }
      // Two-stage main screen: a line the cook hasn't finished is locked.
      if (it.locked) return;
      const itemIdx = Number(it._idx ?? -1);
      if (!Number.isFinite(itemIdx) || itemIdx < 0) return;

      const ticketId = ticket.ticketId;
      const isCookerScreen = cookerRef.current;
      // A bump-bar press repeats and cards get double-tapped; without this the
      // same line is bumped twice, which on the cooker screen skips it a stage.
      const inFlightKey = `${ticketId}:${itemIdx}`;
      if (bumpingItems.current.has(inFlightKey)) return;
      bumpingItems.current.add(inFlightKey);

      patchBoard((arr) =>
        arr
          .map((t) =>
            t.ticketId !== ticketId
              ? t
              : isCookerScreen
                ? markItemCookerBumped(t, itemListIdx)
                : markItemBumped(t, itemListIdx),
          )
          .filter((t) => hasActiveItems(t, isCookerScreen)),
      );
      clearItemSelection();

      const ok = await window.api.kds
        .bumpItem({
          station: stationRef.current,
          ticketId,
          itemIdx,
          cooker: cookerRef.current,
        } as any)
        .catch((e: unknown) => {
          reportAppError(e, {
            fallback: i18n.t('kds.bumpFailed'),
            key: `kds.bumpItem:${ticketId}:${itemIdx}`,
          });
          return false;
        });
      bumpingItems.current.delete(inFlightKey);
      if (!ok) {
        // The line is still pending on the host. Leaving it struck through
        // means the kitchen stops cooking something the pass is expecting, so
        // restore the ticket and say why.
        setErr(i18n.t('kds.bumpFailed'));
        reportAppError(new Error(i18n.t('kds.bumpFailed')), {
          fallback: i18n.t('kds.bumpFailed'),
          key: `kds.bumpItem:${ticketId}:${itemIdx}`,
        });
        patchBoard((arr) =>
          arr.some((t) => t.ticketId === ticketId)
            ? arr.map((t) => (t.ticketId === ticketId ? ticket : t))
            : [ticket, ...arr],
        );
      }
    },
    [clearItemSelection, patchBoard],
  );
}
