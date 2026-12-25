import { useId, useRef, useState, type ReactNode } from 'react';
import { cn } from './cn';

/**
 * A short hint above its child. Shows on hover, on keyboard focus, and on
 * a long press on touch screens (where hover does not exist), and is
 * linked with aria-describedby so screen readers read it too.
 */
export function Tooltip({
  content,
  children,
  className,
}: {
  content: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const pressTimer = useRef<number | undefined>(undefined);
  return (
    <span
      className={cn('relative inline-flex', className)}
      aria-describedby={id}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
      onTouchStart={() => {
        pressTimer.current = window.setTimeout(() => setOpen(true), 450);
      }}
      onTouchEnd={() => {
        window.clearTimeout(pressTimer.current);
        window.setTimeout(() => setOpen(false), 1500);
      }}
    >
      {children}
      <span
        id={id}
        role="tooltip"
        className={cn(
          'pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-max max-w-[16rem] -translate-x-1/2 rounded-md border border-[var(--pos-border-strong)] bg-[var(--pos-surface-3)] px-2.5 py-1.5 text-xs text-gray-100 shadow-lg transition-opacity',
          open ? 'opacity-100' : 'opacity-0',
        )}
      >
        {content}
      </span>
    </span>
  );
}
