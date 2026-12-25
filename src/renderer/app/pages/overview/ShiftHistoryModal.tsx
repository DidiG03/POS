import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { formatDateTimeShort } from '@shared/dateText';
import { LoadFailed } from '../../../components/LoadFailed';
import { PageSpinner } from '../../../components/PageSpinner';
import { Badge } from '../../../components/ui/Badge';
import { SearchInput, Select } from '../../../components/ui/Field';
import { Modal } from '../../../components/ui/Modal';
import { Segmented } from '../../../components/ui/Segmented';
import { EmptyState } from '../../../components/ui/Surface';
import { errorMessage } from '../../../utils/errorMessage';
import {
  SHIFT_RANGES,
  shiftRangeIso,
  summarizeShiftsByStaff,
  type ShiftRange,
  type StaffShiftSummary,
} from './shiftHistory';
import { formatShiftDuration, type AdminShift } from './staffTypes';

const RELOAD_MS = 15_000;

const RANGE_LABEL: Record<ShiftRange, string> = {
  TODAY: 'adminOverview.today',
  YESTERDAY: 'adminOverview.yesterday',
  WEEK: 'adminOverview.week',
  MONTH: 'adminOverview.month',
  ALL: 'adminOverview.allTime',
};

/**
 * Who worked when. Holds its own list: it used to share one with the
 * overview behind it, which then said that nobody was on shift after
 * "Yesterday" had been looked at here.
 */
export function ShiftHistoryModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [shifts, setShifts] = useState<AdminShift[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<ShiftRange>('TODAY');
  const [view, setView] = useState<'SHIFTS' | 'STAFF'>('SHIFTS');
  const [filter, setFilter] = useState<'OPEN' | 'CLOSED' | 'ALL'>('ALL');
  const [query, setQuery] = useState('');

  // Only the newest request may fill the list: a slow answer for the period
  // chosen before would show its shifts under this one.
  const loadGen = useRef(0);
  const load = useCallback(async () => {
    const gen = ++loadGen.current;
    try {
      const list = await window.api.admin.listShifts(
        shiftRangeIso(range, new Date()),
      );
      if (gen !== loadGen.current) return;
      setShifts(list);
      setError(null);
    } catch (e) {
      if (gen !== loadGen.current) return;
      setError(errorMessage(e, t('adminOverview.shiftsLoadFailed')));
    }
  }, [range, t]);

  useEffect(() => {
    setShifts(null);
    setError(null);
    void load();
    const timer = window.setInterval(() => void load(), RELOAD_MS);
    return () => {
      loadGen.current += 1;
      window.clearInterval(timer);
    };
  }, [load]);

  const openCount = shifts?.filter((s) => s.isOpen).length ?? 0;
  const q = query.trim().toLowerCase();
  const rows = useMemo(
    () =>
      (shifts ?? [])
        .filter((s) => filter === 'ALL' || s.isOpen === (filter === 'OPEN'))
        .filter(
          (s) =>
            !q ||
            s.userName.toLowerCase().includes(q) ||
            String(s.userId).includes(q) ||
            String(s.id).includes(q),
        )
        .sort((a, b) => b.openedAt.localeCompare(a.openedAt)),
    [shifts, filter, q],
  );
  const staffRows = useMemo(
    () =>
      summarizeShiftsByStaff(shifts ?? []).filter(
        (r) =>
          !q ||
          r.userName.toLowerCase().includes(q) ||
          String(r.userId).includes(q),
      ),
    [shifts, q],
  );

  let body: ReactNode;
  if (shifts) {
    body =
      view === 'SHIFTS' ? (
        <ShiftsTable rows={rows} />
      ) : (
        <StaffTable
          rows={staffRows}
          onPick={(name) => {
            setView('SHIFTS');
            setFilter('ALL');
            setQuery(name);
          }}
        />
      );
  } else if (error) {
    body = <LoadFailed message={error} onRetry={() => void load()} />;
  } else {
    body = <PageSpinner variant="quiet" message={t('common.loading')} />;
  }

  return (
    <Modal
      open
      flush
      size="full"
      onClose={onClose}
      title={t('adminOverview.shiftHistory')}
      description={
        shifts
          ? t('adminOverview.shiftTotals', {
              total: shifts.length,
              open: openCount,
              closed: shifts.length - openCount,
            })
          : undefined
      }
    >
      <div className="flex shrink-0 flex-col gap-2 border-b border-white/7 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: 'SHIFTS', label: t('adminOverview.shifts') },
              { value: 'STAFF', label: t('adminOverview.byStaff') },
            ]}
          />
          <Select
            className="w-auto"
            value={range}
            onChange={(e) => setRange(e.target.value as ShiftRange)}
          >
            {SHIFT_RANGES.map((r) => (
              <option key={r} value={r}>
                {t(RANGE_LABEL[r])}
              </option>
            ))}
          </Select>
          {view === 'SHIFTS' ? (
            <Segmented
              size="sm"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'OPEN', label: t('adminOverview.open') },
                { value: 'CLOSED', label: t('adminOverview.closed') },
                { value: 'ALL', label: t('adminOverview.all') },
              ]}
            />
          ) : null}
          <div className="min-w-[200px] flex-1">
            <SearchInput
              value={query}
              onValueChange={setQuery}
              placeholder={t('adminOverview.searchShifts')}
            />
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        {shifts && error ? (
          <div role="alert" className="mb-3 text-ui text-warning">
            {error}
          </div>
        ) : null}
        {body}
      </div>
    </Modal>
  );
}

