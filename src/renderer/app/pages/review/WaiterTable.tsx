import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReviewDTO } from '@shared/ipc';
import { EmptyState } from '../../../components/ui/Surface';
import { Badge } from '../../../components/ui/Badge';
import { Table, TableFrame, Td, Th } from '../../../components/ui/Table';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';

export type SortKey =
  | 'revenue'
  | 'orders'
  | 'items'
  | 'avgTicket'
  | 'covers'
  | 'hoursWorked'
  | 'revenuePerHour';

export function WaiterTable({
  waiters,
  fmtMoney,
  fmtNum,
  totalRevenue,
}: {
  waiters: ReviewDTO['waiters'];
  fmtMoney: (n: number) => string;
  fmtNum: (n: number) => string;
  totalRevenue: number;
}) {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({
    key: 'revenue',
    desc: true,
  });

  const sorted = useMemo(() => {
    const out = [...waiters];
    out.sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      const dir = sort.desc ? -1 : 1;
      return av === bv ? 0 : av < bv ? -1 * dir : 1 * dir;
    });
    return out;
  }, [waiters, sort]);

  const max = Math.max(1, ...waiters.map((w) => w.revenue));

  if (waiters.length === 0) {
    return <EmptyState compact title={t('adminReview.noWaiterActivity')} />;
  }

  const headerBtn = (key: SortKey, label: string) => (
    <button
      type="button"
      onClick={() =>
        setSort((s) => ({ key, desc: s.key === key ? !s.desc : true }))
      }
      className="inline-flex items-center gap-0.5 hover:text-white"
    >
      {label}
      <span className="opacity-50 text-2xs">
        {sort.key === key ? (sort.desc ? '↓' : '↑') : ''}
      </span>
    </button>
  );

  return (
    <TableFrame>
      <Table className="min-w-[720px]">
        <thead>
          <tr>
            <Th>{t('adminReview.staff')}</Th>
            <Th>{t('adminReview.role')}</Th>
            <Th numeric>{headerBtn('revenue', t('adminReview.revenue'))}</Th>
            <Th numeric>{headerBtn('orders', t('adminReview.orders'))}</Th>
            <Th numeric>{headerBtn('items', t('adminReview.items'))}</Th>
            {hasTables ? (
              <Th numeric>{headerBtn('covers', t('adminReview.covers'))}</Th>
            ) : null}
            <Th numeric>
              {headerBtn('avgTicket', t('adminReview.avgTicket'))}
            </Th>
            <Th numeric>{headerBtn('hoursWorked', t('adminReview.hours'))}</Th>
            <Th numeric>
              {headerBtn('revenuePerHour', t('adminReview.perHour'))}
            </Th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((w) => {
            const share = totalRevenue > 0 ? w.revenue / totalRevenue : 0;
            return (
              <tr key={w.userId}>
                <Td>
                  <div className="flex items-center gap-2">
                    <div className="pos-avatar">{w.name.slice(0, 1)}</div>
                    <div className="min-w-0">
                      <div className="truncate font-medium">{w.name}</div>
                      {!w.active && (
                        <Badge tone="danger">{t('adminReview.inactive')}</Badge>
                      )}
                    </div>
                  </div>
                </Td>
                <Td muted>{w.role}</Td>
                <Td numeric>
                  <div className="flex items-center justify-end gap-2">
                    <div className="h-1.5 w-16 overflow-hidden rounded bg-gray-700">
                      <div
                        className="h-full bg-accent"
                        style={{
                          width: `${Math.min(100, (w.revenue / max) * 100)}%`,
                        }}
                      />
                    </div>
                    <span>{fmtMoney(w.revenue)}</span>
                    <span className="w-10 text-right text-2xs text-gray-500 tabular-nums">
                      {fmtNum(share * 100)}%
                    </span>
                  </div>
                </Td>
                <Td numeric>{fmtNum(w.orders)}</Td>
                <Td numeric>{fmtNum(w.items)}</Td>
                {hasTables ? <Td numeric>{fmtNum(w.covers)}</Td> : null}
                <Td numeric>{fmtMoney(w.avgTicket)}</Td>
                <Td numeric>
                  {w.hoursWorked > 0 ? fmtNum(w.hoursWorked) : '—'}
                </Td>
                <Td numeric>
                  {w.hoursWorked > 0 ? fmtMoney(w.revenuePerHour) : '—'}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </TableFrame>
  );
}
