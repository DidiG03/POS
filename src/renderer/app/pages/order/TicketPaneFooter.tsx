import { type TicketLine } from '../../../stores/ticket';

import { ensureStoreCounterSelected } from '@shared/editionCapabilities';

import { tryOrQueue } from '../../../utils/offlineQueue';
import { toast } from '../../../stores/toasts';
import { reportAppError } from '../../../utils/reportAppError';
import {
  IconEdit,
  IconPrinter,
  IconKebab,
  IconTrash,
} from '../../../components/icons';
import { TicketTotals } from './TicketParts';
import { formatMoney as formatPosMoney } from '@shared/paymentDisplay';

import type {
  SelectedTable,
  PendingAction,
} from '../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';

import type { UserDTO } from '../../../../shared/ipc';
import type { NavigateFunction } from 'react-router-dom';

export type TicketPaneFooterProps = {
  hasTables: boolean;
  showOrderNote: boolean;
  orderNote: string;
  t: TFunction<'translation', undefined>;
  selectedTable: SelectedTable | null;
  isOpen: (area: string, label: string) => boolean;
  ownerId: number | null;
  user: UserDTO | null;
  setOrderNote: (note: string) => void;
  totals: { subtotal: number; vat: number; total: number };
  vatEnabled: boolean;
  serviceChargeCfg: {
    enabled: boolean;
    mode: 'PERCENT' | 'AMOUNT';
    value: number;
  };
  applyServiceCharge: boolean;
  serviceChargeAmount: number;
  posCurrency: string;
  lines: TicketLine[];
  requestLocked: boolean;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  connectionOk: true;
  setBusyAction: React.Dispatch<
    React.SetStateAction<'send' | 'pay' | 'void' | 'request' | null>
  >;
  setRequestLocked: React.Dispatch<React.SetStateAction<boolean>>;
  hasUnsentItems: boolean;
  activeLines: TicketLine[];
  ticketSyncing: false;
  isTableOpen: boolean;
  ticketFullySettled: boolean;
  requestClearConfirm: (voiding: boolean) => Promise<boolean>;
  approvalsCfg: {
    requireManagerPinForDiscount: boolean;
    requireManagerPinForVoid: boolean;
    requireManagerPinForServiceChargeRemoval: boolean;
  };
  requestAdminApproval: (action: string) => Promise<{
    userId: number;
    userName: string;
    approvalToken?: string | undefined;
  } | null>;
  setOpen: (area: string, label: string, open: boolean) => void;
  clear: () => void;
  setShowOrderNote: React.Dispatch<React.SetStateAction<boolean>>;
  billUnknown: boolean;
  sendTicket: () => Promise<void>;
  payBlockedReason: 'send' | 'items' | 'bill' | 'closed' | null;
  coversKnown: number | null | undefined;
  setSelectedTable: (t: SelectedTable | null) => void;
  setPendingAction: (a: PendingAction) => void;
  navigate: NavigateFunction;
  ensureStoreTillOpen: () => Promise<void>;
  openPaymentUi: () => void;
};

