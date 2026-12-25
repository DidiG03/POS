import { useEffect } from 'react';

import { useTicketStore } from '../../../../stores/ticket';

import { tableKey } from '@shared/utils/tableKey';

import { invalidateTicketCache } from '../../../../utils/posReadCache';

import { applyHostOpenTables } from '../../../../utils/openTablesSync';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';

export type useTicketsChangedListenerInput = {
  selectedTable: SelectedTable | null;
  transferringFromRef: React.RefObject<string | null>;
  refreshTableOwner: (
    area?: string | null | undefined,
    label?: string | null | undefined,
    optimisticUserId?: number | null | undefined,
  ) => Promise<void>;
  syncOpenTableBill: (
    area: string,
    label: string,
    gen: number,
    opts: { mayCloseTable: boolean; cancelled?: (() => boolean) | undefined },
  ) => Promise<void>;
  hydrateGenRef: React.RefObject<number>;
  adoptedHostOpenRef: React.RefObject<string | null>;
};

export function useTicketsChangedListener({
  selectedTable,
  transferringFromRef,
  refreshTableOwner,
  syncOpenTableBill,
  hydrateGenRef,
  adoptedHostOpenRef,
}: useTicketsChangedListenerInput) {
  return useEffect(() => {
    const onTicketsChanged = (ev: Event) => {
      const detail = (ev as CustomEvent).detail || {};
      const area = String(detail.area || '');
      const tableLabel = String(detail.tableLabel || '');
      if (!selectedTable) return;
      if (area !== selectedTable.area || tableLabel !== selectedTable.label) {
        return;
      }
      invalidateTicketCache(selectedTable.area, selectedTable.label);
      if (transferringFromRef.current === tableKey(area, tableLabel)) return;
      const uid = Number(detail.userId);
      void refreshTableOwner(
        selectedTable.area,
        selectedTable.label,
        Number.isFinite(uid) && uid > 0 ? uid : null,
      );
      void syncOpenTableBill(
        selectedTable.area,
        selectedTable.label,
        hydrateGenRef.current,
        { mayCloseTable: false },
      );
    };

    const onTablesChanged = (ev: Event) => {
      const detail = (ev as CustomEvent).detail || {};
      const area = String(detail.area || '');
      const label = String(detail.label || detail.tableLabel || '');
      if (!selectedTable) return;
      if (area !== selectedTable.area || label !== selectedTable.label) {
        return;
      }
      invalidateTicketCache(selectedTable.area, selectedTable.label);
      // The transfer handler moves this cart to the destination itself.
      if (transferringFromRef.current === tableKey(area, label)) return;
      if (detail.open === false) {
        adoptedHostOpenRef.current = null;
        useTicketStore
          .getState()
          .bindTable(tableKey(selectedTable.area, selectedTable.label), {
            keepLiveBill: false,
          });
      }
      void syncOpenTableBill(
        selectedTable.area,
        selectedTable.label,
        hydrateGenRef.current,
        { mayCloseTable: detail.open === false },
      );
    };

    const onCatchup = () => {
      void window.api.tables
        .listOpen()
        .then((open) => {
          if (Array.isArray(open)) applyHostOpenTables(open);
        })
        .catch(() => undefined);
      if (!selectedTable) return;
      void syncOpenTableBill(
        selectedTable.area,
        selectedTable.label,
        hydrateGenRef.current,
        { mayCloseTable: false },
      );
    };

    window.addEventListener('pos:ticketsChanged', onTicketsChanged);
    window.addEventListener('pos:tablesChanged', onTablesChanged);
    window.addEventListener('pos:syncCatchup', onCatchup);
    return () => {
      window.removeEventListener('pos:ticketsChanged', onTicketsChanged);
      window.removeEventListener('pos:tablesChanged', onTablesChanged);
      window.removeEventListener('pos:syncCatchup', onCatchup);
    };
  }, [
    selectedTable?.area,
    selectedTable?.label,
    refreshTableOwner,
    syncOpenTableBill,
  ]);
}
