import type { ReactNode } from 'react';
import { IconChevronRight } from '../icons';
import { cn } from './cn';

/**
 * One row of a list: leading icon or avatar, title, optional subtitle,
 * trailing value. With `onClick` the whole row is one button (56px tall,
 * an easy thumb target) with a chevron.
 */
export function ListRow({
  leading,
  title,
  subtitle,
  trailing,
  onClick,
  className,
}: {
  leading?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  const inner = (
    <>
      {leading ? <span className="shrink-0">{leading}</span> : null}
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm font-medium text-gray-100">
          {title}
        </span>
        {subtitle ? (
          <span className="block truncate text-xs text-[color:var(--pos-fg-muted)]">
            {subtitle}
          </span>
        ) : null}
      </span>
      {trailing ? (
        <span className="shrink-0 text-ui tabular-nums text-gray-200">
          {trailing}
        </span>
      ) : null}
      {onClick ? (
        <IconChevronRight
          className="pos-icon shrink-0 text-gray-500"
          aria-hidden
        />
      ) : null}
    </>
  );
  const cls = cn(
    'flex min-h-14 w-full items-center gap-3 rounded-[var(--pos-radius)] px-3 py-2',
    className,
  );
  if (!onClick) return <div className={cls}>{inner}</div>;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        cls,
        'cursor-pointer hover:bg-[var(--pos-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
      )}
    >
      {inner}
    </button>
  );
}