export function TicketPaneFooter({
  hasTables,
  showOrderNote,
  orderNote,
  t,
  selectedTable,
  isOpen,
  ownerId,
  user,
  setOrderNote,
  totals,
  vatEnabled,
  serviceChargeCfg,
  applyServiceCharge,
  serviceChargeAmount,
  posCurrency,
  lines,
  requestLocked,
  busyAction,
  connectionOk,
  setBusyAction,
  setRequestLocked,
  hasUnsentItems,
  activeLines,
  ticketSyncing,
  isTableOpen,
  ticketFullySettled,
  requestClearConfirm,
  approvalsCfg,
  requestAdminApproval,
  setOpen,
  clear,
  setShowOrderNote,
  billUnknown,
  sendTicket,
  payBlockedReason,
  coversKnown,
  setSelectedTable,
  setPendingAction,
  navigate,
  ensureStoreTillOpen,
  openPaymentUi,
}: TicketPaneFooterProps) {
  return (
    <div className="mt-2 shrink-0 border-t border-[var(--pos-hairline)] pt-3 pane:-mx-3 pane:-mb-3 pane:rounded-b pane:bg-[var(--pos-surface)] pane:p-3">
      <div className="space-y-3 text-sm">
        {hasTables &&
        (showOrderNote || Boolean(String(orderNote || '').trim())) ? (
          <div>
            <label className="block text-xs mb-1 opacity-70">
              {t('order.orderNotes')}
            </label>
            {(() => {
              const requestOnly = Boolean(
                selectedTable &&
                  isOpen(selectedTable.area, selectedTable.label) &&
                  ownerId &&
                  user?.id != null &&
                  Number(ownerId) !== Number(user.id),
              );
              const ticketOpen = Boolean(
                selectedTable &&
                  isOpen(selectedTable.area, selectedTable.label),
              );
              const disabled = ticketOpen || requestOnly;
              const hasNote = Boolean(String(orderNote || '').trim());
              return (
                <textarea
                  className={`w-full pos-input px-2 py-2 text-md font-light ${disabled ? 'opacity-60 cursor-not-allowed' : ''}`}
                  rows={2}
                  placeholder={t('order.orderNotesPlaceholder')}
                  value={orderNote}
                  disabled={disabled}
                  autoFocus={showOrderNote && !hasNote && !disabled}
                  onChange={(e) => setOrderNote(e.target.value)}
                />
              );
            })()}
          </div>
        ) : null}

        <TicketTotals
          totals={totals}
          vatEnabled={vatEnabled}
          serviceChargeCfg={serviceChargeCfg}
          applyServiceCharge={applyServiceCharge}
          serviceChargeAmount={serviceChargeAmount}
          posCurrency={posCurrency}
        />

        <div className="flex flex-col gap-2">
          {(() => {
            const showRequestOnly = Boolean(
              selectedTable &&
                isOpen(selectedTable.area, selectedTable.label) &&
                ownerId &&
                user?.id != null &&
                Number(ownerId) !== Number(user.id),
            );
            if (showRequestOnly) {
              const stagedCount = lines.filter((l) => l.staged).length;
              // Stays tappable with nothing staged: a disabled button
              // gave no hint why the request did nothing.
              return (
                <>
                  <button
                    className="pos-ticket-pay"
                    disabled={
                      requestLocked || busyAction != null || !connectionOk
                    }
                    onClick={async () => {
                      if (busyAction != null) return;
                      if (!selectedTable || !user?.id || !ownerId) return;
                      const staged = lines.filter((l) => l.staged);
                      if (staged.length === 0) {
                        toast.warn(t('order.requestAddBefore'));
                        return;
                      }
                      if (!connectionOk) {
                        toast.warn(t('order.networkSlow'));
                        return;
                      }
                      setBusyAction('request');
                      // IMPORTANT: only request staged items (newly added), not the whole existing ticket.
                      const items = staged.map((l) => ({
                        // Lets the till refuse the same line twice.
                        requestLineId: l.id,
                        sku: l.sku,
                        name: l.name,
                        qty: l.qty,
                        unitPrice: l.unitPrice,
                        vatRate: l.vatRate,
                        note: l.note,
                        // So the owner's screen routes it to the right
                        // station (a drink to the bar, not the kitchen).
                        station: l.station,
                        categoryId: l.categoryId,
                        categoryName: l.categoryName,
                      }));
                      try {
                        const created = await window.api.requests.create({
                          requesterId: user.id,
                          ownerId,
                          area: selectedTable.area,
                          tableLabel: selectedTable.label,
                          items,
                          note: null,
                        });
                        // The till answers a refused request with false
                        // rather than throwing.
                        if (created === false) {
                          toast.error(t('order.requestFailed'));
                          return;
                        }
                        setRequestLocked(true);
                        toast.success(t('order.requestSent'));
                      } catch {
                        toast.error(t('order.requestFailed'));
                      } finally {
                        setBusyAction(null);
                      }
                    }}
                    type="button"
                  >
                    {busyAction === 'request'
                      ? t('order.sending')
                      : t('order.requestAddItems')}
                  </button>
                  <p className="text-center text-xs text-[color:var(--pos-fg-muted)]">
                    {requestLocked
                      ? t('order.requestPendingHint')
                      : stagedCount === 0
                        ? t('order.requestAddBefore')
                        : t('order.requestAddHint')}
                  </p>
                </>
              );
            }
            const hasStaged = lines.some((l) => l.staged);
            const payAmount = Math.max(
              0,
              Number(totals.total || 0) + Number(serviceChargeAmount || 0),
            );
            const clearBtnLabel =
              busyAction === 'void'
                ? t('order.voidingBtn')
                : selectedTable &&
                    isOpen(selectedTable.area, selectedTable.label)
                  ? t('order.voidTicket')
                  : t('order.clear');
            return (
              <>
                <div
                  className={`pos-ticket-actions${
                    hasUnsentItems ? ' pos-ticket-actions--unsent' : ''
                  }`}
                >
                  <details className="relative">
                    <summary
                      className="pos-ticket-iconbtn list-none [&::-webkit-details-marker]:hidden"
                      aria-label={t('order.moreActions')}
                    >
                      <IconKebab className="size-4" />
                    </summary>
                    <div className="absolute bottom-full left-0 z-20 mb-1 min-w-[12rem] rounded-lg border border-[var(--pos-border-strong)] bg-[var(--pos-surface)] p-1 shadow-lg">
                      {hasTables && !hasStaged ? (
                        // Reprinting the ticket is occasional: it lives
                        // here, so the bar keeps room for Pay.
                        <button
                          className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm font-semibold text-[color:var(--pos-fg)] hover:bg-[var(--pos-hover)] disabled:opacity-45"
                          disabled={
                            activeLines.length === 0 ||
                            busyAction != null ||
                            !connectionOk ||
                            ticketSyncing ||
                            billUnknown
                          }
                          onClick={(e) => {
                            e.currentTarget
                              .closest('details')
                              ?.removeAttribute('open');
                            void sendTicket();
                          }}
                          type="button"
                        >
                          <IconPrinter className="size-4 shrink-0" />
                          {busyAction === 'send'
                            ? t('order.sendingOrder')
                            : t('order.printTicket')}
                        </button>
                      ) : null}
                      <button
                        className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm font-semibold text-danger hover:bg-danger-soft disabled:opacity-45"
                        disabled={
                          activeLines.length === 0 ||
                          busyAction != null ||
                          !connectionOk ||
                          ticketSyncing ||
                          (isTableOpen && ticketFullySettled)
                        }
                        title={
                          isTableOpen && ticketFullySettled
                            ? t('order.voidBlockedPaid')
                            : clearBtnLabel
                        }
                        onClick={async (e) => {
                          e.currentTarget
                            .closest('details')
                            ?.removeAttribute('open');
                          if (busyAction != null || ticketSyncing) return;
                          if (isTableOpen && ticketFullySettled) return;
                          if (!connectionOk) {
                            toast.warn(t('order.networkSlow'));
                            return;
                          }
                          const voiding = Boolean(
                            selectedTable &&
                              isOpen(selectedTable.area, selectedTable.label),
                          );
                          // Sent or voided lines are kitchen history: wiping
                          // them needs the same approval as voiding one line.
                          const hasSentLines = lines.some(
                            (l) => l.staged !== true || l.voided === true,
                          );
                          if (!(await requestClearConfirm(voiding))) return;
                          setBusyAction('void');
                          try {
                            let approvedByAdmin: {
                              userId: number;
                              userName: string;
                              approvalToken?: string;
                            } | null = null;
                            if (
                              approvalsCfg.requireManagerPinForVoid &&
                              (voiding || hasSentLines)
                            ) {
                              const approved = await requestAdminApproval(
                                t('order.approvalVoidTicket'),
                              );
                              if (!approved) return;
                              approvedByAdmin = approved;
                            }
                            if (
                              selectedTable &&
                              isOpen(selectedTable.area, selectedTable.label)
                            ) {
                              if (!user?.id) return;
                              // Optimistic UI: immediately clear and mark table as free locally.
                              setOpen(
                                selectedTable.area,
                                selectedTable.label,
                                false,
                              );
                              clear();
                              setOrderNote('');

                              // PR 4a: voidTicket + the table-close
                              // sidecar both go through the queue.
                              // Without this, voiding a ticket on a
                              // flaky network meant the table stayed
                              // "open" forever and the void was lost.
                              await tryOrQueue('tickets.voidTicket', {
                                userId: user.id,
                                area: selectedTable.area,
                                tableLabel: selectedTable.label,
                                reason: orderNote || undefined,
                                ...(approvedByAdmin
                                  ? {
                                      approvedByAdminId: approvedByAdmin.userId,
                                      approvedByAdminName:
                                        approvedByAdmin.userName,
                                      approvedByAdminToken:
                                        approvedByAdmin.approvalToken,
                                    }
                                  : {}),
                              });
                              // Persist free table server-side too
                              // (otherwise TablesPage refresh will
                              // re-mark it open). Dedupe so a chain of
                              // void/close clicks coalesces to one
                              // eventual write.
                              await tryOrQueue(
                                'tables.setOpen',
                                {
                                  area: selectedTable.area,
                                  label: selectedTable.label,
                                  open: false,
                                },
                                {
                                  dedupeKey: `tables.setOpen:${selectedTable.area}:${selectedTable.label}`,
                                },
                              ).catch((e: unknown) => {
                                reportAppError(e, {
                                  fallback: t('order.toastTryAgain'),
                                  key: `tables.setOpen:${selectedTable.area}:${selectedTable.label}`,
                                });
                              });
                            }
                            // When table isn't open, void button acts as "clear"
                            if (
                              !selectedTable ||
                              !isOpen(selectedTable.area, selectedTable.label)
                            ) {
                              clear();
                              setOrderNote('');
                            }
                          } catch {
                            toast.error(t('order.voidClearFailed'));
                          } finally {
                            setBusyAction(null);
                          }
                        }}
                        type="button"
                        aria-label={clearBtnLabel}
                      >
                        <IconTrash className="size-4 shrink-0" />
                        {clearBtnLabel}
                      </button>
                    </div>
                  </details>
                  {hasTables ? (
                    <button
                      type="button"
                      className="pos-ticket-iconbtn"
                      title={t('order.addOrderNote')}
                      aria-label={t('order.addOrderNote')}
                      aria-pressed={showOrderNote}
                      disabled={
                        (Boolean(isTableOpen) || showRequestOnly) &&
                        !String(orderNote || '').trim()
                      }
                      onClick={() => setShowOrderNote((v) => !v)}
                    >
                      <IconEdit className="size-4" />
                    </button>
                  ) : null}
                  {hasTables && hasStaged ? (
                    <button
                      data-haptic="medium"
                      className="pos-ticket-tool"
                      disabled={
                        activeLines.length === 0 ||
                        busyAction != null ||
                        !connectionOk ||
                        ticketSyncing ||
                        billUnknown
                      }
                      onClick={() => void sendTicket()}
                      type="button"
                    >
                      <IconPrinter className="size-4" />
                      {busyAction === 'send'
                        ? t('order.sendingOrder')
                        : t('order.sendOrder')}
                    </button>
                  ) : null}
                  <button
                    data-haptic="medium"
                    className={`pos-ticket-pay ${
                      payBlockedReason ? 'opacity-50' : ''
                    }`}
                    // Not `disabled` for a missing step: a phone has no
                    // hover, so the tooltip was the only explanation and
                    // nobody saw it. The tap now says what is missing.
                    disabled={busyAction != null || ticketSyncing}
                    aria-disabled={Boolean(payBlockedReason) || undefined}
                    title={
                      billUnknown
                        ? t('order.billUnreadableHint')
                        : !hasTables
                          ? activeLines.length === 0
                            ? t('order.addItems')
                            : !connectionOk
                              ? t('order.networkWaitPay')
                              : t('order.pay')
                          : !selectedTable
                            ? t('order.selectTable')
                            : activeLines.length === 0
                              ? t('order.addItems')
                              : !isTableOpen
                                ? t('order.sendAndGuests')
                                : hasUnsentItems
                                  ? t('order.sendBeforePay')
                                  : typeof coversKnown !== 'number' ||
                                      coversKnown <= 0
                                    ? t('order.setGuestsBeforePay')
                                    : !connectionOk
                                      ? t('order.networkWaitPay')
                                      : t('order.pay')
                    }
                    onClick={async () => {
                      if (busyAction != null) return;
                      if (selectedTable && payBlockedReason) {
                        toast.warn(
                          t(
                            payBlockedReason === 'bill'
                              ? 'order.billUnreadableHint'
                              : payBlockedReason === 'items'
                                ? 'order.addItems'
                                : payBlockedReason === 'send'
                                  ? 'order.sendBeforePay'
                                  : payBlockedReason === 'closed'
                                    ? 'order.sendAndGuests'
                                    : 'order.setGuestsBeforePay',
                          ),
                        );
                        return;
                      }
                      if (!selectedTable) {
                        if (!hasTables) {
                          ensureStoreCounterSelected({
                            hasTables,
                            userId: user?.id,
                            selectedTable,
                            setSelectedTable,
                          });
                          return;
                        }
                        setPendingAction('pay');
                        navigate('/app/tables');
                        return;
                      }
                      if (!connectionOk) {
                        toast.warn(t('order.networkSlow'));
                        return;
                      }
                      await ensureStoreTillOpen();
                      openPaymentUi();
                    }}
                    type="button"
                  >
                    {busyAction === 'pay' ? (
                      t('order.paying')
                    ) : (
                      <>
                        <span>{t('order.pay')}</span>
                        {payAmount > 0 ? (
                          <span className="pos-ticket-pay-amount">
                            {formatPosMoney(payAmount, posCurrency)}
                          </span>
                        ) : null}
                      </>
                    )}
                  </button>
                </div>
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
