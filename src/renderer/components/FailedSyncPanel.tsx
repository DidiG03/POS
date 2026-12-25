import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatSaleLocation } from '@shared/editionCapabilities';
import { useLicenseCapabilities } from '../stores/licenseCapabilities';
import {
  type FailedSyncItem,
  type OfflineOp,
  dismissFailedSyncItem,
  getFailedSyncItems,
  retryFailedSyncItem,
} from '../utils/offlineQueue';
import { reportAppError } from '../utils/reportAppError';
import { confirm } from './ui/confirm';
import { Modal } from './ui/Modal';
import { formatTimeShort } from '@shared/dateText';

const FAILED_CHANGE_EVENT = 'offline-queue:failed-changed';

const OP_LABEL_KEY: Record<OfflineOp, string> = {
  'tickets.log': 'failedSync.opTicketsLog',
  'tickets.print': 'failedSync.opTicketsPrint',
  'payments.record': 'failedSync.opPaymentRecord',
  'tickets.voidItem': 'failedSync.opTicketsVoidItem',
  'tickets.voidTicket': 'failedSync.opTicketsVoidTicket',
  'tables.setOpen': 'failedSync.opTablesSetOpen',
  'tables.transfer': 'failedSync.opTablesTransfer',
  'covers.save': 'failedSync.opCoversSave',
};

/** Best-effort "Main Hall · T4" / "Till 3" descriptor from the op args. */
function describeTarget(item: FailedSyncItem, diningFloor: boolean): string {
  const a = (item.args || {}) as Record<string, unknown>;
  const area = a.area ? String(a.area) : '';
  const label = a.tableLabel
    ? String(a.tableLabel)
    : a.label
      ? String(a.label)
      : '';
  if (!area && !label) return '';
  return formatSaleLocation({
    diningFloor,
    area,
    tableLabel: label,
  });
}

export function FailedSyncPanel() {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [items, setItems] = useState<FailedSyncItem[]>([]);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const next = await getFailedSyncItems().catch(() => []);
    setItems(next);
  }, []);

  useEffect(() => {
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener(FAILED_CHANGE_EVENT, onChange);
    // Cheap safety net in case an event is missed (e.g. during boot).
    const id = window.setInterval(() => void refresh(), 20000);
    return () => {
      window.removeEventListener(FAILED_CHANGE_EVENT, onChange);
      window.clearInterval(id);
    };
  }, [refresh]);

  // Close the modal automatically once everything is resolved.
  useEffect(() => {
    if (open && items.length === 0) setOpen(false);
  }, [open, items.length]);

  const handleRetry = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        await retryFailedSyncItem(id);
        await refresh();
      } catch (e) {
        reportAppError(e, {
          fallback: t('failedSync.retryFailed'),
          key: `failedSync.retry:${id}`,
        });
      } finally {
        setBusyId(null);
      }
    },
    [refresh, t],
  );

  const handleDismiss = useCallback(
    async (id: string) => {
      setBusyId(id);
      try {
        await dismissFailedSyncItem(id);
        await refresh();
      } catch (e) {
        reportAppError(e, {
          fallback: t('failedSync.dismissFailed'),
          key: `failedSync.dismiss:${id}`,
        });
      } finally {
        setBusyId(null);
      }
    },
    [refresh, t],
  );

  const handleRetryAll = useCallback(async () => {
    const ids = items.map((i) => i.id);
    for (const id of ids) {
      try {
        await retryFailedSyncItem(id);
      } catch (e) {
        reportAppError(e, {
          fallback: t('failedSync.retryFailed'),
          key: `failedSync.retry:${id}`,
        });
      }
    }
    await refresh();
  }, [items, refresh, t]);

  const handleDismissAll = useCallback(async () => {
    // Dismissing drops these orders, voids and payments for good; one tap
    // used to throw away every unsent order on the device.
    if (
      !(await confirm({
        title: t('failedSync.dismissAllConfirm', { count: items.length }),
        destructive: true,
      }))
    )
      return;
    const ids = items.map((i) => i.id);
    for (const id of ids) {
      try {
        await dismissFailedSyncItem(id);
      } catch (e) {
        reportAppError(e, {
          fallback: t('failedSync.dismissFailed'),
          key: `failedSync.dismiss:${id}`,
        });
      }
    }
    await refresh();
  }, [items, refresh, t]);

  if (items.length === 0) return null;

  return (
    <>
      <button
        type="button"
        className="fixed left-1/2 z-[9998] max-w-[92vw] -translate-x-1/2 rounded-full border border-danger-line bg-danger-strong px-4 py-2 text-xs text-danger-on shadow-lg backdrop-blur hover:bg-danger-strong/85 sm:text-sm"
        style={{
          bottom: 'calc(0.75rem + var(--pos-mobile-tab-h, 0px))',
        }}
        onClick={() => setOpen(true)}
      >
        <span className="font-semibold">
          {t('failedSync.banner', { count: items.length })}
        </span>
        <span className="ml-2 underline">{t('failedSync.review')}</span>
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('failedSync.title')}
        size="lg"
        flush
        footer={
          <>
            <button
              type="button"
              className="pos-ticket-pay !w-auto !px-4"
              onClick={() => void handleRetryAll()}
            >
              {t('failedSync.retryAll')}
            </button>
            <button
              type="button"
              className="pos-ticket-tool !flex-none"
              onClick={() => void handleDismissAll()}
            >
              {t('failedSync.dismissAll')}
            </button>
          </>
        }
      >
        <ul className="flex-1 space-y-2 overflow-auto p-3">
          {items.map((it) => (
            <li key={it.id} className="pos-order-card !p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-medium text-sm">
                  {t(
                    !hasTables && it.op === 'tables.setOpen'
                      ? 'failedSync.opTillOpen'
                      : !hasTables && it.op === 'covers.save'
                        ? 'failedSync.opSaleOpen'
                        : OP_LABEL_KEY[it.op] || 'failedSync.opUnknown',
                  )}
                  {describeTarget(it, hasTables) && (
                    <span className="ml-2 font-normal text-[color:var(--pos-fg-muted)]">
                      {describeTarget(it, hasTables)}
                    </span>
                  )}
                </div>
                <span className="whitespace-nowrap text-2xs text-[color:var(--pos-fg-muted)]">
                  {t('failedSync.failedAt', {
                    time: formatTimeShort(it.failedAt),
                  })}
                </span>
              </div>
              <div className="pos-alert mt-2">
                {it.reason === 'rejected'
                  ? t('failedSync.reasonRejected')
                  : t('failedSync.reasonExhausted')}
                {it.lastError ? ` — ${it.lastError}` : ''}
              </div>
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  className="pos-ticket-pay !w-auto flex-1 !min-h-11 !text-ui"
                  disabled={busyId === it.id}
                  onClick={() => void handleRetry(it.id)}
                >
                  {t('failedSync.retry')}
                </button>
                <button
                  type="button"
                  className="pos-ticket-tool !flex-1"
                  disabled={busyId === it.id}
                  onClick={() => void handleDismiss(it.id)}
                >
                  {t('failedSync.dismiss')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      </Modal>
    </>
  );
}
