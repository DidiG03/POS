import { useCallback } from 'react';

import { tryOrQueue } from '../../../../utils/offlineQueue';

import { reportAppError } from '../../../../utils/reportAppError';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';

export type useEnsureStoreTillOpenInput = {
  hasTables: boolean;
  selectedTable: SelectedTable | null;
  isOpen: (area: string, label: string) => boolean;
  suppressFreeOnEmptyRef: React.RefObject<boolean>;
  setCoversKnown: React.Dispatch<
    React.SetStateAction<number | null | undefined>
  >;
  setOpen: (area: string, label: string, open: boolean) => void;
  t: TFunction<'translation', undefined>;
};

export function useEnsureStoreTillOpen({
  hasTables,
  selectedTable,
  isOpen,
  suppressFreeOnEmptyRef,
  setCoversKnown,
  setOpen,
  t,
}: useEnsureStoreTillOpenInput) {
  return useCallback(async () => {
    if (hasTables || !selectedTable) return;
    if (isOpen(selectedTable.area, selectedTable.label)) return;
    suppressFreeOnEmptyRef.current = true;
    setCoversKnown(1);
    // Show the table as open before touching the network, then let the queue
    // deliver both writes in the background. Awaiting them here meant the
    // waiter could not start ordering until the host answered, which on a slow
    // LAN left the screen unresponsive for as long as the transport timeout.
    setOpen(selectedTable.area, selectedTable.label, true);
    void tryOrQueue(
      'tables.setOpen',
      {
        area: selectedTable.area,
        label: selectedTable.label,
        open: true,
      },
      {
        dedupeKey: `tables.setOpen:${selectedTable.area}:${selectedTable.label}`,
      },
    ).catch((e: unknown) => {
      reportAppError(e, {
        fallback: t('order.toastTryAgain'),
        key: 'tables.setOpen',
      });
    });
    void tryOrQueue(
      'covers.save',
      {
        area: selectedTable.area,
        label: selectedTable.label,
        covers: 1,
      },
      {
        dedupeKey: `covers.save:${selectedTable.area}:${selectedTable.label}`,
      },
    ).catch((e: unknown) => {
      reportAppError(e, {
        fallback: t('order.toastTryAgain'),
        key: 'covers.save',
      });
    });
  }, [hasTables, selectedTable, isOpen, setOpen, t]);
}
