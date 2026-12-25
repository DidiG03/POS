import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useToastStore, type ToastLevel } from '../stores/toasts';
import { IconButton } from './ui/Button';
import { cn } from './ui/cn';
import { IconAlert, IconCheck, IconClose, IconInfo } from './icons';

const EDGE: Record<ToastLevel, string> = {
  success: 'bg-success',
  info: 'bg-gray-300',
  warn: 'bg-warning',
  error: 'bg-danger',
};

const ACCENT: Record<ToastLevel, string> = {
  success: 'text-success',
  info: 'text-gray-300',
  warn: 'text-warning',
  error: 'text-danger',
};

function iconFor(level: ToastLevel): ReactNode {
  if (level === 'success') return <IconCheck />;
  if (level === 'info') return <IconInfo />;
  return <IconAlert />;
}

const TITLE_KEY: Record<ToastLevel, string> = {
  success: 'common.toastSuccess',
  info: 'common.toastInfo',
  warn: 'common.toastWarning',
  error: 'common.toastError',
};

export function Toaster() {
  const { t } = useTranslation();
  const toasts = useToastStore((s) => s.toasts);
  const remove = useToastStore((s) => s.remove);

  if (!toasts.length) return null;

  return (
    <div
      // Top on every size: error toasts stay until dismissed, and at the
      // bottom they sat on Send and Pay. Above sheets (z 9999) so a toast
      // raised while the ticket sheet is open is not dimmed by its backdrop.
      // A phone shows three at a time; closing one brings up the next.
      className="fixed top-[max(0.75rem,env(safe-area-inset-top))] left-3 right-3 z-[10001] space-y-2 max-sm:[&>*:nth-child(n+4)]:hidden sm:left-auto sm:right-4 sm:top-[calc(var(--pos-header-h)+0.5rem)] sm:w-[360px]"
      role="status"
      aria-live="polite"
    >
      {toasts.map((item) => (
        <div
          key={item.id}
          role={item.level === 'error' ? 'alert' : undefined}
          className="relative overflow-hidden rounded-lg border border-white/7 bg-gray-800 shadow-lg"
        >
          <span
            className={cn('absolute inset-y-0 left-0 w-0.5', EDGE[item.level])}
            aria-hidden
          />
          <div className="flex items-center gap-2.5 py-2.5 pl-3.5 pr-1.5">
            <span className={cn('mt-px shrink-0', ACCENT[item.level])}>
              {iconFor(item.level)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-ui font-medium text-gray-100">
                {item.title || t(TITLE_KEY[item.level])}
              </div>
              <div className="mt-0.5 whitespace-pre-wrap break-words text-xs text-gray-400">
                {item.message}
              </div>
              {item.detail && (
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-2xs font-medium text-gray-500 hover:text-gray-300">
                    {t('common.toastDetails')}
                  </summary>
                  <div className="pos-well mt-1.5 max-h-32 overflow-auto whitespace-pre-wrap break-words p-2 font-mono text-2xs leading-relaxed text-gray-400">
                    {item.detail}
                  </div>
                </details>
              )}
            </div>
            {item.action ? (
              <button
                type="button"
                className="pos-toast-action"
                onClick={() => {
                  remove(item.id);
                  item.action?.onPress();
                }}
              >
                {item.action.label}
              </button>
            ) : null}
            <IconButton
              label={t('common.close')}
              icon={<IconClose />}
              className="shrink-0"
              onClick={() => remove(item.id)}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
