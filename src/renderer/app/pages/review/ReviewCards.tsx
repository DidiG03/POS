import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDateShort } from '@shared/dateText';
import type { ReviewSummaryDTO } from '@shared/ipc';
import { cn } from '../../../components/ui/cn';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';

// ---------------------------------------------------------------------
// KPI cards
// ---------------------------------------------------------------------

export function fmtPct(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${(v * 100).toFixed(1)}%`;
}

export function deltaFor(
  curr: number,
  prev: number | null | undefined,
): number | null {
  if (prev == null) return null;
  if (prev === 0) {
    if (curr === 0) return 0;
    return null; // undefined growth from a zero base
  }
  return (curr - prev) / Math.abs(prev);
}

export function grossRevenueOf(
  summary: ReviewSummaryDTO | null | undefined,
): number {
  if (!summary) return 0;
  return summary.revenueGross ?? summary.revenueNet + summary.revenueVat;
}

export function KpiCard({
  label,
  value,
  prev,
  delta,
  hint,
  showComparison = false,
}: {
  label: string;
  value: string;
  prev?: string | null;
  delta?: number | null;
  hint?: string;
  showComparison?: boolean;
}) {
  const { t } = useTranslation();
  const dir = delta == null ? 0 : delta > 0 ? 1 : delta < 0 ? -1 : 0;
  const arrow = dir > 0 ? '▲' : dir < 0 ? '▼' : '–';
  const bothZero = delta === 0 && (prev == null || prev === value);
  const quiet =
    value === '—' ||
    value === '0' ||
    /([^\d]|^)0([.,]00)?$/.test(String(value));
  return (
    <div className="admin-metric">
      <div className="admin-metric-label">{label}</div>
      <div className={cn('admin-metric-value', quiet && 'is-quiet')}>
        {value}
      </div>
      {showComparison && !bothZero ? (
        <div className="admin-metric-hint">
          {delta != null ? (
            <span
              className={cn(
                'tabular-nums',
                dir > 0 && 'text-success',
                dir < 0 && 'text-danger',
                dir === 0 && 'text-gray-500',
              )}
            >
              {arrow} {fmtPct(delta)}
            </span>
          ) : (
            <span>{t('adminReview.noComparison')}</span>
          )}
          {prev != null ? (
            <span> {t('adminReview.vsPrevious', { value: prev })}</span>
          ) : null}
        </div>
      ) : null}
      {hint ? <div className="admin-metric-hint">{hint}</div> : null}
    </div>
  );
}

export function MetricGroup({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section>
      <h2 className="admin-kicker mb-3">{title}</h2>
      <div className="admin-metrics">{children}</div>
    </section>
  );
}

export function Panel({
  title,
  actions,
  children,
}: {
  title: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <h2 className="admin-kicker">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function PeriodSummaryCard({
  title,
  summary,
  fmtMoney,
  fmtNum,
}: {
  title: string;
  summary: ReviewSummaryDTO | null | undefined;
  fmtMoney: (n: number) => string;
  fmtNum: (n: number) => string;
}) {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  if (!summary) {
    return (
      <Panel title={title}>
        <p className="text-ui text-gray-500">
          {t('adminReview.periodNotSelected', { title })}
        </p>
      </Panel>
    );
  }
  const rows: { k: string; v: string }[] = [
    {
      k: t('adminReview.summaryRange'),
      v: `${formatDateShort(summary.startIso)} – ${formatDateShort(summary.endIso)}`,
    },
    {
      k: t('adminReview.summaryRevenueGross'),
      v: fmtMoney(grossRevenueOf(summary)),
    },
    { k: t('adminReview.summaryRevenueNet'), v: fmtMoney(summary.revenueNet) },
    { k: t('adminReview.summaryVat'), v: fmtMoney(summary.revenueVat) },
    { k: t('adminReview.summaryOrders'), v: fmtNum(summary.orders) },
    { k: t('adminReview.summaryItemsSold'), v: fmtNum(summary.items) },
    ...(hasTables
      ? [{ k: t('adminReview.summaryCovers'), v: fmtNum(summary.covers) }]
      : []),
    { k: t('adminReview.summaryAvgTicket'), v: fmtMoney(summary.avgTicket) },
    ...(hasTables
      ? [
          {
            k: t('adminReview.summaryAvgSpendPerCover'),
            v:
              summary.covers > 0
                ? fmtMoney(summary.avgSpendPerCover ?? 0)
                : '—',
          },
        ]
      : []),
    {
      k: t('adminReview.summaryAvgItemsPerTicket'),
      v: fmtNum(summary.avgItemsPerTicket),
    },
    ...(hasTables
      ? [
          {
            k: t('adminReview.summaryUniqueTables'),
            v: fmtNum(summary.uniqueTables),
          },
        ]
      : []),
    {
      k: t(
        hasTables
          ? 'adminReview.summaryWaitersWithSales'
          : 'adminReview.summaryCashiersWithSales',
      ),
      v: fmtNum(summary.uniqueWaiters),
    },
    {
      k: t('adminReview.summaryVoidedTickets'),
      v: fmtNum(summary.voidedTickets),
    },
  ];
  return (
    <Panel title={title}>
      <dl className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
        {rows.map((r) => (
          <div
            key={r.k}
            className="flex items-baseline justify-between gap-3 border-b border-white/6 py-2 text-ui"
          >
            <dt className="text-gray-400">{r.k}</dt>
            <dd className="tabular-nums text-gray-100">{r.v}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
