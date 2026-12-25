import { useEffect } from 'react';

import { isClockCaptureEnabled } from '@shared/clockCapture';

import { saneTableAreas } from '@shared/tableAreas';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';

export type useTransferSetupInput = {
  showTransfer: boolean;
  selectedTable: SelectedTable | null;
  setTransferError: React.Dispatch<React.SetStateAction<string | null>>;
  setTransferToArea: React.Dispatch<React.SetStateAction<string>>;
  setTransferToLabel: React.Dispatch<React.SetStateAction<string>>;
  setTransferLayoutLabels: React.Dispatch<React.SetStateAction<string[]>>;
  setTransferToUserId: React.Dispatch<React.SetStateAction<number | null>>;
  setTransferUsers: React.Dispatch<
    React.SetStateAction<
      { id: number; displayName: string; role: string; active: boolean }[]
    >
  >;
  setOnShiftUserIds: React.Dispatch<React.SetStateAction<Set<number>>>;
  setTransferClockOn: React.Dispatch<React.SetStateAction<boolean>>;
  setTransferTableSections: React.Dispatch<
    React.SetStateAction<{ name: string; count: number }[]>
  >;
};

export function useTransferSetup({
  showTransfer,
  selectedTable,
  setTransferError,
  setTransferToArea,
  setTransferToLabel,
  setTransferLayoutLabels,
  setTransferToUserId,
  setTransferUsers,
  setOnShiftUserIds,
  setTransferClockOn,
  setTransferTableSections,
}: useTransferSetupInput) {
  return useEffect(() => {
    if (!showTransfer) return;
    if (!selectedTable) return;
    setTransferError(null);
    setTransferToArea(selectedTable.area);
    setTransferToLabel('');
    setTransferLayoutLabels([]);
    setTransferToUserId(null);
    let cancelled = false;
    (async () => {
      const [users, openIds, settings] = await Promise.all([
        window.api.auth.listUsers().catch(() => [] as any[]),
        window.api.shifts.listOpen().catch(() => [] as number[]),
        window.api.settings.get().catch(() => null as any),
      ]);
      if (cancelled) return;
      setTransferUsers(
        (Array.isArray(users) ? users : []).filter((u: any) => u && u.active),
      );
      setOnShiftUserIds(
        new Set((Array.isArray(openIds) ? openIds : []).map((n) => Number(n))),
      );
      setTransferClockOn(isClockCaptureEnabled(settings));
      const list = saneTableAreas(settings?.tableAreas);
      setTransferTableSections(list);
    })();
    return () => {
      cancelled = true;
    };
  }, [showTransfer, selectedTable?.area, selectedTable?.label]);
}
