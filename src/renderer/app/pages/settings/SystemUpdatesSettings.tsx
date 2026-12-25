import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { UpdateStatusDTO } from '@shared/ipc';
import { toast } from '../../../stores/toasts';
import { downloadBlob } from '../../../utils/spreadsheet';
import {
  SettingsCard,
  SettingsHeader,
  SettingsToggleRow,
} from '../../components/SettingsChrome';
import { Button } from '../../../components/ui/Button';
import { Field, Select } from '../../../components/ui/Field';
import {
  GUEST_RETENTION_CHOICES,
  GUEST_RETENTION_DEFAULT_MONTHS,
  guestRetentionMonths,
} from '@shared/guestDataRetention';
import { confirm } from '../../../components/ui/confirm';
import {
  checkFleetUpdates,
  downloadFleetUpdates,
  installFleetUpdates,
  loadFleetStatus,
} from '../../../utils/fleetUpdate';
import { useStatusToast } from './statusToast';
import { errorMessage } from '../../../utils/errorMessage';
import { formatDateTimeShort } from '@shared/dateText';

export function SystemUpdatesSettings() {
  const { t } = useTranslation();
  const [adminStatus, setAdminStatus] = useState<UpdateStatusDTO | null>(null);
  const [posStatus, setPosStatus] = useState<UpdateStatusDTO | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [kdsSentAt, setKdsSentAt] = useState<number | null>(null);
  const setError = useStatusToast('error');
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);

  async function loadStatus() {
    try {
      const { admin, pos } = await loadFleetStatus();
      setAdminStatus(admin);
      setPosStatus(pos);
    } catch {
      // ignore (updater may be unavailable)
    }
  }

  useEffect(() => {
    void loadStatus();
    const handleEvent = (e: any) => {
      const { event, data } = (e as CustomEvent<any>)?.detail || {};
      if (event === 'checking') {
        setChecking(true);
        setError(null);
      }
      if (event === 'update-available' || event === 'update-not-available') {
        setChecking(false);
        setLastCheckedAt(Date.now());
        void loadStatus();
      }
      if (event === 'download-progress') {
        setDownloadProgress(
          typeof data?.percent === 'number' ? data.percent : null,
        );
      }
      if (event === 'update-downloaded') {
        setDownloadProgress(null);
        void loadStatus();
      }
      if (event === 'error') {
        setChecking(false);
        setError(String(data?.message || t('settingsUpdates.errorGeneric')));
      }
    };
    window.addEventListener('updater:event', handleEvent as EventListener);
    return () =>
      window.removeEventListener('updater:event', handleEvent as EventListener);
  }, [t]);

  async function checkNow() {
    setChecking(true);
    setError(null);
    setLastCheckedAt(Date.now());
    try {
      const r = await checkFleetUpdates();
      if (r?.error) setError(String(r.error));
      else setKdsSentAt(Date.now());
    } catch (e: any) {
      setError(errorMessage(e, t('settingsUpdates.errorCheck')));
    } finally {
      setChecking(false);
      void loadStatus();
    }
  }

  async function download() {
    setChecking(true);
    setError(null);
    try {
      const r = await downloadFleetUpdates();
      if (r?.error) setError(String(r.error));
      else setKdsSentAt(Date.now());
    } catch (e: any) {
      setError(errorMessage(e, t('settingsUpdates.errorDownload')));
    } finally {
      setChecking(false);
      void loadStatus();
    }
  }

  async function install() {
    if (!(await confirm({ title: t('settingsUpdates.installConfirm') })))
      return;
    try {
      const r = await installFleetUpdates();
      if (r?.tillOnly) setError(t('settingsUpdates.installOnTill'));
      else if (r?.error) setError(String(r.error));
    } catch (e: any) {
      setError(errorMessage(e, t('settingsUpdates.errorInstall')));
    }
  }

  const hasUpdate = Boolean(
    (adminStatus?.hasUpdate && adminStatus?.updateInfo?.version) ||
      (posStatus?.hasUpdate && posStatus?.updateInfo?.version),
  );
  const downloaded = Boolean(adminStatus?.downloaded || posStatus?.downloaded);
  const posBusy = Boolean(posStatus?.checking || posStatus?.downloading);
  const progress =
    downloadProgress ??
    (typeof posStatus?.downloadPercent === 'number'
      ? posStatus.downloadPercent
      : null);

  useEffect(() => {
    if (!checking && !posBusy) return;
    const id = window.setInterval(() => void loadStatus(), 1000);
    return () => window.clearInterval(id);
  }, [checking, posBusy]);

  function appRow(label: string, status: UpdateStatusDTO | null) {
    const version = status?.updateInfo?.version;
    let detail = t('settingsUpdates.upToDate');
    if (!status) detail = t('settingsUpdates.unreachable');
    else if (status.checking) detail = t('settingsUpdates.checking');
    else if (status.downloading) {
      detail = t('settingsUpdates.downloading', {
        percent: Math.round(Number(status.downloadPercent) || 0),
      });
    } else if (status.downloaded && version) {
      detail = t('settingsUpdates.downloaded', { version });
    } else if (status.hasUpdate && version) {
      detail = t('settingsUpdates.updateAvailable', { version });
    }
    return (
      <div className="flex items-start justify-between gap-3 border-b border-[var(--pos-border)] py-3 last:border-b-0">
        <div className="min-w-0">
          <div className="text-ui font-medium text-[color:var(--pos-fg)]">
            {label}
          </div>
          <div className="mt-0.5 text-xs text-[color:var(--pos-fg-muted)]">
            {status?.currentVersion
              ? t('settingsUpdates.current', { version: status.currentVersion })
              : null}
          </div>
        </div>
        <div className="shrink-0 text-right text-xs text-[color:var(--pos-fg-muted)]">
          {detail}
        </div>
      </div>
    );
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsUpdates.title')}
        description={t('settingsUpdates.help')}
        actions={
          <>
            <Link to="/admin/setup" className="pos-btn">
              {t('setup.reopen')}
            </Link>
            <Button
              variant={hasUpdate || downloaded ? 'secondary' : 'primary'}
              onClick={() => void checkNow()}
              disabled={checking}
            >
              {checking
                ? t('settingsUpdates.checking')
                : t('settingsUpdates.refresh')}
            </Button>
            {hasUpdate && !downloaded ? (
              <Button
                variant="primary"
                onClick={() => void download()}
                disabled={checking}
              >
                {t('settingsUpdates.downloadAll')}
              </Button>
            ) : null}
            {downloaded ? (
              <Button
                variant="primary"
                onClick={() => void install()}
                disabled={checking}
              >
                {t('settingsUpdates.installAll')}
              </Button>
            ) : null}
          </>
        }
      />

      <SettingsCard>
        {appRow(t('settingsUpdates.appAdmin'), adminStatus)}
        {appRow(t('settingsUpdates.appPos'), posStatus)}
        <div className="flex items-start justify-between gap-3 py-3">
          <div className="min-w-0">
            <div className="text-ui font-medium text-[color:var(--pos-fg)]">
              {t('settingsUpdates.appKds')}
            </div>
            <div className="mt-0.5 text-xs text-[color:var(--pos-fg-muted)]">
              {t('settingsUpdates.kdsHint')}
            </div>
          </div>
          <div className="shrink-0 text-right text-xs text-[color:var(--pos-fg-muted)]">
            {kdsSentAt
              ? t('settingsUpdates.kdsSent')
              : t('settingsUpdates.kdsIdle')}
          </div>
        </div>

        {progress !== null && (
          <div className="mt-4">
            <div className="mb-1 text-xs text-gray-500">
              {t('settingsUpdates.downloading', {
                percent: Math.round(progress),
              })}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-700">
              <div
                className="h-1.5 rounded-full bg-accent transition-all duration-300"
                style={{
                  width: `${Math.max(0, Math.min(100, progress))}%`,
                }}
              />
            </div>
          </div>
        )}

        {lastCheckedAt && (
          <div className="mt-3 text-xs text-gray-500">
            {t('common.lastChecked', {
              time: formatDateTimeShort(lastCheckedAt),
            })}
          </div>
        )}
      </SettingsCard>
      <TillLogCard />
    </div>
  );
}

