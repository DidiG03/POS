import { useEffect } from 'react';

import { type TicketLine } from '../../../../stores/ticket';

import { toast } from '../../../../stores/toasts';

import type { PendingAction } from '../../../../../shared/stores/orderContext';
import type { NavigateFunction } from 'react-router-dom';
import type { TFunction } from 'i18next';

export type useOpenPaymentFromNavInput = {
  pendingAction: PendingAction;
  openPaymentFromNav: boolean;
  ticketPersistReady: boolean;
  ticketLoaded: boolean;
  showPayment: boolean;
  setPendingAction: (a: PendingAction) => void;
  focusTicketFromNav: boolean;
  navigate: NavigateFunction;
  billUnknown: boolean;
  t: TFunction<'translation', undefined>;
  hasTables: boolean;
  isTableOpen: boolean;
  coversKnown: number | null | undefined;
  canPay: boolean;
  hasUnsentItems: boolean;
  billableLines: TicketLine[];
  ensureStoreTillOpen: () => Promise<void>;
  openPaymentUi: () => void;
};

export function useOpenPaymentFromNav({
  pendingAction,
  openPaymentFromNav,
  ticketPersistReady,
  ticketLoaded,
  showPayment,
  setPendingAction,
  focusTicketFromNav,
  navigate,
  billUnknown,
  t,
  hasTables,
  isTableOpen,
  coversKnown,
  canPay,
  hasUnsentItems,
  billableLines,
  ensureStoreTillOpen,
  openPaymentUi,
}: useOpenPaymentFromNavInput) {
  return useEffect(() => {
    const wantPay = pendingAction === 'pay' || openPaymentFromNav;
    if (!wantPay) return;
    if (!ticketPersistReady || !ticketLoaded) return;
    if (showPayment) {
      if (pendingAction === 'pay') setPendingAction(null);
      if (openPaymentFromNav || focusTicketFromNav) {
        navigate('.', { replace: true, state: null });
      }
      return;
    }
    if (billUnknown) {
      if (pendingAction === 'pay') setPendingAction(null);
      if (openPaymentFromNav) {
        navigate('.', { replace: true, state: { focusTicket: true } });
      }
      toast.warn(t('order.billUnreadableHint'));
      return;
    }
    // Covers are loaded asynchronously for open tables — wait before bailing.
    if (hasTables && isTableOpen && coversKnown === undefined) return;
    if (!canPay) {
      if (pendingAction === 'pay') setPendingAction(null);
      if (openPaymentFromNav) {
        // Stay on the ticket pane so the waiter can send / set guests, then pay.
        navigate('.', { replace: true, state: { focusTicket: true } });
      }
      if (hasUnsentItems) toast.warn(t('order.sendBeforePay'));
      else if (
        hasTables &&
        !(typeof coversKnown === 'number' && coversKnown > 0)
      ) {
        toast.warn(t('order.setGuestsBeforePay'));
      } else if (!billableLines.length) toast.warn(t('order.addItems'));
      return;
    }

    if (pendingAction === 'pay') setPendingAction(null);
    if (openPaymentFromNav || focusTicketFromNav) {
      navigate('.', { replace: true, state: null });
    }
    void ensureStoreTillOpen();
    openPaymentUi();
  }, [
    pendingAction,
    openPaymentFromNav,
    focusTicketFromNav,
    ticketPersistReady,
    ticketLoaded,
    showPayment,
    billUnknown,
    canPay,
    hasUnsentItems,
    hasTables,
    isTableOpen,
    coversKnown,
    billableLines.length,
    ensureStoreTillOpen,
    openPaymentUi,
    setPendingAction,
    navigate,
    t,
  ]);
}
