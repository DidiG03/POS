import type { ReactNode } from 'react';
import type { StatusTone } from '@shared/statusLook';
import { cn } from './cn';

const TONE: Record<StatusTone, string> = {
  success: 'border-success-line bg-success-soft text-success',
  warning: 'border-warning-line bg-warning-soft text-warning',
  danger: 'border-danger-line bg-danger-soft text-danger',
  info: 'border-info-line bg-info-soft text-info',
  notice: 'border-notice-line bg-notice-soft text-notice',
  neutral:
    'border-[var(--pos-border-strong)] bg-[var(--pos-surface-2)] text-gray-200',
};

/**
 * A small rounded label. With `onClick` it is a filter or toggle chip
 * (a 44px tap area, `aria-pressed` from `selected`); without, a tag.
 * Long Albanian words truncate; the full text is in the title.
 */
export function Chip({
  children,
  tone = 'neutral',
  selected,
  icon,
  onClick,
  title,
  className,
}: {
  children: ReactNode;
  tone?: StatusTone;
  selected?: boolean;
  icon?: ReactNode;
  onClick?: () => void;
  title?: string;
  className?: string;
}) {
  const cls = cn(
    'inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 text-xs font-medium',
    selected ? 'border-accent bg-accent-soft text-accent' : TONE[tone],
    className,
  );
  const body = (
    <>
      {icon ? <span className="pos-icon shrink-0">{icon}</span> : null}
      <span className="truncate">{children}</span>
    </>
  );
  if (!onClick) {
    return (
      <span className={cn(cls, 'min-h-7')} title={title}>
        {body}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={cn(
        cls,
        'min-h-[var(--pos-control-h)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
      )}
      aria-pressed={selected}
      title={title}
      onClick={onClick}
    >
      {body}
    </button>
  );
}
