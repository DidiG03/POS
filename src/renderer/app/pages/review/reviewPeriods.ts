import type { ReviewGranularity } from '@shared/ipc';
import { addMonths, addYears } from '../../../utils/calendarMath';

// ---------------------------------------------------------------------
// Date helpers — all comparisons are computed in the operator's local
// timezone, which is also where the POS records ticket timestamps.
// ---------------------------------------------------------------------

export function startOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(0, 0, 0, 0);
  return out;
}

export function endOfDay(d: Date): Date {
  const out = new Date(d);
  out.setHours(23, 59, 59, 999);
  return out;
}

export function startOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1, 0, 0, 0, 0);
}

export function endOfMonth(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999);
}

export function startOfYear(d: Date): Date {
  return new Date(d.getFullYear(), 0, 1, 0, 0, 0, 0);
}

export function endOfYear(d: Date): Date {
  return new Date(d.getFullYear(), 11, 31, 23, 59, 59, 999);
}

export function previousMonthToSameElapsedDay(d: Date): Period {
  const currentStart = startOfMonth(d);
  const elapsedDays = Math.max(
    0,
    Math.floor((startOfDay(d).getTime() - currentStart.getTime()) / 86400000),
  );
  const prev = addMonths(d, -1);
  const start = startOfMonth(prev);
  const end = endOfDay(addDays(start, elapsedDays));
  const cap = endOfMonth(prev);
  return { start, end: end.getTime() > cap.getTime() ? cap : end };
}

export function previousYearToSameElapsedDay(d: Date): Period {
  const start = startOfYear(addYears(d, -1));
  const candidate = addYears(d, -1);
  const end = endOfDay(candidate);
  const cap = endOfYear(candidate);
  return { start, end: end.getTime() > cap.getTime() ? cap : end };
}

export function addDays(d: Date, n: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + n);
  return out;
}

export function toIsoDate(d: Date): string {
  // YYYY-MM-DD — the value <input type="date"> wants.
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function fromIsoDate(s: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

// ---------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------

export type PresetId =
  | 'today'
  | 'yesterday'
  | 'last7'
  | 'last30'
  | 'thisMonth'
  | 'lastMonth'
  | 'thisYear'
  | 'lastYear'
  | 'custom';

export interface Period {
  start: Date;
  end: Date;
}

export interface Preset {
  id: PresetId;
  current(): Period;
  compare(): Period;
  granularity: ReviewGranularity;
}

export function presetLabel(id: PresetId, t: (key: string) => string): string {
  const keys: Record<Exclude<PresetId, 'custom'>, string> = {
    today: 'adminReview.presetToday',
    yesterday: 'adminReview.presetYesterday',
    last7: 'adminReview.presetLast7',
    last30: 'adminReview.presetLast30',
    thisMonth: 'adminReview.presetThisMonth',
    lastMonth: 'adminReview.presetLastMonth',
    thisYear: 'adminReview.presetThisYear',
    lastYear: 'adminReview.presetLastYear',
  };
  return id === 'custom' ? t('adminReview.customRange') : t(keys[id]);
}
