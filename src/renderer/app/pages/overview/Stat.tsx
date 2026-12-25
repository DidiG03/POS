import { formatMoney as formatSharedMoney } from '@shared/paymentDisplay';
import { cn } from '../../../components/ui/cn';

export function formatMoney(amount: number, currency: string): string {
  const n = Number(amount || 0);
  if (!Number.isFinite(n)) return '—';
  // Shared format: two decimals and the currency (`paymentDisplay.ts`).
  return formatSharedMoney(n, currency || 'EUR');
}

export function Stat({
  title,
  value,
  kind = 'count',
  currency,
  hint,
}: {
  title: string;
  value: any;
  kind?: 'count' | 'money' | 'text';
  currency?: string;
  hint?: string;
}) {
  const display =
    kind === 'money'
      ? value == null
        ? '—'
        : formatMoney(Number(value || 0), String(currency || 'EUR'))
      : kind === 'text'
        ? (value ?? '—')
        : value == null
          ? '—'
          : String(value);
  const quiet =
    display === '—' ||
    display === '0' ||
    /([^\d]|^)0([.,]00)?$/.test(String(display));
  return (
    <div className="admin-metric">
      <div className="admin-metric-label">{title}</div>
      <div
        className={cn(
          'admin-metric-value min-w-0 break-words',
          quiet && 'is-quiet',
          kind === 'text' && 'is-text',
        )}
      >
        {display}
      </div>
      {hint ? <div className="admin-metric-hint">{hint}</div> : null}
    </div>
  );
}
