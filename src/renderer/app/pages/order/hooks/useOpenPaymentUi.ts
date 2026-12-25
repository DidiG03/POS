import type { CashLimit } from '@shared/cashLimit';

import { useCallback } from 'react';

import { type TicketLine } from '../../../../stores/ticket';

import { unpaidSeatIds } from '@shared/ticketSeats';

import { computeTotals } from '../TicketParts';

import type { TicketSeat } from '../../../../../shared/ticketSeats';

export type useOpenPaymentUiInput = {
  setPaymentMethod: React.Dispatch<
    React.SetStateAction<
      'CASH' | 'CARD' | 'MIXED' | 'GIFT_CARD' | 'ROOM_CHARGE'
    >
  >;
  setSplitCard: React.Dispatch<React.SetStateAction<string>>;
  setTipInput: React.Dispatch<React.SetStateAction<string>>;
  setTipMode: React.Dispatch<React.SetStateAction<'AMOUNT' | 'PERCENT'>>;
  setTipMethod: React.Dispatch<React.SetStateAction<'CASH' | 'CARD'>>;
  setCashTendered: React.Dispatch<React.SetStateAction<number | null>>;
  setDiscountType: React.Dispatch<
    React.SetStateAction<'AMOUNT' | 'PERCENT' | 'NONE'>
  >;
  setDiscountValue: React.Dispatch<React.SetStateAction<string>>;
  setDiscountReason: React.Dispatch<React.SetStateAction<string>>;
  serviceChargeCfg: {
    enabled: boolean;
    mode: 'AMOUNT' | 'PERCENT';
    value: number;
  };
  setApplyServiceCharge: React.Dispatch<React.SetStateAction<boolean>>;
  billableLines: TicketLine[];
  vatEnabled: boolean;
  defaultVatRate: number;
  setAmountPaid: React.Dispatch<React.SetStateAction<string>>;
  setPrintReceipt: React.Dispatch<React.SetStateAction<boolean>>;
  addMode: 'default' | 'course' | 'seat';
  seats: TicketSeat[];
  lines: TicketLine[];
  setPaySeatId: React.Dispatch<React.SetStateAction<string | null>>;
  setShowPayment: React.Dispatch<React.SetStateAction<boolean>>;
  setCashLimit: React.Dispatch<React.SetStateAction<CashLimit | null>>;
};

export function useOpenPaymentUi({
  setPaymentMethod,
  setSplitCard,
  setTipInput,
  setTipMode,
  setTipMethod,
  setCashTendered,
  setDiscountType,
  setDiscountValue,
  setDiscountReason,
  serviceChargeCfg,
  setApplyServiceCharge,
  billableLines,
  vatEnabled,
  defaultVatRate,
  setAmountPaid,
  setPrintReceipt,
  addMode,
  seats,
  lines,
  setPaySeatId,
  setShowPayment,
  setCashLimit,
}: useOpenPaymentUiInput) {
  return useCallback(() => {
    setPaymentMethod('CASH');
    setSplitCard('');
    setTipInput('');
    setTipMode('AMOUNT');
    setTipMethod('CARD');
    setCashTendered(null);
    setDiscountType('NONE');
    setDiscountValue('');
    setDiscountReason('');
    const scEnabled = serviceChargeCfg.enabled;
    setApplyServiceCharge(scEnabled);
    const base = Number(
      computeTotals(billableLines, vatEnabled, defaultVatRate).total || 0,
    );
    const v = Number(serviceChargeCfg.value || 0);
    const scAmt = scEnabled
      ? serviceChargeCfg.mode === 'PERCENT'
        ? (base * v) / 100
        : v
      : 0;
    setAmountPaid(
      String(
        Math.round(Math.max(0, base + (Number.isFinite(scAmt) ? scAmt : 0))),
      ),
    );
    setPrintReceipt(true);
    if (addMode === 'seat') {
      const ids = unpaidSeatIds(seats, lines);
      setPaySeatId(ids[0] ?? null);
    } else {
      setPaySeatId(null);
    }
    setShowPayment(true);
    // Let the host open its fiskalizimi connection while the tender is
    // entered. Fire-and-forget: it can only make the payment faster.
    setCashLimit(null);
    void window.api.tickets
      .preparePayment?.()
      ?.then((r) => {
        if (r && typeof r === 'object') setCashLimit(r.cashLimit ?? null);
      })
      .catch(() => undefined);
  }, [
    serviceChargeCfg.enabled,
    serviceChargeCfg.mode,
    serviceChargeCfg.value,
    billableLines,
    vatEnabled,
    defaultVatRate,
    addMode,
    seats,
    lines,
  ]);
}
