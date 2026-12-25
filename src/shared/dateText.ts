/**
 * Dates and times as people read them, on every screen and in the notices
 * the till writes. Built by hand: the browser's own format follows the
 * computer, so a till with an English system showed Albanian staff
 * "12/15/2026, 2:19:23 AM", and Chromium builds without Albanian locale data
 * fall back to US order too.
 */
type DateInput = Date | string | number | null | undefined;

function readDate(value: DateInput): Date | null {
  if (value == null || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const two = (n: number) => String(n).padStart(2, '0');

/** "14:19", 24-hour; nothing for a missing or unreadable time. */
export function formatTimeShort(value: DateInput): string {
  const d = readDate(value);
  return d ? `${two(d.getHours())}:${two(d.getMinutes())}` : '';
}

/** "15.12.2026"; nothing for a missing or unreadable date. */
export function formatDateShort(value: DateInput): string {
  const d = readDate(value);
  if (!d) return '';
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** "15.12.2026, 14:19"; nothing for a missing or unreadable date. */
export function formatDateTimeShort(value: DateInput): string {
  const day = formatDateShort(value);
  return day && `${day}, ${formatTimeShort(value)}`;
}
