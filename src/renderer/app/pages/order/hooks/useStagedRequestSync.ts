import { useEffect } from 'react';

import { toast } from '../../../../stores/toasts';

import { requestedLinesState } from '../../../../utils/requestedLines';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';

export type useStagedRequestSyncInput = {
  stagedRequestKey: string;
  selectedTable: SelectedTable | null;
  setRequestLocked: React.Dispatch<React.SetStateAction<boolean>>;
  removeLine: (id: string) => void;
  t: TFunction<'translation', undefined>;
};

export function useStagedRequestSync({
  stagedRequestKey,
  selectedTable,
  setRequestLocked,
  removeLine,
  t,
}: useStagedRequestSyncInput) {
  return useEffect(() => {
    if (!stagedRequestKey || !selectedTable) return;
    const listMine = window.api.requests.listMine;
    if (!listMine) return;
    const { area, label } = selectedTable;
    const stagedIds = stagedRequestKey.split(',');
    let cancelled = false;
    const check = async () => {
      const mine = await listMine(area, label).catch(() => null);
      if (cancelled || !Array.isArray(mine)) return;
      const { pending, decided } = requestedLinesState(stagedIds, mine);
      setRequestLocked(pending.size > 0);
      if (decided.size === 0) return;
      for (const id of decided.keys()) removeLine(id);
      const approved = [...decided.values()].some((d) => d === 'APPROVED');
      if (approved) toast.success(t('order.requestApproved'));
      else toast.warn(t('order.requestRejected'));
    };
    // Re-armed after each read (no interval on this page's render path).
    let timer: number | undefined;
    const loop = () => {
      void check().finally(() => {
        if (!cancelled) timer = window.setTimeout(loop, 5_000);
      });
    };
    loop();
    window.addEventListener('pos:ticketsChanged', check);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener('pos:ticketsChanged', check);
    };
  }, [stagedRequestKey, selectedTable, removeLine, t]);
}
