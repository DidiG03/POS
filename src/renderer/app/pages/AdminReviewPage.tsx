import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ReviewDTO,
  ReviewGranularity,
  ReviewRangeInput,
} from '@shared/ipc';
import { LoadFailed } from '../../components/LoadFailed';
import { PageSpinner } from '../../components/PageSpinner';
import { cn } from '../../components/ui/cn';
import { Field, Input, Select, Switch } from '../../components/ui/Field';
import { addMonths, addYears } from '../../utils/calendarMath';
import { errorMessage } from '../../utils/errorMessage';
import { reportAppError } from '../../utils/reportAppError';
import {
  startOfDay,
  endOfDay,
  startOfMonth,
  endOfMonth,
  startOfYear,
  endOfYear,
  previousMonthToSameElapsedDay,
  previousYearToSameElapsedDay,
  addDays,
  toIsoDate,
  fromIsoDate,
  PresetId,
  Preset,
  presetLabel,
} from './review/reviewPeriods';
import { ReviewReport } from './review/ReviewReport';

const PRESETS: Preset[] = [
  {
    id: 'today',
    current: () => ({
      start: startOfDay(new Date()),
      end: endOfDay(new Date()),
    }),
    compare: () => {
      const y = addDays(new Date(), -1);
      return { start: startOfDay(y), end: endOfDay(y) };
    },
    granularity: 'day',
  },
  {
    id: 'yesterday',
    current: () => {
      const y = addDays(new Date(), -1);
      return { start: startOfDay(y), end: endOfDay(y) };
    },
    compare: () => {
      const d = addDays(new Date(), -2);
      return { start: startOfDay(d), end: endOfDay(d) };
    },
    granularity: 'day',
  },
  {
    id: 'last7',
    current: () => ({
      start: startOfDay(addDays(new Date(), -6)),
      end: endOfDay(new Date()),
    }),
    compare: () => ({
      start: startOfDay(addDays(new Date(), -13)),
      end: endOfDay(addDays(new Date(), -7)),
    }),
    granularity: 'day',
  },
  {
    id: 'last30',
    current: () => ({
      start: startOfDay(addDays(new Date(), -29)),
      end: endOfDay(new Date()),
    }),
    compare: () => ({
      start: startOfDay(addDays(new Date(), -59)),
      end: endOfDay(addDays(new Date(), -30)),
    }),
    granularity: 'day',
  },
  {
    id: 'thisMonth',
    current: () => ({
      start: startOfMonth(new Date()),
      end: endOfDay(new Date()),
    }),
    compare: () => {
      return previousMonthToSameElapsedDay(new Date());
    },
    granularity: 'day',
  },
  {
    id: 'lastMonth',
    current: () => {
      const prev = addMonths(new Date(), -1);
      return { start: startOfMonth(prev), end: endOfMonth(prev) };
    },
    compare: () => {
      const prev2 = addMonths(new Date(), -2);
      return { start: startOfMonth(prev2), end: endOfMonth(prev2) };
    },
    granularity: 'day',
  },
  {
    id: 'thisYear',
    current: () => ({
      start: startOfYear(new Date()),
      end: endOfDay(new Date()),
    }),
    compare: () => {
      return previousYearToSameElapsedDay(new Date());
    },
    granularity: 'month',
  },
  {
    id: 'lastYear',
    current: () => {
      const ly = addYears(new Date(), -1);
      return { start: startOfYear(ly), end: endOfYear(ly) };
    },
    compare: () => {
      const py = addYears(new Date(), -2);
      return { start: startOfYear(py), end: endOfYear(py) };
    },
    granularity: 'month',
  },
];

