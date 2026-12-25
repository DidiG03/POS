import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReservationDTO } from '@shared/ipc';
import {
  RESERVATION_STAY_EXTENSION_MIN,
  formatReservationClock,
  formatReservationDuration,
} from '@shared/reservationDuration';
import { IconChevronUp } from '../../components/icons';
import { Button } from '../../components/ui/Button';
import { Sheet } from '../../components/ui/Modal';
import { errorMessage } from '../../utils/errorMessage';

export function ReservationTimeUpDialog({
  reservation,
  queueCount = 1,
  actorId,
  onResolved,
}: {
  reservation: ReservationDTO | null;
  queueCount?: number;
  actorId: number;
  onResolved: (kind: 'extended' | 'freed', row: ReservationDTO) => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState<'extend' | 'free' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    setError(null);
    setBusy(null);
  }, [reservation?.id]);

  if (!reservation) return null;
  const label = reservation.tableLabel || '—';
  const extra = Math.max(0, queueCount - 1);
  const extendLabel = formatReservationDuration(RESERVATION_STAY_EXTENSION_MIN);

  async function extendStay() {
    if (!reservation) return;
    setBusy('extend');
    setError(null);
    try {
      const updated = await window.api.reservations.update({
        id: reservation.id,
        actorId,
        durationMin:
          Number(reservation.durationMin || 0) + RESERVATION_STAY_EXTENSION_MIN,
      });
      onResolved('extended', updated);
    } catch (e) {
      setError(errorMessage(e, t('reservations.somethingWrong')));
    } finally {
      setBusy(null);
    }
  }

  async function freeTable() {
    if (!reservation) return;
    setBusy('free');
    setError(null);
    try {
      const updated = await window.api.reservations.setStatus({
        id: reservation.id,
        actorId,
        status: 'COMPLETED',
      });
      onResolved('freed', updated);
    } catch (e) {
      setError(errorMessage(e, t('reservations.somethingWrong')));
    } finally {
      setBusy(null);
    }
  }

  if (minimized) {
    return (
      <div
        className="fixed z-[45] left-3 right-3 sm:left-4 sm:right-auto sm:w-80"
        style={{
          bottom: 'max(0.75rem, env(safe-area-inset-bottom))',
        }}
      >
        <button
          type="button"
          className="pos-danger-btn h-auto w-full px-3 py-3"
          onClick={() => setMinimized(false)}
          aria-expanded={false}
          title={t('reservations.timeFinishedExpand')}
        >
          <span className="flex w-full items-center gap-3 text-left">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-black/25 text-sm font-semibold">
              {label}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold truncate">
                {extra > 0
                  ? t('reservations.timeFinishedMinimizedMore', {
                      label,
                      count: extra,
                    })
                  : t('reservations.timeFinishedMinimized', { label })}
              </span>
              <span className="block text-xs opacity-80">
                {t('reservations.timeFinishedExpand')}
              </span>
            </span>
            <IconChevronUp className="h-5 w-5 shrink-0 opacity-80" />
          </span>
        </button>
      </div>
    );
  }

  return (
    <Sheet
      open
      title={t('reservations.timeFinishedTitle', { label })}
      onClose={() => {
        if (busy == null) setMinimized(true);
      }}
    >
      <div className="text-xs uppercase tracking-wide text-[color:var(--pos-fg-muted)]">
        {reservation.area}
        {queueCount > 1
          ? ` · ${t('reservations.timeFinishedQueue', {
              current: 1,
              total: queueCount,
            })}`
          : ''}
      </div>
      <p className="mt-2 text-sm text-[color:var(--pos-fg-muted)]">
        {t('reservations.timeFinishedBody', {
          name: reservation.customerName,
          party: reservation.partySize,
          time: formatReservationClock(
            reservation.seatedAt || reservation.startsAt,
          ),
        })}
      </p>
      {error ? <div className="mt-3 text-sm text-danger">{error}</div> : null}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button
          variant="primary"
          className="flex-1"
          disabled={busy != null}
          onClick={() => void extendStay()}
        >
          {busy === 'extend'
            ? t('common.saving')
            : t('reservations.extendTime', { duration: extendLabel })}
        </Button>
        <Button
          className="flex-1"
          disabled={busy != null}
          onClick={() => void freeTable()}
        >
          {busy === 'free' ? t('common.saving') : t('reservations.freeTable')}
        </Button>
      </div>
    </Sheet>
  );
}
