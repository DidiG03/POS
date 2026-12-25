import { useCallback } from 'react';

import { toTicketLogLine, type TicketLine } from '../../../../stores/ticket';

import { printTicket } from '../../../../api';

import { toast } from '../../../../stores/toasts';

import { seatLabel, seatNumber, unpaidLinesForSeat } from '@shared/ticketSeats';

import type { SelectedTable } from '../../../../../shared/stores/orderContext';
import type { UserDTO } from '../../../../../shared/ipc';

import type { TicketSeat } from '../../../../../shared/ticketSeats';
import type { TFunction } from 'i18next';

export type usePrintSeatBillInput = {
  selectedTable: SelectedTable | null;
  user: UserDTO | null;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  ticketSyncing: false;
  lines: TicketLine[];
  seats: TicketSeat[];
  t: TFunction<'translation', undefined>;
  setBusyAction: React.Dispatch<
    React.SetStateAction<'send' | 'pay' | 'void' | 'request' | null>
  >;
  orderNote: string;
  vatEnabled: boolean;
};

export function usePrintSeatBill({
  selectedTable,
  user,
  busyAction,
  ticketSyncing,
  lines,
  seats,
  t,
  setBusyAction,
  orderNote,
  vatEnabled,
}: usePrintSeatBillInput) {
  return useCallback(
    async (seatId: string) => {
      if (!selectedTable || !user?.id || busyAction != null || ticketSyncing) {
        return;
      }
      const items = unpaidLinesForSeat(lines, seatId)
        .filter((l) => l.staged !== true)
        .map((l) => toTicketLogLine(l));
      if (items.length === 0) return;
      const n = seatNumber(seats, seatId);
      const label = seatLabel(seats, seatId, t('order.seatN', { n: n || 1 }));
      const lastCovers = await window.api.covers
        .getLast(selectedTable.area, selectedTable.label)
        .catch(() => null);
      setBusyAction('send');
      try {
        const printed = await printTicket({
          area: selectedTable.area,
          tableLabel: selectedTable.label,
          covers: lastCovers ?? null,
          items,
          note: orderNote || null,
          userName: user.displayName,
          meta: {
            userId: user.id,
            vatEnabled,
            seatLabel: label,
          },
        });
        if (printed === 'later') {
          toast.warn(t('order.ticketPrintQueued'));
        } else if (printed === 'sent') {
          toast.success(t('order.seatBillPrinted', { label }));
        }
      } catch (e: unknown) {
        const raw = String(
          (e as { message?: string })?.message || e || '',
        ).trim();
        toast.error(raw || t('order.toastTryAgain'));
      } finally {
        setBusyAction(null);
      }
    },
    [
      busyAction,
      lines,
      orderNote,
      seats,
      selectedTable,
      t,
      ticketSyncing,
      user?.displayName,
      user?.id,
      vatEnabled,
    ],
  );
}
