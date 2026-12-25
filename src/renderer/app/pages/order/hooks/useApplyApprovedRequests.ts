import { useEffect } from 'react';

import { useTicketStore } from '../../../../stores/ticket';

import { reportAppError } from '../../../../utils/reportAppError';

import { pollIntervalMs } from '../../../../utils/netQuality';

import { documentHidden } from '../orderTables';

import type { UserDTO } from '../../../../../shared/ipc';
import type { SelectedTable } from '../../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';

export type useApplyApprovedRequestsInput = {
  hasTables: boolean;
  user: UserDTO | null;
  selectedTable: SelectedTable | null;
  isOpen: (area: string, label: string) => boolean;
  ownerId: number | null;
  appliedRequestIdsRef: React.RefObject<Set<number>>;
  addItem: (input: {
    sku: string;
    name: string;
    unitPrice: number;
    vatRate?: number | undefined;
    qty?: number | undefined;
    station?: 'KITCHEN' | 'BAR' | 'DESSERT' | undefined;
    categoryId?: number | undefined;
    categoryName?: string | undefined;
    courseId?: string | null | undefined;
    seatId?: string | null | undefined;
  }) => void;
  addMode: 'default' | 'course' | 'seat';
  activeCourseId: string | null;
  activeSeatId: string | null;
  t: TFunction<'translation', undefined>;
};

export function useApplyApprovedRequests({
  hasTables,
  user,
  selectedTable,
  isOpen,
  ownerId,
  appliedRequestIdsRef,
  addItem,
  addMode,
  activeCourseId,
  activeSeatId,
  t,
}: useApplyApprovedRequestsInput) {
  return useEffect(() => {
    if (!hasTables) return;
    if (!user || !selectedTable) return;
    if (!isOpen(selectedTable.area, selectedTable.label)) return;
    if (ownerId == null || Number(ownerId) !== Number(user.id)) return;
    appliedRequestIdsRef.current = new Set();
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      try {
        // A backgrounded WebView cannot show the waiter anything, and this
        // loop was the one poll that kept firing anyway — two requests every
        // four seconds (poll plus acknowledgement) from a phone in a pocket.
        if (documentHidden()) return;
        const rows = await window.api.requests.pollApprovedForTable(
          user.id,
          selectedTable.area,
          selectedTable.label,
        );
        if (!alive) return;
        // The host keeps returning a request until it is marked applied. When
        // that call fails — a blip on the tablet's Wi-Fi is enough — the next
        // poll four seconds later hands back the same request and the
        // colleague's items land on the check a second time.
        const fresh = (Array.isArray(rows) ? rows : []).filter(
          (r: any) => !appliedRequestIdsRef.current.has(Number(r?.id)),
        );
        if (fresh.length) {
          for (const r of fresh) {
            appliedRequestIdsRef.current.add(Number(r.id));
            const items = Array.isArray(r.items) ? r.items : [];
            for (const it of items) {
              // Add the line as the colleague sent it. Keying it by name lost
              // the stock count and kitchen routing, the note was dropped,
              // and "1 + extra taps" turned 0.35 kg into 1 kg.
              const qty = Number(it.qty);
              const before = new Set(
                useTicketStore.getState().lines.map((l) => l.id),
              );
              addItem({
                sku: String(it.sku || it.name),
                name: String(it.name),
                unitPrice: Number(it.unitPrice || 0),
                vatRate: Number(it.vatRate || 0),
                qty: Number.isFinite(qty) && qty > 0 ? qty : 1,
                station: it.station,
                categoryId:
                  it.categoryId != null ? Number(it.categoryId) : undefined,
                categoryName: it.categoryName || undefined,
                courseId:
                  addMode === 'course' &&
                  String(it.station || '').toUpperCase() !== 'BAR'
                    ? activeCourseId
                    : null,
                seatId: addMode === 'seat' ? activeSeatId : null,
              });
              const note = String(it.note || '').trim();
              if (note) {
                const added = useTicketStore
                  .getState()
                  .lines.find((l) => !before.has(l.id));
                if (added)
                  useTicketStore.getState().setLineNote(added.id, note);
              }
            }
          }
        }
        // Retry the acknowledgement for everything we have applied and the
        // host still considers outstanding, so it stops resending them.
        const outstanding = (Array.isArray(rows) ? rows : [])
          .map((r: any) => Number(r?.id))
          .filter((id: number) => Number.isFinite(id));
        if (outstanding.length) {
          await window.api.requests
            .markApplied(outstanding)
            .catch((e: unknown) => {
              reportAppError(e, {
                fallback: t('order.requestFailed'),
                key: 'requests.markApplied',
              });
            });
        }
      } finally {
        // Approved requests have no SSE event, so this poll is their only
        // delivery path — it stays at the base rate while the waiter is
        // looking, and only backs off when the screen is hidden.
        if (alive)
          timer = setTimeout(tick, pollIntervalMs(4000, documentHidden()));
      }
    };
    tick();
    // Skipping while hidden means a resumed screen would otherwise wait out
    // the backed-off timer before picking up a colleague's approved request.
    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      // Clear first: `tick` always schedules the next run, so waking without
      // this would leave two chains polling in parallel.
      if (timer) clearTimeout(timer);
      timer = null;
      void tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [
    hasTables,
    user?.id,
    selectedTable?.area,
    selectedTable?.label,
    ownerId,
    addItem,
    addMode,
    activeCourseId,
    activeSeatId,
  ]);
}
