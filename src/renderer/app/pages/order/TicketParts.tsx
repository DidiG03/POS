import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { sumTicketLinesNetVat } from '@shared/ticketRevenue';
import { roundMoney } from '@shared/pricing';
import { formatMoney as formatPosMoney } from '@shared/paymentDisplay';
import { useTranslation } from 'react-i18next';
import { formatTableTimer } from '@shared/tableState';
import { IconClock } from '../../../components/icons';
import { Sheet } from '../../../components/ui/Modal';

export function TicketFrame({
  sheet,
  title,
  onClose,
  className,
  children,
}: {
  sheet: boolean;
  title: string;
  onClose: () => void;
  className: string;
  children: ReactNode;
}) {
  if (sheet) {
    return (
      <Sheet
        open
        title={title}
        onClose={onClose}
        bodyClassName="pos-sheet-ticket !max-h-[92dvh] !px-4"
      >
        <div className={className}>{children}</div>
      </Sheet>
    );
  }
  return <div className={className}>{children}</div>;
}

export function formatElapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (hh > 0) {
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  }
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/**
 * How long the table has been open, the way the floor plan says it
 * ("2h46"), with a clock icon. A ticking "18:36:28" in monospace read as
 * the time of day.
 */
export function OpenTableElapsed({ openedAtMs }: { openedAtMs: number }) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  const minutes = Math.max(0, Math.floor((nowMs - openedAtMs) / 60_000));
  return (
    <span className="inline-flex items-center gap-1 text-ui font-medium tabular-nums text-[color:var(--pos-fg-muted)]">
      <IconClock className="size-3.5 shrink-0" />
      {formatTableTimer(minutes)}
    </span>
  );
}

export function TicketTotals({
  totals,
  vatEnabled,
  serviceChargeCfg,
  applyServiceCharge,
  serviceChargeAmount,
  posCurrency,
}: {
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
}) {
  const { t } = useTranslation();
  const formatAmount = useCallback(
    (n: number) => formatPosMoney(n, posCurrency),
    [posCurrency],
  );
  const totalWithService = Math.max(
    0,
    Number(totals.total || 0) + Number(serviceChargeAmount || 0),
  );
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-ui text-[color:var(--pos-fg-muted)]">
          {t('common.total')}
        </span>
        <span className="text-xl font-bold leading-none tabular-nums">
          {formatAmount(totalWithService)}
        </span>
      </div>
      {vatEnabled ? (
        <div className="flex justify-between text-2xs leading-snug opacity-70">
          <span>{t('common.vat')}</span>
          <span> {formatAmount(totals.vat)}</span>
        </div>
      ) : (
        <div className="flex justify-between text-2xs leading-snug opacity-70">
          <span>{t('common.vat')}</span>
          <span>{t('common.vatDisabled')}</span>
        </div>
      )}
      {serviceChargeCfg.enabled && (
        <div className="flex justify-between">
          <span>{t('common.serviceCharge')}</span>
          {applyServiceCharge ? (
            <span> {formatAmount(serviceChargeAmount)}</span>
          ) : (
            <span className="opacity-70">{t('common.removed')}</span>
          )}
        </div>
      )}
    </>
  );
}

/**
 * Display totals for the open ticket.
 *
 * Delegates to the shared helpers so the cashier's figures are produced
 * by the same code the host uses to recompute the payment. These are
 * still a display value — `tickets:print` recomputes authoritatively —
 * but keeping one implementation means the two agree.
 */
export function computeTotals(
  lines: Array<{ unitPrice: number; qty: number; vatRate: number }>,
  vatEnabled = true,
  defaultVatRate = 0,
) {
  const { net, vat } = sumTicketLinesNetVat(lines, vatEnabled, defaultVatRate);
  // Round the gross once, as the host does. Rounding net and VAT apart
  // and adding them put the total a cent over the charge (€0.15 → €0.16
  // at 20%), and the host flagged each such payment to every admin.
  const total = roundMoney(net + vat);
  const vatAmount = roundMoney(vat);
  return { subtotal: roundMoney(total - vatAmount), vat: vatAmount, total };
}
