import { useEffect } from 'react';

import { documentHidden, backgroundPollMs } from '../orderTables';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';

export type usePollTableOwnerInput = {
  selectedTable: SelectedTable | null;
  isOpen: (area: string, label: string) => boolean;
  refreshTableOwner: (
    area?: string | null | undefined,
    label?: string | null | undefined,
    optimisticUserId?: number | null | undefined,
  ) => Promise<void>;
};

export function usePollTableOwner({
  selectedTable,
  isOpen,
  refreshTableOwner,
}: usePollTableOwnerInput) {
  return useEffect(() => {
    if (!selectedTable) return;
    if (!isOpen(selectedTable.area, selectedTable.label)) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const area = selectedTable.area;
    const label = selectedTable.label;
    const tick = () => {
      if (cancelled) return;
      if (!documentHidden()) void refreshTableOwner(area, label);
      timer = setTimeout(tick, backgroundPollMs());
    };
    timer = setTimeout(tick, backgroundPollMs());
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void refreshTableOwner(area, label);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [
    selectedTable?.area,
    selectedTable?.label,
    isOpen(selectedTable?.area || '', selectedTable?.label || ''),
    refreshTableOwner,
  ]);
}
