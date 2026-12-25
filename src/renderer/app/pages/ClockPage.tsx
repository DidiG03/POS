import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useCashCountClockOut } from '../components/CashCountDialog';
import { reportAppError } from '../../utils/reportAppError';
import { isClockCaptureEnabled } from '@shared/clockCapture';
import { clockCaptureFromChange } from '@shared/settingsChange';
import { useSessionStore } from '../../stores/session';
import { confirm } from '../../components/ui/confirm';
import { errorMessage } from '../../utils/errorMessage';
import { formatDateTimeShort } from '@shared/dateText';

export default function ClockPage() {
  // Asks for the cash counted when the venue wants a count.
  const cashCount = useCashCountClockOut();
  const user = useSessionStore((s) => s.user);
  const setUser = useSessionStore((s) => s.setUser);
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [open, setOpen] = useState<any>(null);
  const [captureClock, setCaptureClock] = useState(false);
  const [busy, setBusy] = useState<'in' | 'out' | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function refresh() {
    if (!user?.id) return;
    const [o, settings] = await Promise.all([
      window.api.shifts.getOpen(user.id).catch(() => null),
      window.api.settings.get().catch(() => null),
    ]);
    setOpen(o);
    if (settings) setCaptureClock(isClockCaptureEnabled(settings));
  }

  useEffect(() => {
    void refresh();
  }, [user?.id]);

  useEffect(() => {
    const onSettings = (ev: Event) => {
      const clock = clockCaptureFromChange((ev as CustomEvent).detail);
      if (clock != null) setCaptureClock(clock);
    };
    window.addEventListener('pos:settingsChanged', onSettings);
    return () => window.removeEventListener('pos:settingsChanged', onSettings);
  }, []);

  if (!user) return null;

  const isOpen = Boolean(open);
  const openedAt = formatDateTimeShort(open?.openedAt) || '—';

  return (
    <div className="h-full min-h-0 flex items-center justify-center">
      {cashCount.dialog}
      <div className="w-full max-w-xl pos-surface-panel p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <div className="text-lg font-semibold tracking-tight">
              {t('clock.title')}
            </div>
            <div className="text-sm text-gray-400 mt-0.5">
              {t('clock.staffLine', {
                name: user.displayName,
                role: String((user as any).role || '').toUpperCase(),
              })}
            </div>
          </div>
          <button
            className="pos-btn text-sm"
            onClick={() => navigate('/')}
            type="button"
          >
            {t('clock.backToLogin')}
          </button>
        </div>

        <div className="pos-stat mb-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-xs opacity-70 mb-1">
                {t('clock.shiftStatus')}
              </div>
              <div className="text-base font-semibold">
                {isOpen ? t('clock.open') : t('clock.closed')}
              </div>
              <div className="text-sm opacity-80 mt-1">
                {t('clock.openedAt', { time: openedAt })}
              </div>
            </div>
            <button className="pos-btn text-sm" onClick={refresh} type="button">
              {t('clock.refresh')}
            </button>
          </div>
        </div>

        {!captureClock ? (
          <div className="mb-4 p-3 rounded-lg border border-white/10 bg-white/5 text-sm text-gray-300">
            <div className="font-medium text-gray-100">
              {t('layout.clockCaptureOff')}
            </div>
            <div className="mt-1 text-gray-400">
              {t('layout.clockCaptureOffBody')}
            </div>
          </div>
        ) : null}

        {err && (
          <div className="mb-4 p-3 rounded bg-danger-soft border border-danger-line text-danger text-sm">
            {err}
          </div>
        )}

        <div className="flex gap-3">
          <button
            className="flex-1 pos-btn-primary py-3 text-base disabled:opacity-60"
            disabled={busy != null || isOpen || !captureClock}
            onClick={async () => {
              if (!user?.id) return;
              setErr(null);
              setBusy('in');
              try {
                const r: any = await window.api.shifts.clockIn(user.id);
                if (r?.ok === false && r?.code === 'SHIFT_REOPEN_BLOCKED') {
                  const when = formatDateTimeShort(r.reopenAt);
                  setErr(t('layout.shiftReopenBlocked', { when }));
                  return;
                }
                await refresh();
              } catch (e: any) {
                setErr(errorMessage(e, t('layout.clockInFailed')));
                reportAppError(e, {
                  fallback: t('layout.clockInFailed'),
                  key: `shifts.clockIn:${user.id}`,
                });
              } finally {
                setBusy(null);
              }
            }}
            type="button"
          >
            {busy === 'in' ? t('clock.clockingIn') : t('clock.clockIn')}
          </button>
          <button
            className="flex-1 rounded-lg bg-danger-strong py-3 text-base font-semibold text-white transition-colors hover:bg-danger-strong/85 disabled:opacity-60"
            disabled={busy != null || !isOpen || !captureClock}
            onClick={async () => {
              if (!user?.id) return;
              const ok = await confirm({
                title: t('clock.confirmOut'),
                confirmLabel: t('clock.clockOut'),
              });
              if (!ok) return;
              setErr(null);
              setBusy('out');
              try {
                const r: any = await cashCount.clockOut(user.id);
                if (r && r.cancelled) return;
                // Server may now respond with a structured rejection
                // when the waiter still owns open tables — surface a
                // clear message and abort the logout so they don't
                // walk away with their tables stranded.
                if (r && typeof r === 'object' && r.ok === false) {
                  setErr(String(r.error || t('clock.openTables')));
                  return;
                }
                // After clock out, log them out so they can't access anything else.
                setUser(null);
                navigate('/');
              } catch (e: any) {
                setErr(errorMessage(e, t('layout.clockOutFailed')));
                reportAppError(e, {
                  fallback: t('layout.clockOutFailed'),
                  key: `shifts.clockOut:${user.id}`,
                });
              } finally {
                setBusy(null);
              }
            }}
            type="button"
          >
            {busy === 'out' ? t('clock.clockingOut') : t('clock.clockOut')}
          </button>
        </div>

        <div className="mt-4 text-xs opacity-70">{t('clock.kitchenOnly')}</div>
      </div>
    </div>
  );
}