export default function AdminReviewPage() {
  const { t } = useTranslation();
  const [presetId, setPresetId] = useState<PresetId>('thisMonth');
  const initialPreset = PRESETS.find((p) => p.id === 'thisMonth')!;
  const [granularity, setGranularity] = useState<ReviewGranularity>(
    initialPreset.granularity,
  );
  const [compareEnabled, setCompareEnabled] = useState(true);

  const [curStart, setCurStart] = useState<string>(
    toIsoDate(initialPreset.current().start),
  );
  const [curEnd, setCurEnd] = useState<string>(
    toIsoDate(initialPreset.current().end),
  );
  const [cmpStart, setCmpStart] = useState<string>(
    toIsoDate(initialPreset.compare().start),
  );
  const [cmpEnd, setCmpEnd] = useState<string>(
    toIsoDate(initialPreset.compare().end),
  );

  const [currency, setCurrency] = useState<string>('EUR');
  const [data, setData] = useState<ReviewDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reqRef = useRef(0);

  // Load currency once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s = await window.api.settings.get();
        if (!cancelled) {
          const cur = String((s as any)?.currency || '').trim();
          if (cur) setCurrency(cur);
        }
      } catch {
        // ignore
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const applyPreset = (id: PresetId) => {
    setPresetId(id);
    if (id === 'custom') return;
    const p = PRESETS.find((pp) => pp.id === id);
    if (!p) return;
    const c = p.current();
    const cmp = p.compare();
    setCurStart(toIsoDate(c.start));
    setCurEnd(toIsoDate(c.end));
    setCmpStart(toIsoDate(cmp.start));
    setCmpEnd(toIsoDate(cmp.end));
    setGranularity(p.granularity);
  };

  // Whenever any control changes, re-fetch. Earlier fetches are
  // discarded via a request token so we never display stale data.
  useEffect(() => {
    const startD = fromIsoDate(curStart);
    const endD = fromIsoDate(curEnd);
    if (!startD || !endD) return;
    const cmpStartD = compareEnabled ? fromIsoDate(cmpStart) : null;
    const cmpEndD = compareEnabled ? fromIsoDate(cmpEnd) : null;

    const req: ReviewRangeInput = {
      currentStartIso: startOfDay(startD).toISOString(),
      currentEndIso: endOfDay(endD).toISOString(),
      compareStartIso:
        cmpStartD != null ? startOfDay(cmpStartD).toISOString() : null,
      compareEndIso: cmpEndD != null ? endOfDay(cmpEndD).toISOString() : null,
      granularity,
    };

    const myReq = ++reqRef.current;
    setLoading(true);
    setError(null);
    (async () => {
      try {
        // The Review tab depends on a preload IPC that is only registered
        // when the app is launched fresh. Electron preload scripts do not
        // hot-reload; if the preload bundle is out of sync (e.g. after a
        // dev rebuild without restarting the window, or a partial deploy),
        // surface a clear, actionable message instead of a raw TypeError.
        const fn = (window.api as any)?.admin?.getReview;
        if (typeof fn !== 'function') {
          throw new Error(t('adminReview.unavailable'));
        }
        const res = await window.api.admin.getReview(req);
        if (myReq !== reqRef.current) return;
        setData(res);
      } catch (e: any) {
        if (myReq !== reqRef.current) return;
        // The figures on screen belong to the period chosen before.
        setData(null);
        setError(errorMessage(e, t('adminReview.loadFailed')));
        reportAppError(e, {
          fallback: t('adminReview.loadFailed'),
          key: 'adminReview.load',
        });
      } finally {
        if (myReq === reqRef.current) setLoading(false);
      }
    })();
  }, [
    curStart,
    curEnd,
    cmpStart,
    cmpEnd,
    compareEnabled,
    granularity,
    attempt,
    t,
  ]);

  return (
    <div className="admin-page">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <p className="max-w-lg text-ui leading-relaxed text-gray-500">
          {t('adminReview.subtitle')}
        </p>
        <div
          className="flex flex-wrap items-end gap-3"
          role="toolbar"
          aria-label={t('adminReview.filtersAria')}
        >
          <Field label={t('adminReview.period')}>
            <Select
              className="min-w-[220px] sm:min-w-[280px]"
              value={presetId}
              onChange={(e) => {
                const id = e.target.value as PresetId;
                if (id === 'custom') setPresetId('custom');
                else applyPreset(id);
              }}
            >
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {presetLabel(p.id, t)}
                </option>
              ))}
              <option value="custom">{t('adminReview.customRange')}</option>
            </Select>
          </Field>
          <Field label={t('adminReview.bucket')}>
            <Select
              value={granularity}
              onChange={(e) =>
                setGranularity(e.target.value as ReviewGranularity)
              }
            >
              <option value="day">{t('adminReview.granularityDay')}</option>
              <option value="month">{t('adminReview.granularityMonth')}</option>
              <option value="year">{t('adminReview.granularityYear')}</option>
            </Select>
          </Field>
          <div className="flex h-[var(--pos-control-h)] items-center gap-2 pb-px">
            <Switch
              checked={compareEnabled}
              onChange={setCompareEnabled}
              label={t('adminReview.compare')}
            />
            <span className="text-ui text-gray-200">
              {t('adminReview.compare')}
            </span>
          </div>
        </div>
      </div>

      {presetId === 'custom' ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <fieldset className="min-w-0">
            <legend className="admin-kicker mb-2 px-0">
              {t('adminReview.currentPeriod')}
            </legend>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={curStart}
                max={curEnd}
                onChange={(e) => {
                  setPresetId('custom');
                  setCurStart(e.target.value);
                }}
                className="w-auto"
              />
              <span className="text-xs text-gray-500">
                {t('adminReview.dateTo')}
              </span>
              <Input
                type="date"
                value={curEnd}
                min={curStart}
                onChange={(e) => {
                  setPresetId('custom');
                  setCurEnd(e.target.value);
                }}
                className="w-auto"
              />
            </div>
          </fieldset>
          <fieldset className={cn('min-w-0', !compareEnabled && 'opacity-50')}>
            <legend className="admin-kicker mb-2 px-0">
              {t('adminReview.comparePeriod')}
            </legend>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="date"
                value={cmpStart}
                max={cmpEnd}
                disabled={!compareEnabled}
                onChange={(e) => {
                  setPresetId('custom');
                  setCmpStart(e.target.value);
                }}
                className="w-auto"
              />
              <span className="text-xs text-gray-500">
                {t('adminReview.dateTo')}
              </span>
              <Input
                type="date"
                value={cmpEnd}
                min={cmpStart}
                disabled={!compareEnabled}
                onChange={(e) => {
                  setPresetId('custom');
                  setCmpEnd(e.target.value);
                }}
                className="w-auto"
              />
            </div>
          </fieldset>
        </div>
      ) : null}

      {data ? (
        <ReviewReport
          data={data}
          currency={currency}
          compareEnabled={compareEnabled}
          outdated={loading}
        />
      ) : error ? (
        <LoadFailed message={error} onRetry={() => setAttempt((n) => n + 1)} />
      ) : (
        <div className="relative h-[240px] overflow-hidden">
          <PageSpinner variant="overlay" message={t('adminReview.loading')} />
        </div>
      )}
    </div>
  );
}
