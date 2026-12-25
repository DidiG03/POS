import type { CashLimit } from '@shared/cashLimit';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { parseCountedCash } from '@shared/cashCount';
import { SpinnerGlyph } from '../../components/SpinnerGlyph';
import { Button } from '../../components/ui/Button';
import {
  trapDialogTab,
  useDialogKeys,
  useDialogFocus,
} from '../../components/ui/Modal';
import {
  IconCard,
  IconCash,
  IconChevronLeft,
  IconPrinter,
} from '../../components/icons';
import { formatEur } from '../../utils/format';

/** Wide enough for the bill and the payment side by side. */
const PAY_WIDE_QUERY = '(min-width: 1024px)';
import { isLekCurrency } from '@shared/paymentDisplay';
import {
  cashChange,
  parseCashInput,
  quickCashAmounts,
} from '../../utils/cashChange';

type PayLine = {
  id: string;
  name: string;
  qty: number;
  unitPrice: number;
  note?: string;
};

/** Lines with the same name, price and note, added up for display. */
function mergePayLines(lines: PayLine[]): PayLine[] {
  const out: PayLine[] = [];
  const byKey = new Map<string, PayLine>();
  for (const l of lines) {
    const key = [l.name, Number(l.unitPrice), String(l.note || '').trim()].join(
      '\u0001',
    );
    const seen = byKey.get(key);
    if (seen) {
      seen.qty += Number(l.qty || 0);
      continue;
    }
    const copy = { ...l, qty: Number(l.qty || 0) };
    byKey.set(key, copy);
    out.push(copy);
  }
  return out;
}

type SeatPayRow = {
  id: string;
  label: string;
  paid: boolean;
  gross: number;
};

type ServiceChargeCfg = {
  enabled: boolean;
  mode: 'PERCENT' | 'AMOUNT';
  value: number;
};

