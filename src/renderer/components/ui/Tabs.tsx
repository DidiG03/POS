import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from './cn';

export type TabItem<T extends string> = {
  value: T;
  label: ReactNode;
  count?: number;
  disabled?: boolean;
};

/**
 * Underlined section tabs for a page (Segmented is for a compact choice
 * inside a card). Left/Right/Home/End move between tabs, as screen-reader
 * users expect from role="tablist".
 */
export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
}: {
  items: Array<TabItem<T>>;
  value: T;
  onChange: (next: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = items.filter((i) => !i.disabled);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const at = enabled.findIndex((i) => i.value === value);
    let next = -1;
    if (e.key === 'ArrowRight') next = (at + 1) % enabled.length;
    else if (e.key === 'ArrowLeft')
      next = (at - 1 + enabled.length) % enabled.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = enabled.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const target = enabled[next];
    onChange(target.value);
    refs.current[items.indexOf(target)]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn(
        'flex gap-1 overflow-x-auto border-b border-[var(--pos-border)] no-scrollbar',
        className,
      )}
    >
      {items.map((item, i) => {
        const active = item.value === value;
        return (
          <button
            key={item.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            disabled={item.disabled}
            onClick={() => onChange(item.value)}
            className={cn(
              '-mb-px inline-flex min-h-[var(--pos-control-h)] shrink-0 items-center gap-1.5 border-b-2 px-3 text-ui font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 disabled:opacity-45',
              active
                ? 'border-accent text-gray-50'
                : 'border-transparent text-[color:var(--pos-fg-muted)] hover:text-gray-100',
            )}
          >
            {item.label}
            {item.count != null ? (
              <span className="text-xs tabular-nums opacity-70">
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