function HistoryTable({
  head,
  empty,
  children,
  footer,
}: {
  head: ReactNode;
  empty: boolean;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <div className="max-h-[70vh] overflow-auto rounded border border-gray-800">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-gray-900 text-left">
          <tr className="opacity-70">{head}</tr>
        </thead>
        <tbody>
          {empty ? (
            <tr className="border-t border-gray-800">
              <td colSpan={6}>
                <EmptyState compact title={t('adminOverview.noShiftsFound')} />
              </td>
            </tr>
          ) : (
            children
          )}
        </tbody>
      </table>
      {footer}
    </div>
  );
}

function StaffCell({ userId, name }: { userId: number; name: string }) {
  const { t } = useTranslation();
  return (
    <td className="px-3 py-2">
      <div className="font-medium">{name}</div>
      <div className="text-xs opacity-70">
        {t('adminOverview.userNumber', { id: userId })}
      </div>
    </td>
  );
}

function ShiftsTable({ rows }: { rows: AdminShift[] }) {
  const { t } = useTranslation();
  return (
    <HistoryTable
      empty={rows.length === 0}
      head={
        <>
          <th className="px-3 py-2">{t('adminOverview.colStatus')}</th>
          <th className="px-3 py-2">{t('adminOverview.colStaff')}</th>
          <th className="px-3 py-2">{t('adminOverview.colOpened')}</th>
          <th className="px-3 py-2">{t('adminOverview.colClosed')}</th>
          <th className="px-3 py-2 text-right">
            {t('adminOverview.colHours')}
          </th>
          <th className="px-3 py-2 text-right">
            {t('adminOverview.colShiftId')}
          </th>
        </>
      }
    >
      {rows.map((s) => (
        <tr key={s.id} className="border-t border-gray-800">
          <td className="px-3 py-2">
            <Badge tone={s.isOpen ? 'accent' : 'neutral'} dot>
              {s.isOpen
                ? t('adminOverview.shiftOpen')
                : t('adminOverview.shiftClosed')}
            </Badge>
          </td>
          <StaffCell userId={s.userId} name={s.userName} />
          <td className="px-3 py-2 opacity-90">
            {formatDateTimeShort(s.openedAt)}
          </td>
          <td className="px-3 py-2 opacity-90">
            {formatDateTimeShort(s.closedAt) || '—'}
          </td>
          <td className="px-3 py-2 text-right tabular-nums">
            {formatShiftDuration(s.durationHours, t)}
          </td>
          <td className="px-3 py-2 text-right font-mono opacity-80">{s.id}</td>
        </tr>
      ))}
    </HistoryTable>
  );
}

function StaffTable({
  rows,
  onPick,
}: {
  rows: StaffShiftSummary[];
  onPick: (name: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <HistoryTable
      empty={rows.length === 0}
      head={
        <>
          <th className="px-3 py-2">{t('adminOverview.colStaff')}</th>
          <th className="px-3 py-2 text-right">{t('adminOverview.open')}</th>
          <th className="px-3 py-2 text-right">{t('adminOverview.closed')}</th>
          <th className="px-3 py-2">{t('adminOverview.colLastOpened')}</th>
          <th className="px-3 py-2">{t('adminOverview.colLastClosed')}</th>
          <th className="px-3 py-2 text-right">
            {t('adminOverview.colTotalHours')}
          </th>
        </>
      }
      footer={
        <div className="border-t border-white/7 px-3 py-2 text-xs text-gray-500">
          {t('adminOverview.staffRowTip')}
        </div>
      }
    >
      {rows.map((r) => (
        <tr
          key={r.userId}
          className="cursor-pointer border-t border-gray-800 hover:bg-gray-800/40"
          onClick={() => onPick(r.userName || String(r.userId))}
        >
          <StaffCell userId={r.userId} name={r.userName} />
          <td className="px-3 py-2 text-right font-mono">{r.openCount}</td>
          <td className="px-3 py-2 text-right font-mono">{r.closedCount}</td>
          <td className="px-3 py-2 opacity-90">
            {formatDateTimeShort(r.lastOpenedAt) || '—'}
          </td>
          <td className="px-3 py-2 opacity-90">
            {formatDateTimeShort(r.lastClosedAt) || '—'}
          </td>
          <td className="px-3 py-2 text-right tabular-nums">
            {formatShiftDuration(r.totalHours, t)}
          </td>
        </tr>
      ))}
    </HistoryTable>
  );
}