/** The same word the cash switch uses ("Lek", "€"), not the ISO code "ALL". */
function currencyChipLabel(code: string): string {
  const c = String(code || '').toUpperCase();
  if (c === 'ALL' || c === 'LEK') return 'Lek';
  if (c === 'EUR') return '€';
  return code;
}
export function PaymentCheckout({
  open,
  busy,
  busyMessage,
  busyDetail,
  hasTables,
  tableLabel,
  saleLabel,
  coversKnown,
  addMode,
  payingSeatName,
  seatPayRows,
  paySeatId,
  onPaySeat,
  remainingSeats,
  payLines,
  totals,
  serviceChargeCfg,
  serviceChargeAmount,
  applyServiceCharge,
  onApplyServiceCharge,
  discountAmount,
  discountType,
  discountValue,
  discountReason,
  onDiscountType,
  onDiscountValue,
  onDiscountReason,
  totalDue,
  eurDue,
  eurExchangeRate,
  splitGuestCount,
  onSplitGuestCount,
  split,
  eurPerPerson,
  paymentMethod,
  onPaymentMethod,
  splitCard = '',
  onSplitCard,
  formatAmount,
  posCurrency,
  printReceipt,
  onTogglePrint,
  managerPinHint,
  confirmDisabled,
  confirmLabel,
  confirmEur,
  onClose,
  onConfirm,
  notice,
  cashLimit,
  tipInput = '',
  tipMode = 'AMOUNT',
  tipMethod = 'CARD',
  tipAmount = 0,
  onTipInput,
  onTipMode,
  onTipMethod,
  onCashReceived,
}: {
  open: boolean;
  busy: boolean;
  busyMessage: string;
  busyDetail: string;
  hasTables: boolean;
  tableLabel: string;
  saleLabel: string;
  coversKnown: number | null | undefined;
  addMode: string;
  payingSeatName: string | null;
  seatPayRows: SeatPayRow[];
  paySeatId: string | null;
  onPaySeat: (id: string) => void;
  remainingSeats: number;
  payLines: PayLine[];
  totals: { total: number };
  serviceChargeCfg: ServiceChargeCfg;
  serviceChargeAmount: number;
  applyServiceCharge: boolean;
  onApplyServiceCharge: (next: boolean) => void;
  discountAmount: number;
  discountType: 'NONE' | 'PERCENT' | 'AMOUNT';
  discountValue: string;
  discountReason: string;
  onDiscountType: (next: 'NONE' | 'PERCENT' | 'AMOUNT') => void;
  onDiscountValue: (next: string) => void;
  onDiscountReason: (next: string) => void;
  totalDue: number;
  eurDue: number | null;
  eurExchangeRate: number | null;
  splitGuestCount: number;
  onSplitGuestCount: (next: number) => void;
  split: { guests: number; perPerson: number; lastPerson: number } | null;
  eurPerPerson: number | null;
  paymentMethod: 'CASH' | 'CARD' | 'MIXED' | 'GIFT_CARD' | 'ROOM_CHARGE';
  onPaymentMethod: (next: 'CASH' | 'CARD' | 'MIXED') => void;
  /** Cash and card: the amount charged on the card, as typed. */
  splitCard?: string;
  onSplitCard?: (next: string) => void;
  formatAmount: (n: number) => string;
  posCurrency: string;
  printReceipt: boolean;
  onTogglePrint: () => void;
  managerPinHint: boolean;
  confirmDisabled: boolean;
  confirmLabel: string;
  confirmEur: number | null;
  onClose: () => void;
  onConfirm: () => void;
  /** Shown above the Pay button (a refused invoice and what to do). */
  notice?: ReactNode;
  /** Albania's cash cap for this sale (`@shared/cashLimit`), if any. */
  cashLimit?: CashLimit | null;
  /** Tip as typed: an amount, or a % of the bill (`@shared/tips`). */
  tipInput?: string;
  tipMode?: 'AMOUNT' | 'PERCENT';
  /** Cash + card: which part the tip is on. */
  tipMethod?: 'CASH' | 'CARD';
  /** The tip in money, worked out from the input. */
  tipAmount?: number;
  onTipInput?: (next: string) => void;
  onTipMode?: (next: 'AMOUNT' | 'PERCENT') => void;
  onTipMethod?: (next: 'CASH' | 'CARD') => void;
  /** Cash typed in "Cash received", in the till's currency, or null. */
  onCashReceived?: (amount: number | null) => void;
}) {
  const { t } = useTranslation();
  const dialogRef = useDialogFocus(open);
  // Cash and card: the cash part is what the card does not cover.
  const splitCash = (() => {
    if (paymentMethod !== 'MIXED') return null;
    const card = parseCountedCash(splitCard);
    if (card == null || !(card > 0) || card >= totalDue) return null;
    return Math.round((totalDue - card) * 100) / 100;
  })();
  // Cash over the legal cap: offer card, or cash + card with the most cash
  // allowed (the till refuses it anyway).
  const cashPart =
    paymentMethod === 'CASH'
      ? totalDue
      : paymentMethod === 'MIXED'
        ? (splitCash ?? 0)
        : 0;
  // The cap is on the bill whenever any cash is on it (`@shared/cashLimit`).
  const overCashCap =
    !!cashLimit && cashPart > 0 && totalDue > cashLimit.maxCash + 0.0001;
  // Wide screens show the bill beside the payment, so its items start open
  // there; on a phone they stay folded under the payment.
  // The same dish on separate lines reads as one "3× Fokace" here.
  const shownLines = mergePayLines(payLines);
  const [itemsOpen, setItemsOpen] = useState(
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(PAY_WIDE_QUERY).matches,
  );
  const [discountOpen, setDiscountOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setItemsOpen(false);
    setDiscountOpen(discountAmount > 0);
  }, [open]);

  useEffect(() => {
    if (discountAmount > 0) setDiscountOpen(true);
  }, [discountAmount]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  useDialogKeys(open, (e) => {
    if (e.key === 'Escape' && !busy) {
      e.preventDefault();
      onClose();
      return;
    }
    trapDialogTab(e, dialogRef.current);
  });

  if (!open || typeof document === 'undefined') return null;

  const discountAmountLabel =
    String(posCurrency || '').toUpperCase() === 'EUR'
      ? '€'
      : String(posCurrency || '').toUpperCase() === 'ALL' ||
          String(posCurrency || '').toUpperCase() === 'LEK'
        ? 'L'
        : String(posCurrency || '€').slice(0, 1);

  return createPortal(
    <div
      ref={dialogRef}
      className="pos-pay-page"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pos-pay-title"
      tabIndex={-1}
    >
      <header className="pos-pay-header">
        <button
          type="button"
          className="pos-pay-back"
          disabled={busy}
          onClick={onClose}
        >
          <IconChevronLeft />
          <span>{t('common.back')}</span>
        </button>
        <div className="ml-auto min-w-0 shrink text-right">
          <h1 id="pos-pay-title" className="pos-pay-title">
            {t('order.payment')}
          </h1>
          <p className="pos-pay-kicker">
            {hasTables ? `${t('common.table')} ${tableLabel}` : saleLabel}
            {hasTables && typeof coversKnown === 'number'
              ? ` · ${t('common.coversWithVal', { val: coversKnown })}`
              : null}
            {addMode === 'seat' && payingSeatName
              ? ` · ${payingSeatName}`
              : null}
          </p>
        </div>
      </header>

      {busy ? (
        <div className="pos-pay-busy" role="status" aria-live="assertive">
          <SpinnerGlyph className="size-6 text-[color:var(--pos-fg-muted)]" />
          <div className="text-sm font-medium">{busyMessage}</div>
          <div className="text-xs text-[color:var(--pos-fg-muted)]">
            {busyDetail}
          </div>
        </div>
      ) : null}

      <div className="pos-pay-body">
        {/* Phone: one column, payment first. Wide (PAY_WIDE_QUERY): the
            bill on the left, the payment and the Pay button on the right,
            instead of a narrow strip in the middle of the screen. */}
        <div className="pos-pay-inner pos-pay-grid">
          <div className="pos-pay-col pos-pay-col--pay space-y-3">
            <section className="pos-pay-hero">
              <div className="text-ui text-[color:var(--pos-fg-muted)]">
                {t('common.total')}
              </div>
              <div className="pos-pay-hero-amount tabular-nums">
                {formatAmount(totalDue)}
              </div>
              <PaymentFxHint
                eurAmount={eurDue}
                eurExchangeRate={eurExchangeRate}
                showRate={isLekCurrency(posCurrency)}
              />
              {totals.total !== totalDue || serviceChargeAmount > 0 ? (
                <div className="pos-pay-hero-breakdown">
                  <span>
                    {t('common.subtotal')} {formatAmount(totals.total)}
                  </span>
                  {serviceChargeCfg.enabled && serviceChargeAmount > 0 ? (
                    <span>
                      {t('common.serviceCharge')} +{' '}
                      {formatAmount(serviceChargeAmount)}
                    </span>
                  ) : null}
                  {discountAmount > 0 ? (
                    <span>
                      {t('common.discount')} −{formatAmount(discountAmount)}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </section>

            {addMode === 'seat' ? (
              <section>
                <div className="pos-pay-label">
                  {t('order.selectGuestsPayment')}
                </div>
                <div className="flex flex-wrap gap-2">
                  {seatPayRows.map((row) => {
                    const active = paySeatId === row.id;
                    return (
                      <button
                        key={row.id}
                        type="button"
                        disabled={row.paid || busy}
                        onClick={() => onPaySeat(row.id)}
                        className={`pos-pay-seat ${
                          row.paid
                            ? 'opacity-40'
                            : active
                              ? 'pos-pay-seat--active'
                              : ''
                        }`}
                      >
                        <span className="truncate font-semibold">
                          {row.label}
                        </span>
                        <span className="tabular-nums text-xs opacity-80">
                          {row.paid
                            ? t('order.seatPaid')
                            : formatAmount(row.gross)}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {remainingSeats > 1 ? (
                  <div className="mt-1.5 text-xs text-[color:var(--pos-fg-muted)]">
                    {t('order.remainingSeats', { count: remainingSeats })}
                  </div>
                ) : null}
              </section>
            ) : null}

            <section>
              <div className="pos-pay-label">{t('order.paymentMethods')}</div>
              <div className="grid grid-cols-3 gap-2">
                <PayMethodTile
                  active={paymentMethod === 'CASH'}
                  label={t('order.cash')}
                  onClick={() => onPaymentMethod('CASH')}
                >
                  <IconCash />
                </PayMethodTile>
                <PayMethodTile
                  active={paymentMethod === 'CARD'}
                  label={t('order.card')}
                  onClick={() => onPaymentMethod('CARD')}
                >
                  <IconCard />
                </PayMethodTile>
                {onSplitCard ? (
                  <PayMethodTile
                    active={paymentMethod === 'MIXED'}
                    label={t('order.cashAndCard')}
                    onClick={() => onPaymentMethod('MIXED')}
                  >
                    <span className="inline-flex items-center gap-0.5">
                      <IconCash />
                      <IconCard />
                    </span>
                  </PayMethodTile>
                ) : null}
              </div>
              {overCashCap && cashLimit ? (
                <div
                  role="alert"
                  data-testid="cash-cap-warning"
                  className="mt-3 rounded-lg border border-danger-line p-3 text-ui"
                >
                  <div className="font-semibold">
                    {t(
                      cashLimit.b2b
                        ? 'order.cashCapOverB2b'
                        : 'order.cashCapOver',
                      {
                        cap: cashLimit.capLek.toLocaleString('en-US'),
                        max: formatAmount(cashLimit.maxCash),
                      },
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button onClick={() => onPaymentMethod('CARD')}>
                      {t('order.cashCapTakeCard')}
                    </Button>
                  </div>
                </div>
              ) : null}
              {paymentMethod === 'MIXED' && onSplitCard ? (
                <div className="mt-3 space-y-1.5">
                  <label className="block text-xs text-[color:var(--pos-fg-muted)]">
                    {t('order.splitCardAmount')}
                    <input
                      className="pos-input mt-1 w-full"
                      inputMode="decimal"
                      value={splitCard}
                      placeholder="0.00"
                      onChange={(e) => onSplitCard(e.target.value)}
                    />
                  </label>
                  <div className="text-ui">
                    {splitCash != null
                      ? t('order.splitCashPart', {
                          amount: formatAmount(splitCash),
                        })
                      : t('order.splitCardInvalid')}
                  </div>
                </div>
              ) : null}
            </section>

            {(paymentMethod === 'CASH' && totalDue > 0) ||
            (paymentMethod === 'MIXED' && splitCash != null) ? (
              <CashChangeCalculator
                key={open ? 'open' : 'closed'}
                onReceived={onCashReceived}
                totalDue={
                  Math.round(
                    ((paymentMethod === 'MIXED' ? splitCash! : totalDue) +
                      (paymentMethod === 'CASH' ||
                      (paymentMethod === 'MIXED' && tipMethod === 'CASH')
                        ? tipAmount
                        : 0)) *
                      100,
                  ) / 100
                }
                posCurrency={posCurrency}
                eurExchangeRate={eurExchangeRate}
                formatAmount={formatAmount}
              />
            ) : null}

            {onTipInput ? (
              <section className="pos-pay-card" data-testid="tip-section">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-ui font-semibold">{t('order.tip')}</div>
                  <div className="flex gap-1.5">
                    {[5, 10, 15].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        className={`pos-pay-chip flex-none px-3 tabular-nums ${tipMode === 'PERCENT' && tipInput === String(pct) ? 'pos-pay-chip--active' : ''}`}
                        onClick={() => {
                          onTipMode?.('PERCENT');
                          onTipInput(String(pct));
                        }}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    className="pos-pay-input"
                    inputMode="decimal"
                    placeholder={tipMode === 'PERCENT' ? '0 %' : '0'}
                    value={tipInput}
                    onChange={(e) => onTipInput(e.target.value)}
                    aria-label={t('order.tip')}
                  />
                  <button
                    type="button"
                    className="pos-pay-chip flex-none px-3"
                    onClick={() =>
                      onTipMode?.(tipMode === 'PERCENT' ? 'AMOUNT' : 'PERCENT')
                    }
                  >
                    {tipMode === 'PERCENT'
                      ? '%'
                      : currencyChipLabel(posCurrency)}
                  </button>
                </div>
                {paymentMethod === 'MIXED' && onTipMethod && tipAmount > 0 ? (
                  <div className="mt-2 flex gap-2 text-xs">
                    {(['CARD', 'CASH'] as const).map((m) => (
                      <Button
                        key={m}
                        variant={tipMethod === m ? 'primary' : 'secondary'}
                        onClick={() => onTipMethod(m)}
                      >
                        {t(
                          m === 'CARD' ? 'order.tipOnCard' : 'order.tipInCash',
                        )}
                      </Button>
                    ))}
                  </div>
                ) : null}
                {tipAmount > 0 ? (
                  <div className="mt-1.5 text-xs text-[color:var(--pos-fg-muted)]">
                    {t('order.tipTotal', {
                      tip: formatAmount(tipAmount),
                      total: formatAmount(
                        Math.round((totalDue + tipAmount) * 100) / 100,
                      ),
                    })}
                  </div>
                ) : null}
              </section>
            ) : null}
          </div>
          <div className="pos-pay-col pos-pay-col--bill space-y-3">
            <div className="pos-pay-label pos-pay-col-title">
              {t('order.ticket')}
            </div>
            <details
              className="pos-pay-card"
              open={itemsOpen}
              onToggle={(e) => setItemsOpen(e.currentTarget.open)}
            >
              <summary className="pos-pay-summary">
                {t('order.billItems', { count: payLines.length })}
                <span className="ml-auto mr-2 font-semibold tabular-nums">
                  {formatAmount(totals.total)}
                </span>
              </summary>
              <div className="mt-2 space-y-1.5">
                {payLines.length === 0 ? (
                  <div className="text-ui text-[color:var(--pos-fg-muted)]">
                    {t('common.noItems')}
                  </div>
                ) : (
                  shownLines.map((l) => (
                    <div
                      key={l.id}
                      className="flex items-start justify-between gap-3 text-ui"
                    >
                      <div className="min-w-0">
                        <div className="truncate">
                          {l.qty}× {l.name}
                        </div>
                        {l.note ? (
                          <div className="truncate text-xs text-[color:var(--pos-fg-muted)]">
                            {l.note}
                          </div>
                        ) : null}
                      </div>
                      <div className="shrink-0 font-medium tabular-nums">
                        {formatAmount(l.qty * l.unitPrice)}
                      </div>
                    </div>
                  ))
                )}
                {shownLines.length > 0 ? (
                  <div className="mt-2 flex items-center justify-between gap-3 border-t border-[var(--pos-border)] pt-2 text-ui font-semibold">
                    <span>{t('common.subtotal')}</span>
                    <span className="tabular-nums">
                      {formatAmount(totals.total)}
                    </span>
                  </div>
                ) : null}
              </div>
            </details>
            {addMode !== 'seat' ? (
              <details className="pos-pay-card">
                <summary className="pos-pay-summary">
                  {t('order.splitBill')}
                </summary>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    {/* Figures only: it takes one payment (busy-service run, #9). */}
                    <div className="text-2xs text-[color:var(--pos-fg-muted)]">
                      {t('order.splitBillInfo')}
                    </div>
                    {split ? (
                      <div className="mt-0.5 text-xs text-[color:var(--pos-fg-muted)]">
                        {split.guests > 1 &&
                        Math.abs(split.lastPerson - split.perPerson) > 0.001
                          ? t('order.perPersonLast', {
                              amount: formatAmount(split.perPerson),
                              last: formatAmount(split.lastPerson),
                            })
                          : t('order.perPerson', {
                              amount: formatAmount(split.perPerson),
                            })}
                        {eurPerPerson != null ? (
                          <span className="pos-pay-fx ml-1">
                            {t('order.inEur', {
                              amount: formatEur(eurPerPerson),
                            })}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      className="pos-pay-stepper"
                      disabled={splitGuestCount <= 1}
                      onClick={() =>
                        onSplitGuestCount(Math.max(1, splitGuestCount - 1))
                      }
                      aria-label="−"
                    >
                      −
                    </button>
                    <div className="min-w-[1.75rem] text-center text-md font-semibold tabular-nums">
                      {splitGuestCount}
                    </div>
                    <button
                      type="button"
                      className="pos-pay-stepper"
                      disabled={splitGuestCount >= 30}
                      onClick={() =>
                        onSplitGuestCount(Math.min(30, splitGuestCount + 1))
                      }
                      aria-label="+"
                    >
                      +
                    </button>
                  </div>
                </div>
              </details>
            ) : null}

            {serviceChargeCfg.enabled ? (
              <label className="pos-pay-card flex cursor-pointer items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-ui font-semibold">
                    {t('common.serviceCharge')}
                  </div>
                  <div className="text-xs text-[color:var(--pos-fg-muted)]">
                    {serviceChargeCfg.mode === 'PERCENT'
                      ? `${serviceChargeCfg.value}%`
                      : formatAmount(serviceChargeCfg.value)}
                  </div>
                </div>
                <input
                  type="checkbox"
                  className="size-5 accent-accent"
                  checked={applyServiceCharge}
                  onChange={(e) => onApplyServiceCharge(e.target.checked)}
                />
              </label>
            ) : null}

            <details
              className="pos-pay-card"
              open={discountOpen}
              onToggle={(e) => setDiscountOpen(e.currentTarget.open)}
            >
              <summary className="pos-pay-summary">
                {t('common.discount')}
                {discountAmount > 0
                  ? ` · −${formatAmount(discountAmount)}`
                  : ''}
              </summary>
              <div className="mt-2">
                <div className="mb-2 flex items-center gap-2">
                  <button
                    type="button"
                    className={`pos-pay-chip flex-none px-3 ${
                      discountType === 'PERCENT' ? 'pos-pay-chip--active' : ''
                    }`}
                    onClick={() => onDiscountType('PERCENT')}
                  >
                    %
                  </button>
                  <button
                    type="button"
                    className={`pos-pay-chip flex-none px-3 ${
                      discountType === 'AMOUNT' ? 'pos-pay-chip--active' : ''
                    }`}
                    onClick={() => onDiscountType('AMOUNT')}
                  >
                    {discountAmountLabel}
                  </button>
                  <input
                    className="pos-pay-input flex-1"
                    placeholder={
                      discountType === 'PERCENT'
                        ? t('order.discountPlaceholderPercent')
                        : discountType === 'AMOUNT'
                          ? t('order.discountPlaceholderAmount')
                          : t('order.discountPlaceholderType')
                    }
                    value={discountValue}
                    disabled={discountType === 'NONE'}
                    onChange={(e) => onDiscountValue(e.target.value)}
                  />
                </div>
                <input
                  className="pos-pay-input"
                  placeholder={t('order.discountReason')}
                  value={discountReason}
                  onChange={(e) => onDiscountReason(e.target.value)}
                />
              </div>
            </details>
          </div>
        </div>
      </div>

      <footer className="pos-pay-footer">
        <div className="pos-pay-inner pos-pay-grid">
          <div className="pos-pay-col pos-pay-col--pay">
            {managerPinHint ? (
              <div className="pos-pay-warn mb-2 text-xs font-medium">
                {t('order.managerPinPayment')}
              </div>
            ) : null}
            <div className="mb-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-ui">
                <IconPrinter />
                <span>{t('order.printReceipt')}</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={printReceipt}
                className={`pos-pay-switch ${printReceipt ? 'pos-pay-switch--on' : ''}`}
                onClick={onTogglePrint}
                aria-label={t('order.togglePrintReceipt')}
              >
                <span aria-hidden className="pos-pay-switch-knob" />
              </button>
            </div>
            {notice}
            <button
              type="button"
              className="pos-pay-confirm"
              disabled={confirmDisabled}
              onClick={onConfirm}
            >
              {busy ? (
                <>
                  <SpinnerGlyph className="size-4" />
                  <span>{busyMessage}</span>
                </>
              ) : (
                <span className="flex flex-col items-center leading-tight">
                  <span>{confirmLabel}</span>
                  {confirmEur != null ? (
                    <span className="text-xs font-medium opacity-90">
                      {formatEur(confirmEur)}
                    </span>
                  ) : null}
                </span>
              )}
            </button>
          </div>
        </div>
      </footer>
    </div>,
    document.body,
  );
}

/**
 * "Customer gave 1000, total 500 → change 500". Display only: nothing typed
 * here is stored or changes the payment. On a Lek till with a euro rate the
 * cashier can also enter euros; the change is still given in Lek.
 */
function CashChangeCalculator({
  totalDue,
  posCurrency,
  eurExchangeRate,
  formatAmount,
  onReceived,
}: {
  totalDue: number;
  posCurrency: string;
  eurExchangeRate: number | null;
  formatAmount: (n: number) => string;
  /** The cash typed, in the till's currency, or null (`@shared/cashTender`). */
  onReceived?: (amount: number | null) => void;
}) {
  const { t } = useTranslation();
  const [raw, setRaw] = useState('');
  const [inEur, setInEur] = useState(false);

  const currency = String(posCurrency || '').toUpperCase();
  const lekTill = currency === 'ALL' || currency === 'LEK';
  const rate =
    lekTill && eurExchangeRate != null && eurExchangeRate > 0
      ? eurExchangeRate
      : null;
  const payInEur = inEur && rate != null;

  const typed = parseCashInput(raw);
  const receivedInTill =
    typed == null ? null : payInEur ? typed * rate! : typed;
  const result = cashChange(totalDue, receivedInTill);
  useEffect(() => {
    onReceived?.(
      receivedInTill == null || !Number.isFinite(receivedInTill)
        ? null
        : Math.round(receivedInTill * 100) / 100,
    );
  }, [receivedInTill, onReceived]);
  // Unmounted (method changed to card): nothing was handed over.
  useEffect(() => () => onReceived?.(null), [onReceived]);
  const dueInInput = payInEur ? totalDue / rate! : totalDue;
  const quick = quickCashAmounts(
    dueInInput,
    payInEur || currency === 'EUR' ? 'EUR' : 'ALL',
  );
  const showAmount = (n: number) => (payInEur ? formatEur(n) : formatAmount(n));

  return (
    <section className="pos-pay-card space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div className="text-ui font-semibold">{t('order.cashReceived')}</div>
        {rate != null ? (
          <div className="flex gap-1.5">
            <button
              type="button"
              className={`pos-pay-chip flex-none px-3 ${!payInEur ? 'pos-pay-chip--active' : ''}`}
              onClick={() => {
                setInEur(false);
                setRaw('');
              }}
            >
              Lek
            </button>
            <button
              type="button"
              className={`pos-pay-chip flex-none px-3 ${payInEur ? 'pos-pay-chip--active' : ''}`}
              onClick={() => {
                setInEur(true);
                setRaw('');
              }}
            >
              €
            </button>
          </div>
        ) : null}
      </div>
      <input
        className="pos-pay-input"
        inputMode="decimal"
        autoComplete="off"
        placeholder={t('order.cashReceivedPlaceholder')}
        value={raw}
        onChange={(e) => setRaw(e.target.value)}
        aria-label={t('order.cashReceived')}
      />
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          className="pos-pay-chip flex-none px-3"
          onClick={() => setRaw(String(Math.round(dueInInput * 100) / 100))}
        >
          {t('order.exactAmount')}
        </button>
        {quick.map((amount) => (
          <button
            key={amount}
            type="button"
            className="pos-pay-chip flex-none px-3 tabular-nums"
            onClick={() => setRaw(String(amount))}
          >
            {showAmount(amount)}
          </button>
        ))}
      </div>
      {result ? (
        result.short > 0 ? (
          <div className="flex items-baseline justify-between gap-3 text-danger">
            <span className="text-ui font-semibold">
              {t('order.cashStillDue')}
            </span>
            <span className="text-xl font-bold tabular-nums">
              {formatAmount(result.short)}
            </span>
          </div>
        ) : (
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-ui font-semibold">
              {t('order.changeDue')}
            </span>
            <span className="text-right">
              <span className="block text-2xl font-bold tabular-nums text-success">
                {formatAmount(result.change)}
              </span>
              {payInEur && result.change > 0 ? (
                <span className="pos-pay-fx block text-xs tabular-nums">
                  {t('order.inEur', {
                    amount: formatEur(result.change / rate!),
                  })}
                </span>
              ) : null}
            </span>
          </div>
        )
      ) : null}
    </section>
  );
}

function PaymentFxHint({
  eurAmount,
  eurExchangeRate,
  showRate = false,
}: {
  eurAmount: number | null;
  eurExchangeRate: number | null;
  showRate?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-0.5">
      {eurAmount != null ? (
        <div className="pos-pay-fx text-sm font-medium tabular-nums">
          {t('order.inEur', { amount: formatEur(eurAmount) })}
        </div>
      ) : showRate ? (
        <div className="text-2xs opacity-50">{t('order.eurRateMissing')}</div>
      ) : null}
      {showRate && eurExchangeRate != null ? (
        <div className="text-2xs opacity-50">
          {t('order.eurRateHint', { rate: String(eurExchangeRate) })}
        </div>
      ) : null}
    </div>
  );
}

function PayMethodTile({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={`pos-pay-method ${active ? 'pos-pay-method--active' : ''}`}
      onClick={onClick}
    >
      <span className="opacity-90">{children}</span>
      <span className="font-semibold">{label}</span>
    </button>
  );
}
