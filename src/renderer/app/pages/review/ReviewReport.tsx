import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReviewDTO } from '@shared/ipc';
import {
  HEATMAP_DAYS_MON_FIRST,
  heatmapHasOrders,
} from '@shared/reviewHeatmap';
import { cn } from '../../../components/ui/cn';
import { EmptyState } from '../../../components/ui/Surface';
import { Table, TableFrame, Td, Th } from '../../../components/ui/Table';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';
import {
  formatMoneyCompact,
  formatNumberMaxDecimals,
} from '../../../utils/format';
import { OrdersByTimeChart, OrdersByTimeLegend } from '../OrdersByTimeChart';
import {
  deltaFor,
  grossRevenueOf,
  KpiCard,
  MetricGroup,
  Panel,
  PeriodSummaryCard,
} from './ReviewCards';
import {
  BarChart,
  Legend,
  LineChart,
  LineSeries,
  RankChart,
  ShareBar,
} from './ReviewCharts';
import { WaiterTable } from './WaiterTable';

/** Align current vs compare on calendar time when ranges overlap, else overlay by period offset. */
function alignReviewChart(
  current: Array<{ label: string; bucketIso: string }>,
  compare: Array<{ label: string; bucketIso: string }> | null | undefined,
): {
  labels: { x: number; label: string }[];
  currentX: number[];
  compareX: number[];
} {
  const cur = current || [];
  const cmp = compare || [];
  if (cmp.length === 0) {
    return {
      labels: cur.map((p, i) => ({ x: i, label: p.label })),
      currentX: cur.map((_, i) => i),
      compareX: [],
    };
  }
  const c0 = Date.parse(cur[0]?.bucketIso || '');
  const c1 = Date.parse(cur[cur.length - 1]?.bucketIso || '');
  const p0 = Date.parse(cmp[0]?.bucketIso || '');
  const p1 = Date.parse(cmp[cmp.length - 1]?.bucketIso || '');
  const overlap =
    Number.isFinite(c0) &&
    Number.isFinite(c1) &&
    Number.isFinite(p0) &&
    Number.isFinite(p1) &&
    c0 <= p1 &&
    p0 <= c1;
  if (overlap) {
    const byIso = new Map<string, string>();
    for (const p of cmp) byIso.set(p.bucketIso, p.label);
    for (const p of cur) byIso.set(p.bucketIso, p.label);
    const isos = [...byIso.keys()].sort(
      (a, b) => Date.parse(a) - Date.parse(b),
    );
    const index = new Map(isos.map((iso, i) => [iso, i]));
    return {
      labels: isos.map((iso, i) => ({
        x: i,
        label: byIso.get(iso) || iso,
      })),
      currentX: cur.map((p) => index.get(p.bucketIso) ?? 0),
      compareX: cmp.map((p) => index.get(p.bucketIso) ?? 0),
    };
  }
  const n = Math.max(cur.length - 1, 1);
  return {
    labels: cur.map((p, i) => ({ x: i, label: p.label })),
    currentX: cur.map((_, i) => i),
    compareX: cmp.map((_, i) =>
      cmp.length <= 1 ? 0 : (i * n) / Math.max(1, cmp.length - 1),
    ),
  };
}

/**
 * The figures and charts of one period. Drawn only once the till has
 * answered: a sum still being read must not look like a sum of zero.
 */
