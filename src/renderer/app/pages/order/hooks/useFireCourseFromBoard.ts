import { useCallback } from 'react';

import { toast } from '../../../../stores/toasts';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';

export type useFireCourseFromBoardInput = {
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  ticketSyncing: false;
  connectionOk: true;
  selectedTable: SelectedTable | null;
  lastSendAtRef: React.RefObject<number>;
  lastSendTableRef: React.RefObject<{ area: string; label: string } | null>;
  setBusyAction: React.Dispatch<
    React.SetStateAction<'send' | 'pay' | 'void' | 'request' | null>
  >;
  coversKnownRef: React.RefObject<number | null | undefined>;
  runKitchenFire: (opts: {
    covers: number | null;
    courseId?: string | null | undefined;
    firstSend: boolean;
    printKitchen: boolean;
  }) => Promise<{ ok: boolean; isFireOrder: boolean }>;
  t: TFunction<'translation', undefined>;
};

export function useFireCourseFromBoard({
  busyAction,
  ticketSyncing,
  connectionOk,
  selectedTable,
  lastSendAtRef,
  lastSendTableRef,
  setBusyAction,
  coversKnownRef,
  runKitchenFire,
  t,
}: useFireCourseFromBoardInput) {
  return useCallback(
    (courseId: string) => {
      if (
        busyAction != null ||
        ticketSyncing ||
        !connectionOk ||
        !selectedTable
      ) {
        return;
      }
      void (async () => {
        lastSendAtRef.current = Date.now();
        lastSendTableRef.current = {
          area: selectedTable.area,
          label: selectedTable.label,
        };
        setBusyAction('send');
        try {
          const lastCovers =
            typeof coversKnownRef.current === 'number'
              ? coversKnownRef.current
              : await window.api.covers.getLast(
                  selectedTable.area,
                  selectedTable.label,
                );
          await runKitchenFire({
            covers: lastCovers ?? null,
            courseId,
            firstSend: false,
            printKitchen: true,
          });
        } catch (e: unknown) {
          const raw = String(
            (e as { message?: string })?.message || e || '',
          ).trim();
          toast.error(raw || t('order.toastTryAgain'), {
            title: t('order.toastSendFailed'),
          });
        } finally {
          setBusyAction(null);
        }
      })();
    },
    [busyAction, connectionOk, runKitchenFire, selectedTable, t, ticketSyncing],
  );
}
