import type { ReactNode } from 'react';
import { cn } from './cn';

/** Bordered content block. Use `padded={false}` when the body owns its own
 * padding (tables, scroll regions). */
export function Card({
  className,
  padded = true,
  children,
}: {
  className?: string;
  padded?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-lg border border-white/7 bg-gray-800',
        padded && 'p-4',
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Title row for a Card. Sits above a hairline when the card is unpadded. */
export function CardHeader({
  title,
  description,
  actions,
  className,
  divided = true,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
  divided?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex items-start justify-between gap-3 px-4 py-3',
        divided && 'border-b border-white/7',
        className,
      )}
    >
      <div className="min-w-0">
        <div className="truncate text-sm font-semibold tracking-tight text-gray-50">
          {title}
        </div>
        {description ? (
          <div className="mt-0.5 text-xs text-gray-400">{description}</div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}

/** Page-level title block. */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-end justify-between gap-3',
        className,
      )}
    >
      <div className="min-w-0">
        <h1 className="text-md font-medium leading-tight tracking-tight text-gray-100">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 text-xs text-gray-500">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {actions}
        </div>
      ) : null}
    </div>
  );
}

/** Single metric tile. `tone` colours the value for at-a-glance scanning. */
export function Stat({
  label,
  value,
  hint,
  tone = 'default',
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'default' | 'accent' | 'warn' | 'danger';
  className?: string;
}) {
  const toneClass =
    tone === 'accent'
      ? 'text-success'
      : tone === 'warn'
        ? 'text-warning'
        : tone === 'danger'
          ? 'text-danger'
          : 'text-gray-50';
  return (
    <div className={cn('pos-stat', className)}>
      <div className="pos-stat-label truncate">{label}</div>
      <div className={cn('pos-stat-value truncate', toneClass)}>{value}</div>
      {hint ? (
        <div className="mt-1 truncate text-xs text-gray-500">{hint}</div>
      ) : null}
    </div>
  );
}

export function SectionLabel({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <div className={cn('pos-section-label', className)}>{children}</div>;
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('pos-divider', className)} />;
}

/** Quiet block while a menu or floor is still loading. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('pos-skeleton', className)} aria-hidden />;
}

/** Placeholder for empty lists — never leave a panel blank. */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
  compact,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'px-4 py-6' : 'px-6 py-12',
        className,
      )}
    >
      {icon ? (
        <div className="mb-3 flex size-9 items-center justify-center rounded-lg border border-white/7 bg-gray-800 text-gray-500">
          {icon}
        </div>
      ) : null}
      <div className="text-ui font-medium text-gray-300">{title}</div>
      {description ? (
        <div className="mt-1 max-w-xs text-xs text-gray-500">{description}</div>
      ) : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/**
 * Grey cards in the shape of a list while it loads, instead of a spinner:
 * the page keeps its layout and does not jump when the rows arrive.
 */
export function SkeletonList({
  rows = 4,
  label,
  className,
}: {
  rows?: number;
  /** Read out to screen readers ("Loading…"). */
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn('pos-load-delay space-y-2.5', className)}
      role="status"
      aria-label={label}
    >
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="rounded-[var(--pos-radius)] border border-[var(--pos-border)] p-3"
        >
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="mt-2.5 h-3 w-3/5" />
          <Skeleton className="mt-2 h-3 w-1/4" />
        </div>
      ))}
    </div>
  );
}

/**
 * Placeholder in the shape of a grouped list (a small section label over a
 * card of rows with an icon and two lines), as on Notifications. Appears
 * only if loading lasts past a moment (`.pos-load-delay`).
 */
export function SkeletonGroupList({
  groups = [2, 3],
  label,
  className,
}: {
  /** Rows in each group. */
  groups?: number[];
  label?: string;
  className?: string;
}) {
  return (
    <div
      className={cn('pos-load-delay space-y-4', className)}
      role="status"
      aria-label={label}
    >
      {groups.map((rows, g) => (
        <div key={g}>
          <Skeleton className="mb-2 h-3 w-24" />
          <div className="overflow-hidden rounded-xl border border-[var(--pos-border)] bg-[var(--pos-surface)]">
            {Array.from({ length: rows }, (_, i) => (
              <div
                key={i}
                className={cn(
                  'flex items-center gap-3 px-3 py-2.5',
                  i > 0 && 'border-t border-[var(--pos-hairline)]',
                )}
              >
                <Skeleton className="size-7 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1">
                  <Skeleton className="h-3.5 w-2/5" />
                  <Skeleton className="mt-2 h-3 w-4/5" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
