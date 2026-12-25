import { useTicketStore } from '../../../stores/ticket';

import { retireQueuedTableOpen, tryOrQueue } from '../../../utils/offlineQueue';

import { toast } from '../../../stores/toasts';
import { reportAppError } from '../../../utils/reportAppError';

import { Sheet } from '../../../components/ui/Modal';

import { IconPrinter } from '../../../components/icons';

import type { SelectedTable } from '../../../../shared/stores/orderContext';
import type { TFunction } from 'i18next';
import type { UserDTO } from '../../../../shared/ipc';

export type GuestCountSheetProps = {
  showCovers: boolean;
  selectedTable: SelectedTable | null;
  coversMode: 'openAndSend' | 'editOnly';
  t: TFunction<'translation', undefined>;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  setShowCovers: React.Dispatch<React.SetStateAction<boolean>>;
  coversValue: string;
  setCoversValue: React.Dispatch<React.SetStateAction<string>>;
  printStationTickets: boolean;
  setPrintStationTickets: React.Dispatch<React.SetStateAction<boolean>>;
  canEditCovers: boolean;
  setCoversKnown: React.Dispatch<
    React.SetStateAction<number | null | undefined>
  >;
  setBusyAction: React.Dispatch<
    React.SetStateAction<'send' | 'pay' | 'void' | 'request' | null>
  >;
  lastSendAtRef: React.RefObject<number>;
  lastSendTableRef: React.RefObject<{ area: string; label: string } | null>;
  suppressFreeOnEmptyRef: React.RefObject<boolean>;
  setOpen: (area: string, label: string, open: boolean) => void;
  user: UserDTO | null;
  runKitchenFire: (opts: {
    covers: number | null;
    courseId?: string | null | undefined;
    firstSend: boolean;
    printKitchen: boolean;
  }) => Promise<{ ok: boolean; isFireOrder: boolean }>;
};

