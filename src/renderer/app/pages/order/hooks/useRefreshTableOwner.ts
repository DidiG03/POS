import { useCallback } from 'react';

import { useTicketStore } from '../../../../stores/ticket';

import { isSseHealthy } from '../../../../utils/netQuality';

import { cacheLatestTicket } from '../../../../utils/posReadCache';

import { ownerIdFromFloorCache } from '../orderTables';

export type useRefreshTableOwnerInput = {
  ownerFetchGenRef: React.RefObject<number>;
  setOwnerId: React.Dispatch<React.SetStateAction<number | null>>;
  setTicketLoadFailed: React.Dispatch<React.SetStateAction<boolean>>;
  setTicketLoaded: React.Dispatch<React.SetStateAction<boolean>>;
};

export function useRefreshTableOwner({
  ownerFetchGenRef,
  setOwnerId,
  setTicketLoadFailed,
  setTicketLoaded,
}: useRefreshTableOwnerInput) {
  return useCallback(
    async (
      area?: string | null,
      label?: string | null,
      optimisticUserId?: number | null,
    ) => {
      const a = String(area || '').trim();
      const l = String(label || '').trim();
      const gen = ++ownerFetchGenRef.current;
      if (!a || !l) {
        setOwnerId(null);
        return;
      }
      const optimistic = Number(optimisticUserId);
      if (Number.isFinite(optimistic) && optimistic > 0) {
        setOwnerId(optimistic);
        // Still need the bill when the cart is empty — floor only ships a
        // total, not line items. Skipping the fetch here left occupied
        // tables blank while owner polls already had the full check.
      }
      const cached = ownerIdFromFloorCache(a, l);
      if (cached) {
        setOwnerId(cached);
      }
      const cartEmpty = !useTicketStore
        .getState()
        .lines.some((line) => line.voided !== true);
      // SSE can keep ownership fresh without a ticket round-trip, but an
      // empty cart on an occupied table still needs the host bill.
      if (isSseHealthy() && !cartEmpty) {
        if (cached || (Number.isFinite(optimistic) && optimistic > 0)) return;
      }
      try {
        const data = await window.api.tickets.getLatestForTable(a, l);
        if (gen !== ownerFetchGenRef.current) return;
        const fetched = Number(data?.userId);
        if (Number.isFinite(optimistic) && optimistic > 0) {
          if (Number.isFinite(fetched) && fetched !== optimistic) {
            // Optimistic owner wins unless the host disagrees later via SSE.
          } else {
            setOwnerId(
              Number.isFinite(fetched) && fetched > 0 ? fetched : null,
            );
          }
        } else {
          setOwnerId(Number.isFinite(fetched) && fetched > 0 ? fetched : null);
        }
        const items = Array.isArray(data?.items) ? data.items : [];
        const live = items.filter(
          (it) => (it as { voided?: boolean })?.voided !== true,
        );
        if (live.length > 0) {
          cacheLatestTicket(a, l, {
            items,
            note: typeof data?.note === 'string' ? data.note : '',
            covers: data?.covers,
            createdAt:
              typeof data?.createdAt === 'string'
                ? data.createdAt
                : new Date().toISOString(),
            userId: data?.userId,
          });
        }
        if (cartEmpty && live.length > 0) {
          useTicketStore.getState().hydrate({
            items: items as any,
            note: typeof data?.note === 'string' ? data.note : '',
          });
          setTicketLoadFailed(false);
          setTicketLoaded(true);
        }
      } catch {
        if (gen !== ownerFetchGenRef.current) return;
        if (!(Number.isFinite(optimistic) && optimistic > 0)) setOwnerId(null);
      }
    },
    [],
  );
}
