import { useEffect } from 'react';

import {
  labelsFromLayoutNodes,
  syntheticLabelsFromAreaDefaultCount,
  sortNaturalTableLabels,
} from '../orderTables';

import type { UserDTO } from '../../../../../shared/ipc';
import type { SelectedTable } from '../../../../../shared/stores/orderContext';

export type useTransferDestinationsInput = {
  showTransfer: boolean;
  transferMode: 'WAITER' | 'TABLE';
  user: UserDTO | null;
  transferToArea: string;
  selectedTable: SelectedTable | null;
  setTransferDestLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setTransferLayoutLabels: React.Dispatch<React.SetStateAction<string[]>>;
  setTransferToLabel: React.Dispatch<React.SetStateAction<string>>;
  transferTableSections: { name: string; count: number }[];
};

export function useTransferDestinations({
  showTransfer,
  transferMode,
  user,
  transferToArea,
  selectedTable,
  setTransferDestLoading,
  setTransferLayoutLabels,
  setTransferToLabel,
  transferTableSections,
}: useTransferDestinationsInput) {
  return useEffect(() => {
    if (!showTransfer || transferMode !== 'TABLE' || !user?.id) return;
    const areaName = String(transferToArea || '').trim();
    if (!areaName || !selectedTable) {
      setTransferDestLoading(false);
      setTransferLayoutLabels([]);
      setTransferToLabel('');
      return;
    }

    setTransferDestLoading(true);
    setTransferLayoutLabels([]);

    let cancelled = false;
    const load = async () => {
      try {
        const meta = transferTableSections.find(
          (a) => String(a.name) === String(areaName),
        );
        const count =
          meta && Number(meta.count) > 0 && Number.isFinite(Number(meta.count))
            ? Number(meta.count)
            : 8;
        const saved = await window.api.layout
          .get(user.id, areaName)
          .catch(() => null);
        if (cancelled) return;
        const fromSaved = labelsFromLayoutNodes(
          Array.isArray(saved) ? saved : null,
        );
        const labels =
          fromSaved.length > 0
            ? sortNaturalTableLabels(fromSaved)
            : sortNaturalTableLabels(
                syntheticLabelsFromAreaDefaultCount(count),
              );

        const available = labels.filter(
          (l) =>
            !(
              String(areaName) === String(selectedTable.area) &&
              l === selectedTable.label
            ),
        );

        setTransferLayoutLabels(labels);
        setTransferToLabel((prev) => {
          if (prev && available.includes(prev)) return prev;
          return available[0] ?? '';
        });
      } finally {
        if (!cancelled) setTransferDestLoading(false);
      }
    };

    void load();

    const onLayout = (ev: any) => {
      try {
        const detail = (ev?.detail || {}) as { area?: string };
        if (!detail.area || !areaName || detail.area !== areaName) return;
        void load();
      } catch {
        void load();
      }
    };
    window.addEventListener('pos:layoutChanged', onLayout);
    return () => {
      cancelled = true;
      window.removeEventListener('pos:layoutChanged', onLayout);
    };
  }, [
    showTransfer,
    transferMode,
    user?.id,
    transferToArea,
    transferTableSections,
    selectedTable?.area,
    selectedTable?.label,
  ]);
}