export function GuestCountSheet({
  showCovers,
  selectedTable,
  coversMode,
  t,
  busyAction,
  setShowCovers,
  coversValue,
  setCoversValue,
  printStationTickets,
  setPrintStationTickets,
  canEditCovers,
  setCoversKnown,
  setBusyAction,
  lastSendAtRef,
  lastSendTableRef,
  suppressFreeOnEmptyRef,
  setOpen,
  user,
  runKitchenFire,
}: GuestCountSheetProps) {
  return (
    <>
      {showCovers && selectedTable && (
        <Sheet
          open
          title={
            coversMode === 'editOnly'
              ? `${t('order.coversEditTitle')} ${selectedTable.label}`
              : `${t('order.coversOpenTitle')} ${selectedTable.label}`
          }
          onClose={() => {
            if (busyAction != null) return;
            setShowCovers(false);
          }}
        >
          <div className="flex w-full items-center gap-2">
            <button
              type="button"
              className="pos-pay-stepper inline-flex shrink-0 items-center justify-center"
              disabled={Math.floor(Number(coversValue) || 0) <= 1}
              onClick={() =>
                setCoversValue(
                  String(Math.max(1, Math.floor(Number(coversValue) || 1) - 1)),
                )
              }
              aria-label="−"
            >
              −
            </button>
            <div
              className="flex h-[2.75rem] min-w-0 flex-1 items-center justify-center rounded-[var(--pos-btn-radius)] border border-[var(--pos-border-strong)] bg-[var(--pos-surface)] text-lg font-semibold tabular-nums"
              aria-live="polite"
              aria-label={t('order.editCovers')}
            >
              {Math.max(1, Math.floor(Number(coversValue) || 1))}
            </div>
            <button
              type="button"
              className="pos-pay-stepper inline-flex shrink-0 items-center justify-center"
              disabled={Math.floor(Number(coversValue) || 0) >= 99}
              onClick={() =>
                setCoversValue(
                  String(
                    Math.min(
                      99,
                      Math.max(1, Math.floor(Number(coversValue) || 0) + 1),
                    ),
                  ),
                )
              }
              aria-label="+"
            >
              +
            </button>
          </div>
          {coversMode === 'openAndSend' ? (
            <div className="mt-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-ui">
                <IconPrinter />
                <span>{t('order.printStationTickets')}</span>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={printStationTickets}
                className={`pos-pay-switch ${
                  printStationTickets ? 'pos-pay-switch--on' : ''
                }`}
                onClick={() => setPrintStationTickets((v) => !v)}
                aria-label={t('order.togglePrintStationTickets')}
              >
                <span aria-hidden className="pos-pay-switch-knob" />
              </button>
            </div>
          ) : null}
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              className="pos-ticket-tool"
              onClick={() => setShowCovers(false)}
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="pos-ticket-pay !w-auto flex-1"
              disabled={busyAction != null}
              onClick={async () => {
                if (busyAction != null) return;
                const num = Number(coversValue);
                if (!Number.isFinite(num) || num <= 0) return;
                if (coversMode === 'editOnly') {
                  // Defense-in-depth: ownership rule for cover edits.
                  if (!canEditCovers) {
                    toast.warn(t('order.coversNotAllowed'), {
                      title: t('order.notAllowed'),
                    });
                    setShowCovers(false);
                    return;
                  }
                  // Just update covers (no ticket logging/printing).
                  // PR 4a: dedupe so spamming the +/- buttons in
                  // the cover-edit modal collapses to one eventual
                  // write; queue when offline.
                  await tryOrQueue(
                    'covers.save',
                    {
                      area: selectedTable.area,
                      label: selectedTable.label,
                      covers: num,
                    },
                    {
                      dedupeKey: `covers.save:${selectedTable.area}:${selectedTable.label}`,
                    },
                  ).catch((e: unknown) => {
                    reportAppError(e, {
                      fallback: t('order.toastTryAgain'),
                      key: `covers.save:${selectedTable.area}:${selectedTable.label}`,
                    });
                  });
                  setCoversKnown(num);
                  setShowCovers(false);
                  return;
                }

                // openAndSend flow — persist session edges BEFORE flipping
                // local `isOpen`. That way `covers:getLast` (session-scoped
                // via `tables:openAt`) can't briefly return the previous
                // payout's guest count while the covers UI effect races the
                // handshake (same class of bug as stale ticket lines).
                setBusyAction('send');
                try {
                  lastSendAtRef.current = Date.now();
                  lastSendTableRef.current = {
                    area: selectedTable.area,
                    label: selectedTable.label,
                  };
                  // Pin the sit open before IPC: SSE can mark the table
                  // occupied (and trigger hydrate/empty-close) before
                  // covers.save returns, which used to free it again.
                  suppressFreeOnEmptyRef.current = true;
                  setCoversKnown(num);
                  setOpen(selectedTable.area, selectedTable.label, true);
                  // The till opens the table itself, inside the Send and
                  // under the table lock. Opening it from here first raced
                  // a payment on another device: this open started a new
                  // sitting just after that payment, and the Send that
                  // followed landed on it with the phone's copy of the
                  // paid bill (QA v0.2.103, H3). So with lines to send,
                  // the Send opens the table and the guest count is saved
                  // after it, inside the new sitting. Only "open with
                  // guests, nothing ordered yet" still opens it here.
                  const willSend = useTicketStore
                    .getState()
                    .lines.some((l) => l.staged && !l.voided);
                  const saveCovers = () =>
                    tryOrQueue(
                      'covers.save',
                      {
                        area: selectedTable.area,
                        label: selectedTable.label,
                        covers: num,
                      },
                      {
                        dedupeKey: `covers.save:${selectedTable.area}:${selectedTable.label}`,
                      },
                    ).catch((e: unknown) => {
                      reportAppError(e, {
                        fallback: t('order.toastTryAgain'),
                        key: `covers.save:${selectedTable.area}:${selectedTable.label}`,
                      });
                    });
                  if (!willSend) {
                    await tryOrQueue(
                      'tables.setOpen',
                      {
                        area: selectedTable.area,
                        label: selectedTable.label,
                        open: true,
                      },
                      {
                        dedupeKey: `tables.setOpen:${selectedTable.area}:${selectedTable.label}`,
                      },
                    ).catch((e: unknown) => {
                      reportAppError(e, {
                        fallback: t('order.toastTryAgain'),
                        key: `tables.setOpen:${selectedTable.area}:${selectedTable.label}`,
                      });
                    });
                    await saveCovers();
                  }
                  setCoversKnown(num);
                  setShowCovers(false);
                  if (!user?.id) return;
                  const fired = await runKitchenFire({
                    covers: num,
                    firstSend: true,
                    printKitchen: printStationTickets,
                  });
                  if (!fired.ok) return;
                  if (willSend) await saveCovers();
                  // The host opened the table inside the ticket write.
                  // Drop any handed-off `open: true` so it cannot replay
                  // after this sitting is paid and paint an empty red table.
                  void retireQueuedTableOpen(
                    selectedTable.area,
                    selectedTable.label,
                  );
                } finally {
                  setBusyAction(null);
                  suppressFreeOnEmptyRef.current = false;
                }
              }}
            >
              {t('order.confirm')}
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}