/** Download the till's log file for support (`/admin/till-log`). */
export function TillLogCard() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [reports, setReports] = useState(true);
  const [guestMonths, setGuestMonths] = useState<number>(
    GUEST_RETENTION_DEFAULT_MONTHS,
  );
  useEffect(() => {
    void window.api.settings
      .get()
      .then((s: any) => {
        setReports(s?.privacy?.crashReports !== false);
        setGuestMonths(guestRetentionMonths(s));
      })
      .catch(() => undefined);
  }, []);
  const saveGuestMonths = async (next: number) => {
    const before = guestMonths;
    setGuestMonths(next);
    try {
      await window.api.settings.update({
        privacy: { reservationGuestMonths: next },
      });
    } catch (e: unknown) {
      setGuestMonths(before);
      toast.error(
        String(
          (e as { message?: string })?.message || t('common.actionFailed'),
        ),
      );
    }
  };
  const setCrashReports = async (next: boolean) => {
    setReports(next);
    try {
      await window.api.settings.update({ privacy: { crashReports: next } });
    } catch (e: unknown) {
      setReports(!next);
      toast.error(
        String(
          (e as { message?: string })?.message || t('common.actionFailed'),
        ),
      );
    }
  };
  const getTillLog = (window.api.admin as { getTillLog?: () => Promise<any> })
    .getTillLog;
  const download = async () => {
    if (!getTillLog) return;
    setBusy(true);
    try {
      const r = await getTillLog();
      if (!r?.ok || typeof r.text !== 'string') {
        toast.error(String(r?.error || t('settingsSupport.logFailed')));
        return;
      }
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      downloadBlob(
        new Blob([r.text], { type: 'text/plain;charset=utf-8' }),
        `onetap-till-log-${stamp}.txt`,
      );
      toast.success(t('settingsSupport.logSaved'));
    } catch (e: unknown) {
      toast.error(
        String(
          (e as { message?: string })?.message ||
            t('settingsSupport.logFailed'),
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <SettingsCard
      title={t('settingsSupport.title')}
      description={t('settingsSupport.help')}
    >
      <div className="space-y-3">
        <Button
          variant="secondary"
          onClick={() => void download()}
          disabled={busy}
        >
          {busy ? t('common.loading') : t('settingsSupport.downloadLog')}
        </Button>
        <SettingsToggleRow
          title={t('settingsSupport.crashReports')}
          description={t('settingsSupport.crashReportsHelp')}
          checked={reports}
          onChange={(next) => void setCrashReports(next)}
          label={t('settingsSupport.crashReports')}
        />
        <Field
          label={t('settingsSupport.guestMonths')}
          hint={t('settingsSupport.guestMonthsHelp')}
        >
          <Select
            value={String(guestMonths)}
            onChange={(e) => void saveGuestMonths(Number(e.target.value))}
          >
            {GUEST_RETENTION_CHOICES.map((m) => (
              <option key={m} value={m}>
                {t('settingsSupport.months', { count: m })}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </SettingsCard>
  );
}
