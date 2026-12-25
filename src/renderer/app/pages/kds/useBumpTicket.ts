import { useCallback } from 'react';

import i18n from '../../../i18n/config';
import { reportAppError } from '../../../utils/reportAppError';

import {
  Tab,
  KdsTicket,
  markTicketCookerBumped,
  hasActiveItems,
} from './kdsTickets';

import type { KdsStation } from '../../../../shared/kdsStations';

export type useBumpTicketInput = {
  tabRef: React.RefObject<Tab>;
  bumping: React.RefObject<Set<number>>;
  cookerRef: React.RefObject<boolean>;
  patchBoard: (update: (arr: KdsTicket[]) => KdsTicket[]) => void;
  clearItemSelection: () => void;
  stationRef: React.RefObject<KdsStation>;
};

export function useBumpTicket({
  tabRef,
  bumping,
  cookerRef,
  patchBoard,
  clearItemSelection,
  stationRef,
}: useBumpTicketInput) {
  return useCallback(
    async (ticket: KdsTicket) => {
      if (tabRef.current !== 'NEW') return;
      if (bumping.current.has(ticket.ticketId)) return;
      bumping.current.add(ticket.ticketId);
      // Two-stage main screen: a whole-ticket bump only finalises the lines the
      // cook already finished (green/ready) — locked lines stay on the card.
      const twoStageMain = ticket.items.some((it) => it.locked || it.ready);
      const isCookerScreen = cookerRef.current;
      if (twoStageMain) {
        patchBoard((arr) =>
          arr
            .map((t) =>
              t.ticketId !== ticket.ticketId
                ? t
                : {
                    ...t,
                    items: t.items.map((it) =>
                      it.ready && !it.bumped && !it.voided
                        ? {
                            ...it,
                            bumped: true,
                            bumpedAt: new Date().toISOString(),
                          }
                        : it,
                    ),
                  },
            )
            .filter((t) => hasActiveItems(t, isCookerScreen)),
        );
      } else if (isCookerScreen) {
        // Cooker stage 1: flag lines cooked; they move to the Done tab here.
        patchBoard((arr) =>
          arr
            .map((t) =>
              t.ticketId !== ticket.ticketId ? t : markTicketCookerBumped(t),
            )
            .filter((t) => hasActiveItems(t, true)),
        );
      } else {
        patchBoard((arr) => arr.filter((x) => x.ticketId !== ticket.ticketId));
      }
      clearItemSelection();
      const ok = await window.api.kds
        .bump({
          station: stationRef.current,
          ticketId: ticket.ticketId,
          cooker: cookerRef.current,
        })
        .catch((e: unknown) => {
          reportAppError(e, {
            fallback: i18n.t('kds.bumpFailed'),
            key: `kds.bump:${ticket.ticketId}`,
          });
          return false;
        });
      bumping.current.delete(ticket.ticketId);
      if (!ok) {
        reportAppError(new Error(i18n.t('kds.bumpFailed')), {
          fallback: i18n.t('kds.bumpFailed'),
          key: `kds.bump:${ticket.ticketId}`,
        });
        // Put the card back exactly as it was, whichever optimistic edit we
        // made: dropping any partially-edited copy first covers the two-stage
        // and cooker paths, where the card stayed on the board with its lines
        // already struck through.
        patchBoard((arr) => [
          ticket,
          ...arr.filter((t) => t.ticketId !== ticket.ticketId),
        ]);
      }
    },
    [clearItemSelection, patchBoard],
  );
}
