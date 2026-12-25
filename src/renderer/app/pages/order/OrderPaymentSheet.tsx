import type { CashLimit } from '@shared/cashLimit';

import type { PaymentApprovalPurpose } from '@shared/approvalPurpose';

import {
  useTicketStore,
  toTicketLogLine,
  type TicketLine,
} from '../../../stores/ticket';

import { isHostUnreachable } from '../../../utils/netQuality';

import { splitSharesText, toEurAtRate } from '@shared/paymentDisplay';

import { parseCountedCash } from '@shared/cashCount';

import { logTicket } from '../../../api';
import { tryOrQueue } from '../../../utils/offlineQueue';
import { printOutcome } from '../../../utils/printOutcome';
import { newIdempotencyKey } from '../../../utils/idempotency';

import { toast } from '../../../stores/toasts';
import { reportAppError } from '../../../utils/reportAppError';

import { PaymentCheckout } from '../../components/PaymentCheckout';

import {
  seatLabel,
  seatNumber,
  shouldCloseTableAfterSeatPay,
  unpaidSeatIds,
} from '@shared/ticketSeats';

import { invalidateFloorCache } from '../../../utils/posReadCache';

import type { SelectedTable } from '../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';
import type { TicketSeat } from '../../../../shared/ticketSeats';

import type { UserDTO } from '../../../../shared/ipc';
import { errorMessage } from '../../../utils/errorMessage';

export type OrderPaymentSheetProps = {
  showPayment: boolean;
  selectedTable: SelectedTable | null;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  vatEnabled: boolean;
  t: TFunction<'translation', undefined>;
  paySlow: boolean;
  hasTables: boolean;
  coversKnown: number | null | undefined;
  addMode: 'default' | 'course' | 'seat';
  payingSeatName: string | null;
  seatPayRows: { id: string; label: string; paid: boolean; gross: number }[];
  paySeatId: string | null;
  seats: TicketSeat[];
  lines: TicketLine[];
  payLines: TicketLine[];
  totals: { subtotal: number; vat: number; total: number };
  serviceChargeCfg: {
    enabled: boolean;
    mode: 'PERCENT' | 'AMOUNT';
    value: number;
  };
  serviceChargeAmount: number;
  applyServiceCharge: boolean;
  discountAmount: number;
  discountType: 'PERCENT' | 'AMOUNT' | 'NONE';
  discountValue: string;
  discountReason: string;
  totalDue: number;
  eurDue: number | null;
  eurExchangeRate: number | null;
  splitGuestCount: number;
  split: { guests: number; perPerson: number; lastPerson: number } | null;
  eurPerPerson: number | null;
  paymentMethod: 'CASH' | 'CARD' | 'MIXED' | 'GIFT_CARD' | 'ROOM_CHARGE';
  formatMoney: (n: number) => string;
  posCurrency: string;
  printReceipt: boolean;
  approvalsCfg: {
    requireManagerPinForDiscount: boolean;
    requireManagerPinForVoid: boolean;
    requireManagerPinForServiceChargeRemoval: boolean;
  };
  serviceChargeConfiguredAmount: number;
  connectionOk: true;
  chargeTotal: number;
  tipAmount: number;
  eurQuoteRate: number | null;
  cashLimit: CashLimit | null;
  fiscalRefusal: {
    key: string;
    message: string;
    approved?:
      | { userId: number; userName: string; approvalToken?: string | undefined }
      | undefined;
  } | null;
  requestManagerApproval: (
    action: string,
    purpose?: PaymentApprovalPurpose | null,
  ) => Promise<{
    userId: number;
    userName: string;
    approvalToken?: string | undefined;
  } | null>;
  setFiscalRefusal: React.Dispatch<
    React.SetStateAction<{
      key: string;
      message: string;
      approved?:
        | {
            userId: number;
            userName: string;
            approvalToken?: string | undefined;
          }
        | undefined;
    } | null>
  >;
  setShowPayment: React.Dispatch<React.SetStateAction<boolean>>;
  setPaySeatId: React.Dispatch<React.SetStateAction<string | null>>;
  setDiscountType: React.Dispatch<
    React.SetStateAction<'PERCENT' | 'AMOUNT' | 'NONE'>
  >;
  setDiscountValue: React.Dispatch<React.SetStateAction<string>>;
  setApplyServiceCharge: React.Dispatch<React.SetStateAction<boolean>>;
  setDiscountReason: React.Dispatch<React.SetStateAction<string>>;
  setSplitGuestCount: React.Dispatch<React.SetStateAction<number>>;
  setPaymentMethod: React.Dispatch<
    React.SetStateAction<
      'CASH' | 'CARD' | 'MIXED' | 'GIFT_CARD' | 'ROOM_CHARGE'
    >
  >;
  splitCard: string;
  tipInput: string;
  tipMode: 'PERCENT' | 'AMOUNT';
  tipMethod: 'CASH' | 'CARD';
  setTipInput: React.Dispatch<React.SetStateAction<string>>;
  setTipMode: React.Dispatch<React.SetStateAction<'PERCENT' | 'AMOUNT'>>;
  setTipMethod: React.Dispatch<React.SetStateAction<'CASH' | 'CARD'>>;
  setCashTendered: React.Dispatch<React.SetStateAction<number | null>>;
  setSplitCard: React.Dispatch<React.SetStateAction<string>>;
  setPrintReceipt: React.Dispatch<React.SetStateAction<boolean>>;
  formatAmount: (n: number) => string;
  setBusyAction: React.Dispatch<
    React.SetStateAction<'send' | 'pay' | 'void' | 'request' | null>
  >;
  ensureStoreTillOpen: () => Promise<void>;
  totalBeforeDiscount: number;
  orderNote: string;
  user: UserDTO | null;
  cashTendered: number | null;
  markLinesAsPaid: (ids: string[]) => void;
  setOpen: (area: string, label: string, open: boolean) => void;
  clear: () => void;
  setOrderNote: (note: string) => void;
};