export function ReviewReport({
  data,
  currency,
  compareEnabled,
  outdated,
}: {
  data: ReviewDTO;
  currency: string;
  compareEnabled: boolean;
  /** Another period is being read; these are still the figures before it. */
  outdated: boolean;
}) {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);

  const fmtMoney = useMemo(
    () => (n: number) => formatMoneyCompact(currency, n),
    [currency],
  );
  const fmtNum = useMemo(
    () => (n: number) => formatNumberMaxDecimals(n, 1),
    [],
  );

  const summary = data.current;
  const compare = data.compare ?? null;
  const series = data.series;
  const currentGross = grossRevenueOf(summary);
  const compareGross = grossRevenueOf(compare);

  const aligned = useMemo(
    () => alignReviewChart(series?.current || [], series?.compare),
    [series],
  );

  const chartLabels = aligned.labels;

  const weekdayNames = useMemo(
    () => [
      t('adminReview.weekdaySun'),
      t('adminReview.weekdayMon'),
      t('adminReview.weekdayTue'),
      t('adminReview.weekdayWed'),
      t('adminReview.weekdayThu'),
      t('adminReview.weekdayFri'),
      t('adminReview.weekdaySat'),
    ],
    [t],
  );

  const chartSeries = useMemo<LineSeries[]>(() => {
    if (!series) return [];
    const cur = series.current || [];
    const out: LineSeries[] = [
      {
        label: t('adminReview.current'),
        color: '#60a5fa',
        points: cur.map((p, i) => ({
          x: aligned.currentX[i] ?? i,
          y: p.revenue,
          tooltip: t('adminReview.chartTooltip', {
            label: p.label,
            revenue: fmtMoney(p.revenue),
            orders: fmtNum(p.orders),
          }),
        })),
      },
    ];
    if (series.compare) {
      out.push({
        label: t('adminReview.compareSeries'),
        color: '#f59e0b',
        points: series.compare.map((p, i) => ({
          x: aligned.compareX[i] ?? i,
          y: p.revenue,
          tooltip: t('adminReview.chartTooltip', {
            label: p.label,
            revenue: fmtMoney(p.revenue),
            orders: fmtNum(p.orders),
          }),
        })),
      });
    }
    return out;
  }, [series, aligned, fmtMoney, fmtNum, t]);

  const hourlyBars = useMemo(
    () =>
      (data.hourly || []).map((h) => ({
        label: String(h.hour).padStart(2, '0'),
        value: h.revenue,
        tooltip: t('adminReview.hourlyTooltip', {
          hour: String(h.hour).padStart(2, '0'),
          revenue: fmtMoney(h.revenue),
          orders: fmtNum(h.orders),
        }),
      })),
    [data.hourly, fmtMoney, fmtNum, t],
  );

  const weekdayBars = useMemo(() => {
    const byDay = new Map(
      (data.weekday || []).map((w) => [Number(w.dayOfWeek), w]),
    );
    return HEATMAP_DAYS_MON_FIRST.map((dayOfWeek) => {
      const w = byDay.get(dayOfWeek);
      const day = weekdayNames[dayOfWeek] || String(dayOfWeek);
      return {
        label: day,
        value: Number(w?.revenue || 0),
        tooltip: t('adminReview.weekdayTooltip', {
          day,
          revenue: fmtMoney(Number(w?.revenue || 0)),
          orders: fmtNum(Number(w?.orders || 0)),
        }),
      };
    });
  }, [data.weekday, fmtMoney, fmtNum, t, weekdayNames]);

  const methodLabel = (method: string) => {
    if (method === 'CASH') return t('adminReview.methodCash');
    if (method === 'CARD') return t('adminReview.methodCard');
    return t('adminReview.methodMixed');
  };

  const methodSlices = useMemo(() => {
    const colors: Record<string, string> = {
      CASH: '#34d399',
      CARD: '#60a5fa',
      MIXED: '#f59e0b',
    };
    return (data.byMethod || [])
      .filter((m) => m.method !== 'MIXED' || m.revenue > 0 || m.orders > 0)
      .map((m) => ({
        id: m.method,
        label: methodLabel(m.method),
        value: m.revenue,
        color: colors[m.method] || '#94a3b8',
      }));
  }, [data.byMethod, t]);

  const categoryRows = useMemo(
    () =>
      (data.byCategory || []).slice(0, 8).map((c) => ({
        label: c.name || t('adminReview.uncategorized'),
        value: c.revenue,
        hint: t('adminReview.categoryTooltip', {
          name: c.name || t('adminReview.uncategorized'),
          revenue: fmtMoney(c.revenue),
          qty: fmtNum(c.qty),
        }),
      })),
    [data.byCategory, fmtMoney, fmtNum, t],
  );

  const areaRows = useMemo(
    () =>
      (data.byArea || []).map((a) => ({
        label: a.name || t('adminReview.uncategorized'),
        value: a.revenue,
        hint: t('adminReview.areaTooltip', {
          name: a.name || t('adminReview.uncategorized'),
          revenue: fmtMoney(a.revenue),
          orders: fmtNum(a.orders),
        }),
      })),
    [data.byArea, fmtMoney, fmtNum, t],
  );

  const ticketSizeBars = useMemo(
    () =>
      (data.ticketSizes || []).map((b) => ({
        label:
          b.max == null
            ? t('adminReview.ticketSizePlus', {
                min: fmtNum(b.min),
              })
            : t('adminReview.ticketSizeFromTo', {
                min: fmtNum(b.min),
                max: fmtNum(b.max),
              }),
        value: b.orders,
        tooltip: t('adminReview.ticketSizeTooltip', {
          orders: fmtNum(b.orders),
          revenue: fmtMoney(b.revenue),
        }),
      })),
    [data.ticketSizes, fmtMoney, fmtNum, t],
  );

  const chartHasData = chartSeries.some((s) => s.points.some((p) => p.y > 0));
  const hourlyHasData = hourlyBars.some((b) => b.value > 0);
  const weekdayHasData = weekdayBars.some((b) => b.value > 0);
  const heatmapReady = heatmapHasOrders(data.heatmap);
  const methodHasData = methodSlices.some((s) => s.value > 0);
  const categoryHasData = categoryRows.some((r) => r.value > 0);
  const ticketSizeHasData = ticketSizeBars.some((b) => b.value > 0);
  const areaHasData = areaRows.length > 1;

  return (
    <div
      className={cn('admin-page', outdated && 'opacity-40')}
      aria-busy={outdated}
    >
      <MetricGroup title={t('adminReview.groupSales')}>
        <KpiCard
          label={t('adminReview.revenueGross')}
          value={fmtMoney(currentGross)}
          showComparison={compareEnabled}
          prev={compare ? fmtMoney(compareGross) : null}
          delta={deltaFor(currentGross, compare ? compareGross : null)}
        />
        <KpiCard
          label={t('adminReview.revenueNet')}
          value={fmtMoney(summary.revenueNet)}
          showComparison={compareEnabled}
          prev={compare ? fmtMoney(compare.revenueNet) : null}
          delta={deltaFor(summary.revenueNet, compare?.revenueNet)}
        />
        <KpiCard
          label={t('adminReview.vat')}
          value={fmtMoney(summary.revenueVat)}
          showComparison={compareEnabled}
          prev={compare ? fmtMoney(compare.revenueVat) : null}
          delta={deltaFor(summary.revenueVat, compare?.revenueVat)}
        />
      </MetricGroup>

      <MetricGroup title={t('adminReview.groupActivity')}>
        <KpiCard
          label={t('adminReview.orders')}
          value={fmtNum(summary.orders)}
          showComparison={compareEnabled}
          prev={compare ? fmtNum(compare.orders) : null}
          delta={deltaFor(summary.orders, compare?.orders)}
          hint={t('adminReview.ordersHint')}
        />
        <KpiCard
          label={t('adminReview.itemsSold')}
          value={fmtNum(summary.items)}
          showComparison={compareEnabled}
          prev={compare ? fmtNum(compare.items) : null}
          delta={deltaFor(summary.items, compare?.items)}
        />
        <KpiCard
          label={t('adminReview.avgTicket')}
          value={fmtMoney(summary.avgTicket)}
          showComparison={compareEnabled}
          prev={compare ? fmtMoney(compare.avgTicket) : null}
          delta={deltaFor(summary.avgTicket, compare?.avgTicket)}
        />
        {hasTables ? (
          <KpiCard
            label={t('adminReview.avgSpendPerCover')}
            value={
              summary.covers > 0 ? fmtMoney(summary.avgSpendPerCover ?? 0) : '—'
            }
            showComparison={compareEnabled && (compare?.covers ?? 0) > 0}
            prev={
              (compare?.covers ?? 0) > 0
                ? fmtMoney(compare?.avgSpendPerCover ?? 0)
                : null
            }
            delta={deltaFor(
              summary.avgSpendPerCover ?? 0,
              (compare?.covers ?? 0) > 0 ? compare?.avgSpendPerCover : null,
            )}
            hint={t('adminReview.avgSpendPerCoverHint')}
          />
        ) : null}
      </MetricGroup>

      <MetricGroup
        title={t(
          hasTables
            ? 'adminReview.groupGuestsControl'
            : 'adminReview.groupControl',
        )}
      >
        {hasTables ? (
          <KpiCard
            label={t('adminReview.covers')}
            value={fmtNum(summary.covers)}
            showComparison={compareEnabled}
            prev={compare ? fmtNum(compare.covers) : null}
            delta={deltaFor(summary.covers, compare?.covers)}
            hint={t('adminReview.coversHint')}
          />
        ) : null}
        <KpiCard
          label={t('adminReview.avgItemsPerTicket')}
          value={fmtNum(summary.avgItemsPerTicket)}
          showComparison={compareEnabled}
          prev={compare ? fmtNum(compare.avgItemsPerTicket) : null}
          delta={deltaFor(
            summary.avgItemsPerTicket,
            compare?.avgItemsPerTicket,
          )}
        />
        <KpiCard
          label={t('adminReview.voidedTickets')}
          value={fmtNum(summary.voidedTickets)}
          showComparison={compareEnabled}
          prev={compare ? fmtNum(compare.voidedTickets) : null}
          delta={deltaFor(summary.voidedTickets, compare?.voidedTickets)}
        />
      </MetricGroup>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Panel
          title={t('adminReview.revenueOverTime')}
          actions={
            chartHasData ? (
              <Legend
                items={[
                  { label: t('adminReview.current'), color: '#60a5fa' },
                  ...(series?.compare
                    ? [
                        {
                          label: t('adminReview.compareSeries'),
                          color: '#f59e0b',
                        },
                      ]
                    : []),
                ]}
              />
            ) : null
          }
        >
          {chartHasData ? (
            <LineChart
              series={chartSeries}
              xLabels={chartLabels}
              height={260}
              yLabel={t('adminReview.revenueAxisGross', { currency })}
            />
          ) : (
            <EmptyState
              compact
              title={t('adminReview.emptyChart')}
              description={t('adminReview.emptyChartHint')}
            />
          )}
        </Panel>

        <Panel
          title={t('adminReview.ordersByTime')}
          actions={<OrdersByTimeLegend cells={data.heatmap} />}
        >
          {heatmapReady ? (
            <OrdersByTimeChart
              cells={data.heatmap}
              weekdayNames={weekdayNames}
              fmtMoney={fmtMoney}
            />
          ) : (
            <EmptyState
              compact
              title={t('adminReview.emptyChart')}
              description={t('adminReview.emptyChartHint')}
            />
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title={t('adminReview.salesByHour')}>
          {hourlyHasData ? (
            <BarChart data={hourlyBars} height={180} format={fmtMoney} />
          ) : (
            <EmptyState compact title={t('adminReview.emptyChart')} />
          )}
        </Panel>

        <Panel title={t('adminReview.salesByWeekday')}>
          {weekdayHasData ? (
            <BarChart
              data={weekdayBars}
              height={180}
              format={fmtMoney}
              color="#a78bfa"
            />
          ) : (
            <EmptyState compact title={t('adminReview.emptyChart')} />
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2">
        <Panel title={t('adminReview.topItemsTitleGross')}>
          {data.topItems?.length ? (
            <TableFrame>
              <Table>
                <thead>
                  <tr>
                    <Th>{t('adminReview.item')}</Th>
                    <Th numeric>{t('adminReview.qty')}</Th>
                    <Th numeric>{t('adminReview.revenue')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.topItems.map((it) => (
                    <tr key={it.name}>
                      <Td>
                        <span className="block max-w-[240px] truncate">
                          {it.name}
                        </span>
                      </Td>
                      <Td numeric>{fmtNum(it.qty)}</Td>
                      <Td numeric>{fmtMoney(it.revenue)}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </TableFrame>
          ) : (
            <EmptyState compact title={t('adminReview.noItemsSold')} />
          )}
        </Panel>

        <Panel
          title={t('adminReview.salesByCategory')}
          actions={
            <span className="text-xs text-gray-500">
              {t('adminReview.categoryHint')}
            </span>
          }
        >
          {categoryHasData ? (
            <RankChart rows={categoryRows} format={fmtMoney} />
          ) : (
            <EmptyState compact title={t('adminReview.emptyChart')} />
          )}
        </Panel>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title={t('adminReview.paymentMix')}>
          {methodHasData ? (
            <ShareBar slices={methodSlices} format={fmtMoney} />
          ) : (
            <EmptyState compact title={t('adminReview.emptyChart')} />
          )}
        </Panel>
        <Panel title={t('adminReview.ticketSize')}>
          {ticketSizeHasData ? (
            <BarChart
              data={ticketSizeBars}
              height={160}
              format={fmtNum}
              color="#fbbf24"
            />
          ) : (
            <EmptyState compact title={t('adminReview.emptyChart')} />
          )}
        </Panel>
        {areaHasData ? (
          <Panel title={t('adminReview.salesByArea')}>
            <RankChart rows={areaRows} format={fmtMoney} color="#a78bfa" />
          </Panel>
        ) : null}
      </div>

      <Panel
        title={t('adminReview.waiterPerformance')}
        actions={
          <span className="text-xs text-gray-500">
            {t('adminReview.staffWithSales', {
              count: data.waiters?.length ?? 0,
            })}
          </span>
        }
      >
        <WaiterTable
          waiters={data.waiters || []}
          fmtMoney={fmtMoney}
          fmtNum={fmtNum}
          totalRevenue={currentGross}
        />
      </Panel>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <PeriodSummaryCard
          title={t('adminReview.currentPeriod')}
          summary={summary}
          fmtMoney={fmtMoney}
          fmtNum={fmtNum}
        />
        {compareEnabled && (
          <PeriodSummaryCard
            title={t('adminReview.comparePeriod')}
            summary={compare}
            fmtMoney={fmtMoney}
            fmtNum={fmtNum}
          />
        )}
      </div>
    </div>
  );
}