export function OrderPaymentSheet({
  showPayment,
  selectedTable,
  busyAction,
  vatEnabled,
  t,
  paySlow,
  hasTables,
  coversKnown,
  addMode,
  payingSeatName,
  seatPayRows,
  paySeatId,
  seats,
  lines,
  payLines,
  totals,
  serviceChargeCfg,
  serviceChargeAmount,
  applyServiceCharge,
  discountAmount,
  discountType,
  discountValue,
  discountReason,
  totalDue,
  eurDue,
  eurExchangeRate,
  splitGuestCount,
  split,
  eurPerPerson,
  paymentMethod,
  formatMoney,
  posCurrency,
  printReceipt,
  approvalsCfg,
  serviceChargeConfiguredAmount,
  connectionOk,
  chargeTotal,
  tipAmount,
  eurQuoteRate,
  cashLimit,
  fiscalRefusal,
  requestManagerApproval,
  setFiscalRefusal,
  setShowPayment,
  setPaySeatId,
  setDiscountType,
  setDiscountValue,
  setApplyServiceCharge,
  setDiscountReason,
  setSplitGuestCount,
  setPaymentMethod,
  splitCard,
  tipInput,
  tipMode,
  tipMethod,
  setTipInput,
  setTipMode,
  setTipMethod,
  setCashTendered,
  setSplitCard,
  setPrintReceipt,
  formatAmount,
  setBusyAction,
  ensureStoreTillOpen,
  totalBeforeDiscount,
  orderNote,
  user,
  cashTendered,
  markLinesAsPaid,
  setOpen,
  clear,
  setOrderNote,
}: OrderPaymentSheetProps) {
  return (
    <>
      {showPayment && selectedTable && (
        <PaymentCheckout
          open
          busy={busyAction === 'pay'}
          busyMessage={
            vatEnabled
              ? t('order.registeringFiscal')
              : t('order.processingPaymentOverlay')
          }
          busyDetail={
            paySlow
              ? t('order.payingSlow')
              : vatEnabled
                ? t('order.recordingPaymentFiscal')
                : t('order.recordingPayment')
          }
          hasTables={hasTables}
          tableLabel={selectedTable.label}
          saleLabel={t('order.saleHeader', { label: selectedTable.label })}
          coversKnown={coversKnown}
          addMode={addMode}
          payingSeatName={payingSeatName}
          seatPayRows={seatPayRows}
          paySeatId={paySeatId}
          remainingSeats={unpaidSeatIds(seats, lines).length}
          payLines={payLines}
          totals={totals}
          serviceChargeCfg={serviceChargeCfg}
          serviceChargeAmount={serviceChargeAmount}
          applyServiceCharge={applyServiceCharge}
          discountAmount={discountAmount}
          discountType={discountType}
          discountValue={discountValue}
          discountReason={discountReason}
          totalDue={totalDue}
          eurDue={eurDue}
          eurExchangeRate={eurExchangeRate}
          splitGuestCount={splitGuestCount}
          split={split}
          eurPerPerson={eurPerPerson}
          paymentMethod={paymentMethod}
          formatAmount={formatMoney}
          posCurrency={posCurrency}
          printReceipt={printReceipt}
          managerPinHint={
            (approvalsCfg.requireManagerPinForDiscount && discountAmount > 0) ||
            (approvalsCfg.requireManagerPinForServiceChargeRemoval &&
              serviceChargeCfg.enabled &&
              serviceChargeConfiguredAmount > 0 &&
              !applyServiceCharge)
          }
          confirmDisabled={
            busyAction != null || !connectionOk || payLines.length === 0
          }
          confirmLabel={
            // What is charged, tip included; the tip is named apart.
            (addMode === 'seat' && payingSeatName
              ? t('order.paySeatWithTotal', {
                  label: payingSeatName,
                  amount: formatMoney(chargeTotal),
                })
              : split && split.guests > 1
                ? // Equal split is a guide only: one payment of the full
                  // bill is taken, so say so instead of looking per-person.
                  t('order.payFullSplit', {
                    amount: formatMoney(totalDue),
                    shares: splitSharesText(split, formatMoney),
                  })
                : t('order.payWithTotal', {
                    amount: formatMoney(chargeTotal),
                  })) +
            (tipAmount > 0
              ? ` ${t('order.payTipPart', { tip: formatMoney(tipAmount) })}`
              : '')
          }
          confirmEur={
            tipAmount > 0 ? toEurAtRate(chargeTotal, eurQuoteRate) : eurDue
          }
          cashLimit={cashLimit}
          notice={
            fiscalRefusal ? (
              <div role="alert" className="pos-alert mb-2 p-3 text-ui">
                <div className="font-semibold text-danger">
                  {t('order.fiscalRefusedTitle')}
                </div>
                <div className="mt-1 break-words text-danger-on/80">
                  {fiscalRefusal.message}
                </div>
                <div className="mt-1 text-danger-on/80">
                  {fiscalRefusal.approved
                    ? t('order.fiscalRefusedDeferReady')
                    : t('order.fiscalRefusedHint')}
                </div>
                {!fiscalRefusal.approved ? (
                  <button
                    type="button"
                    className="pos-btn mt-2"
                    disabled={busyAction != null}
                    onClick={async () => {
                      const approved = await requestManagerApproval(
                        t('order.approveFiscalDefer'),
                      );
                      if (!approved) return;
                      setFiscalRefusal((cur) =>
                        cur ? { ...cur, approved } : cur,
                      );
                    }}
                  >
                    {t('order.fiscalRefusedDefer')}
                  </button>
                ) : null}
              </div>
            ) : null
          }
          onClose={() => {
            setFiscalRefusal(null);
            setShowPayment(false);
          }}
          onPaySeat={(id) => {
            setPaySeatId(id);
            setDiscountType('NONE');
            setDiscountValue('');
          }}
          onApplyServiceCharge={setApplyServiceCharge}
          onDiscountType={setDiscountType}
          onDiscountValue={setDiscountValue}
          onDiscountReason={setDiscountReason}
          onSplitGuestCount={setSplitGuestCount}
          onPaymentMethod={(next) => setPaymentMethod(next)}
          splitCard={splitCard}
          tipInput={tipInput}
          tipMode={tipMode}
          tipMethod={tipMethod}
          tipAmount={tipAmount}
          onTipInput={setTipInput}
          onTipMode={(m) => {
            setTipMode(m);
            setTipInput('');
          }}
          onTipMethod={setTipMethod}
          onCashReceived={setCashTendered}
          onSplitCard={setSplitCard}
          onTogglePrint={() => setPrintReceipt((v) => !v)}
          onConfirm={async () => {
            if (busyAction != null) return;
            if (!connectionOk) return;
            // Cash and card: the card part must leave something in cash.
            const splitCardAmount =
              paymentMethod === 'MIXED' ? parseCountedCash(splitCard) : null;
            if (
              paymentMethod === 'MIXED' &&
              (splitCardAmount == null ||
                !(splitCardAmount > 0) ||
                splitCardAmount >= totalDue)
            ) {
              toast.error(t('order.splitCardInvalid'), {
                title: t('order.paymentBlocked'),
              });
              return;
            }
            // Albania's cash cap: the till refuses it, so say so first.
            {
              const cashPart =
                paymentMethod === 'CASH'
                  ? totalDue
                  : paymentMethod === 'MIXED' && splitCardAmount != null
                    ? totalDue - splitCardAmount
                    : 0;
              if (
                cashLimit &&
                cashPart > 0 &&
                totalDue > cashLimit.maxCash + 0.0001
              ) {
                toast.error(
                  t(
                    cashLimit.b2b
                      ? 'order.cashCapOverB2b'
                      : 'order.cashCapOver',
                    {
                      cap: cashLimit.capLek.toLocaleString('en-US'),
                      max: formatAmount(cashLimit.maxCash),
                    },
                  ),
                  { title: t('order.cashCapRefused') },
                );
                return;
              }
            }
            setBusyAction('pay');
            await ensureStoreTillOpen();
            // Close the table only after the host accepted the
            // payment. Fiscal refusals and "could not reach till"
            // keep the sitting open. The host also closes the
            // table as part of a successful PAYMENT so two
            // waiters cannot fiscalize the same sitting.
            let paymentAccepted = false;
            let closeTableAfterPay = true;
            let paidLineIds: string[] = [];
            let paidSeatLabel: string | undefined;
            try {
              const needsDiscountApproval =
                approvalsCfg.requireManagerPinForDiscount && discountAmount > 0;
              const needsServiceRemovalApproval =
                approvalsCfg.requireManagerPinForServiceChargeRemoval &&
                serviceChargeCfg.enabled &&
                serviceChargeConfiguredAmount > 0 &&
                !applyServiceCharge;
              let managerApprovedBy: {
                userId: number;
                userName: string;
                approvalToken?: string;
              } | null = null;
              // Taking a refused payment: the manager approved it from the
              // refusal notice, and that approval covers this payment.
              const deferRefused = fiscalRefusal?.approved ?? null;
              if (deferRefused) {
                managerApprovedBy = deferRefused;
              } else if (needsDiscountApproval || needsServiceRemovalApproval) {
                managerApprovedBy = await requestManagerApproval(
                  needsDiscountApproval && needsServiceRemovalApproval
                    ? t('order.approveDiscountAndSc')
                    : needsDiscountApproval
                      ? t('order.approveDiscount')
                      : t('order.approveScRemoval'),
                  // The approval covers this payment only, as shown.
                  {
                    action: 'PAYMENT',
                    area: selectedTable.area,
                    tableLabel: selectedTable.label,
                    discountType:
                      discountType === 'PERCENT' || discountType === 'AMOUNT'
                        ? discountType
                        : 'NONE',
                    discountValue:
                      discountType === 'NONE'
                        ? null
                        : Number(String(discountValue || '').replace(',', '.')),
                    serviceChargeRemoved: needsServiceRemovalApproval,
                    totalBefore: totalBeforeDiscount,
                  },
                );
                if (!managerApprovedBy) return;
              }
              // Payment receipt snapshot (printed or record-only for reports/history)
              const lastCovers = await window.api.covers
                .getLast(selectedTable.area, selectedTable.label)
                .catch(() => null);
              const items = payLines.map((l) => ({
                sku: l.sku,
                name: l.name,
                qty: l.qty,
                unitPrice: l.unitPrice,
                vatRate: l.vatRate,
                note: l.note,
                station: (l as any).station,
                categoryId: (l as any).categoryId,
                categoryName: (l as any).categoryName,
                courseId: (l as any).courseId || null,
                seatId: (l as any).seatId || null,
                // The bill line it pays: the till flags it paid at commit.
                lineId: l.id,
              }));
              const payingIds = payLines.map((l) => l.id);
              const closeTable =
                addMode !== 'seat' ||
                shouldCloseTableAfterSeatPay(lines, payingIds);
              closeTableAfterPay = closeTable;
              paidLineIds = payingIds;
              const payingSeatLabel =
                addMode === 'seat' && paySeatId
                  ? seatLabel(
                      seats,
                      paySeatId,
                      t('order.seatN', {
                        n: seatNumber(seats, paySeatId) || 1,
                      }),
                    )
                  : undefined;
              paidSeatLabel = payingSeatLabel;
              // Pay again after a refusal is the same sale: same key, same
              // invoice docId.
              const paymentIdempotencyKey =
                fiscalRefusal?.key || newIdempotencyKey();
              // Process the payment + receipt synchronously so
              // the user sees a real "Processing…" state. The
              // IPC handler `tickets:print` is bounded:
              //   - On success it returns once the printer
              //     ACKs (sub-second).
              //   - On a transient failure (printer offline,
              //     ECONNREFUSED, EHOSTDOWN, …) it persists
              //     the receipt into the PR-3 retry queue and
              //     returns within the connect timeout
              //     (PRINTER_TIMEOUT_MS, default 5 s). The
              //     printer-station loop keeps trying for
              //     ~4 min after that.
              // Fiscal refusals throw. After the host records
              // the sale, a down printer returns `{ ok: true,
              // printed: false }` and we still close the table.
              try {
                // Live only: a payment the till never confirmed is not left
                // on the phone to replay later (`tryOrQueue` liveOnly).
                if (isHostUnreachable()) {
                  toast.error(t('order.paymentNeedsTill'), {
                    title: t('order.paymentBlocked'),
                  });
                  return;
                }
                const payResult = await tryOrQueue(
                  'payments.record',
                  {
                    area: selectedTable.area,
                    tableLabel: selectedTable.label,
                    covers: lastCovers ?? null,
                    items,
                    note: hasTables ? orderNote || null : null,
                    userName: user?.displayName || undefined,
                    recordOnly: !printReceipt,
                    idempotencyKey: paymentIdempotencyKey,
                    meta: {
                      kind: 'PAYMENT',
                      userId: user?.id ?? null,
                      method: paymentMethod,
                      ...(paymentMethod === 'MIXED' && splitCardAmount != null
                        ? {
                            splits: [
                              {
                                method: 'CASH',
                                amount:
                                  Math.round(
                                    (totalDue - splitCardAmount) * 100,
                                  ) / 100,
                              },
                              { method: 'CARD', amount: splitCardAmount },
                            ],
                          }
                        : {}),
                      paidAt: new Date().toISOString(),
                      // What was handed over, as typed; the change is
                      // worked out on the till (`@shared/cashTender`).
                      amountPaid:
                        cashTendered != null ? cashTendered : chargeTotal,
                      ...(cashTendered != null ? { cashTendered } : {}),
                      // Not part of the sale (`@shared/tips`).
                      ...(tipAmount > 0
                        ? {
                            tipAmount,
                            ...(paymentMethod === 'MIXED' ? { tipMethod } : {}),
                          }
                        : {}),
                      vatEnabled,
                      baseTotal: totals.total,
                      serviceChargeEnabled: serviceChargeCfg.enabled,
                      serviceChargeApplied: serviceChargeCfg.enabled
                        ? applyServiceCharge
                        : false,
                      serviceChargeMode: serviceChargeCfg.mode,
                      serviceChargeValue: serviceChargeCfg.value,
                      serviceChargeAmount,
                      totalBefore: totalBeforeDiscount,
                      discountType,
                      discountValue:
                        discountType === 'NONE'
                          ? null
                          : Number(
                              String(discountValue || '').replace(',', '.'),
                            ),
                      discountAmount,
                      discountReason: (discountReason || '').trim() || null,
                      totalAfter: totalDue,
                      managerApprovedById: managerApprovedBy?.userId ?? null,
                      managerApprovedByName:
                        managerApprovedBy?.userName ?? null,
                      // The till checks this; the id alone proves nothing.
                      managerApprovalToken:
                        managerApprovedBy?.approvalToken || undefined,
                      closeTable,
                      seatLabel: payingSeatLabel,
                      seatId: paySeatId || undefined,
                      ...(deferRefused ? { fiscalRefusalDefer: true } : {}),
                    },
                  },
                  { liveOnly: true },
                );
                if (payResult.queued) {
                  // Host never confirmed the sale. With fiskalizimi
                  // on, closing now would free the table before an
                  // invoice exists.
                  toast.error(t('order.paymentNeedsTill'), {
                    title: t('order.paymentBlocked'),
                  });
                } else {
                  paymentAccepted = true;
                  setFiscalRefusal(null);
                  const receipt = printOutcome(payResult.result);
                  if ((payResult.result as any)?.fiscalPending) {
                    toast.warn(t('order.paymentRecordedFiscalQueued'));
                  } else if (receipt === 'later') {
                    toast.warn(t('order.paymentRecordedPrintQueued'));
                  } else if (receipt === 'never') {
                    toast.warn(t('order.paymentRecordedNotPrinted'));
                  }
                }
              } catch (e: any) {
                if (String(e?.code || '') === 'TABLE_ALREADY_PAID') {
                  toast.info(t('order.alreadyPaid'));
                  paymentAccepted = true;
                } else if (String(e?.code || '') === 'TILL_UNREACHABLE') {
                  toast.error(t('order.paymentNeedsTill'), {
                    title: t('order.paymentBlocked'),
                  });
                } else if (String(e?.code || '') === 'BILL_CHANGED') {
                  toast.error(t('order.billChanged'), {
                    title: t('order.paymentBlocked'),
                  });
                } else if (String(e?.code || '') === 'FISCAL_REJECTED') {
                  // Not a dead end: the notice offers Pay again and, with a
                  // manager, taking the payment with the invoice on review.
                  setFiscalRefusal({
                    key: paymentIdempotencyKey,
                    message: String(e?.message || '').trim(),
                  });
                  toast.error(t('order.fiscalRefusedHint'), {
                    title: t('order.fiscalRefusedTitle'),
                  });
                } else {
                  toast.error(errorMessage(e, t('order.paymentNotRecorded')), {
                    title: t('order.paymentBlocked'),
                  });
                }
              }
            } finally {
              // Close only when the host accepted the sale (or
              // another waiter already settled this sitting).
              if (paymentAccepted) {
                if (paidLineIds.length) {
                  markLinesAsPaid(paidLineIds);
                }
                if (user?.id && addMode === 'seat') {
                  const snapshot = useTicketStore
                    .getState()
                    .lines.map((l) => toTicketLogLine(l));
                  await logTicket({
                    userId: user.id,
                    area: selectedTable.area,
                    tableLabel: selectedTable.label,
                    covers:
                      typeof coversKnown === 'number' ? coversKnown : null,
                    items: snapshot,
                    note: orderNote || undefined,
                    stockConsumeLines: [],
                    kdsFireItems: [],
                  }).catch((e: unknown) => {
                    reportAppError(e, {
                      fallback: t('order.toastTryAgain'),
                      key: `tickets.log:${selectedTable.area}:${selectedTable.label}`,
                    });
                  });
                }
                if (closeTableAfterPay) {
                  setOpen(selectedTable.area, selectedTable.label, false);
                  invalidateFloorCache();
                  try {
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
                    );
                  } catch {
                    // queued or transient — loop will replay
                  }
                  clear();
                  setOrderNote('');
                  setShowPayment(false);
                } else {
                  const nextIds = unpaidSeatIds(
                    useTicketStore.getState().seats,
                    useTicketStore.getState().lines,
                  );
                  setPaySeatId(nextIds[0] ?? null);
                  setDiscountType('NONE');
                  setDiscountValue('');
                  toast.success(
                    t('order.seatPaidToast', {
                      label: paidSeatLabel || t('order.addMode.seat'),
                    }),
                  );
                }
              }
              setBusyAction(null);
            }
          }}
        />
      )}
    </>
  );
}
