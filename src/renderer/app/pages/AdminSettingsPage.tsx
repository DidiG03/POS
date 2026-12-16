import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { newIdempotencyKey } from '../../utils/idempotency';
import type {
  FiscalReviewDTO,
  NetworkPrinterDTO,
  PrintRouteDTO,
  UpdateStatusDTO,
} from '@shared/ipc';
import { toast } from '../../stores/toasts';
import { idleLockMinutes } from '@shared/idleLock';
import { downloadBlob } from '../../utils/spreadsheet';
import { ALL_KDS_STATIONS, type KdsStation } from '@shared/kdsStations';
import FloorCanvas from '../components/FloorCanvas';
import {
  KebabMenu,
  SettingsCard,
  SettingsHeader,
  SettingsStatus,
  SettingsToggleRow,
} from '../components/SettingsChrome';
import { Button, IconButton } from '../../components/ui/Button';
import { Badge } from '../../components/ui/Badge';
import { Field, Input, Select, Textarea } from '../../components/ui/Field';
import {
  GUEST_RETENTION_CHOICES,
  GUEST_RETENTION_DEFAULT_MONTHS,
  guestRetentionMonths,
} from '@shared/guestDataRetention';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { EmptyState } from '../../components/ui/Surface';
import { Segmented } from '../../components/ui/Segmented';
import { cn } from '../../components/ui/cn';
import {
  SETTINGS_NAV_COLLAPSED_KEY,
  SidebarCollapseToggle,
  useStoredFlag,
} from '../../components/SidebarCollapseToggle';
import {
  IconBuilding,
  IconCard,
  IconChevronRight,
  IconClose,
  IconCloudDown,
  IconCopy,
  IconGrid,
  IconLock,
  IconMonitor,
  IconPlus,
  IconPrinter,
  IconReceipt,
  IconRefresh,
  IconSliders,
  IconWifi,
} from '../../components/icons';
import { useSessionStore } from '../../stores/session';
import { useAdminSessionStore } from '../../stores/adminSession';
import { useLicenseCapabilities } from '../../stores/licenseCapabilities';
import { applyPosUiTheme } from '../../theme';
import { normalizePosUiTheme, type PosUiTheme } from '@shared/uiTheme';
import { isTillOnly } from '@shared/tillOnly';
import {
  checkFleetUpdates,
  downloadFleetUpdates,
  installFleetUpdates,
  loadFleetStatus,
} from '../../utils/fleetUpdate';
import {
  categoryMapFromRoutes,
  newPrintRouteId,
  nextPrintRouteName,
  normalizePrintRoutes,
} from '@shared/printRoutes';
import { makeFormatAmount } from '../../utils/format';

/** The easyPos test service, by exact host (not a substring of the URL). */
function isEasyPosDevUrl(raw: string): boolean {
  try {
    const url = new URL(String(raw || '').trim());
    return (
      url.protocol === 'https:' &&
      url.hostname.toLowerCase() === 'api.dev.easypos.al'
    );
  } catch {
    return false;
  }
}

type SectionKey =
  | 'printer'
  | 'areas'
  | 'kds'
  | 'preferences'
  | 'fiscal'
  | 'backups'
  | 'updates'
  | 'billing'
  | 'lan'
  | 'diskProtection'
  | 'about';

const NAV_GROUPS: Array<{ labelKey: string; keys: SectionKey[] }> = [
  {
    labelKey: 'settingsNav.groupVenue',
    keys: ['printer', 'areas', 'kds'],
  },
  {
    labelKey: 'settingsNav.groupOperations',
    keys: ['preferences', 'fiscal'],
  },
  {
    labelKey: 'settingsNav.groupSystem',
    keys: ['lan', 'diskProtection', 'backups', 'updates', 'billing', 'about'],
  },
];

const ALL_SECTION_KEYS: SectionKey[] = NAV_GROUPS.flatMap((g) => g.keys);
const SETTINGS_SECTION_STORAGE = 'pos_admin_settings_section';

function isSectionKey(value: string | null | undefined): value is SectionKey {
  return Boolean(value && (ALL_SECTION_KEYS as string[]).includes(value));
}

function readStoredSection(): SectionKey | null {
  try {
    const value = sessionStorage.getItem(SETTINGS_SECTION_STORAGE);
    return isSectionKey(value) ? value : null;
  } catch {
    return null;
  }
}

function writeStoredSection(key: SectionKey) {
  try {
    sessionStorage.setItem(SETTINGS_SECTION_STORAGE, key);
  } catch {
    // ignore quota / private-mode failures
  }
}

type StatusTone = 'ok' | 'warn' | 'error';

/**
 * Feedback from a settings action.
 *
 * These used to print as a line of text under the card that produced them,
 * which on a page this long meant the answer to "did that work?" appeared
 * wherever you were not looking — and then sat there, still green, long
 * after it stopped being true. They go to the toaster instead.
 *
 * The old callers cleared the line by passing null or an empty string
 * before starting work. There is no line to clear now, so an empty message
 * is simply ignored and those calls can stay where they read naturally.
 */
function useStatusToast(defaultTone: StatusTone = 'ok') {
  return useCallback(
    (message?: string | null, tone: StatusTone = defaultTone) => {
      // The provider's replies chain their parts with " · ", which reads as
      // one long run-on inside a toast. One part per line.
      const text = String(message ?? '')
        .trim()
        .replace(/ · /g, '\n');
      if (!text) return;
      if (tone === 'error') toast.error(text);
      else if (tone === 'warn') toast.warn(text);
      else toast.success(text);
    },
    [defaultTone],
  );
}

const SECTION_ICONS: Record<SectionKey, typeof IconPrinter> = {
  printer: IconPrinter,
  areas: IconGrid,
  kds: IconMonitor,
  preferences: IconSliders,
  fiscal: IconReceipt,
  backups: IconCloudDown,
  updates: IconRefresh,
  billing: IconCard,
  lan: IconWifi,
  diskProtection: IconLock,
  about: IconBuilding,
};

function SectionIcon({ k }: { k: SectionKey }) {
  const Icon = SECTION_ICONS[k];
  return <Icon className="pos-icon shrink-0 opacity-80" />;
}

export default function AdminSettingsPage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [navCollapsed, setNavCollapsed] = useStoredFlag(
    SETTINGS_NAV_COLLAPSED_KEY,
  );
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const navGroups = NAV_GROUPS.map((group) => ({
    ...group,
    keys: group.keys.filter((key) => {
      if (key === 'areas' || key === 'kds') return hasTables;
      return true;
    }),
  })).filter((group) => group.keys.length > 0);
  const visibleKeys = navGroups.flatMap((g) => g.keys);
  const urlSection = params.get('section');
  const requested = isSectionKey(urlSection) ? urlSection : readStoredSection();
  const section = visibleKeys.includes(requested as SectionKey)
    ? (requested as SectionKey)
    : (visibleKeys[0] ?? 'printer');

  useEffect(() => {
    writeStoredSection(section);
    if (urlSection === section) return;
    const next = new URLSearchParams(params);
    next.set('section', section);
    setParams(next, { replace: true });
  }, [section, urlSection, params, setParams]);

  const openSection = (key: SectionKey) => {
    writeStoredSection(key);
    const next = new URLSearchParams(params);
    next.set('section', key);
    setParams(next, { replace: true });
  };
  return (
    <div className="flex min-h-0 flex-1 bg-[var(--pos-canvas)] max-lg:border-0">
      <nav
        className={cn(
          'admin-settings-nav relative z-20 hidden shrink-0 flex-col border-r border-white/[0.06] transition-[width] duration-200 lg:flex',
          navCollapsed ? 'is-collapsed w-16 p-1.5' : 'w-[232px] p-3',
        )}
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.labelKey} className="mb-3 last:mb-0">
              {navCollapsed ? null : (
                <div className="pos-section-label px-2.5 pb-1.5 pt-1">
                  {t(group.labelKey)}
                </div>
              )}
              <div className="space-y-0.5">
                {group.keys.map((key) => (
                  <button
                    key={key}
                    type="button"
                    title={t(`settingsNav.${key}`)}
                    className={cn(
                      'pos-side-link w-full',
                      section === key
                        ? 'pos-side-link--active'
                        : 'pos-side-link--idle',
                    )}
                    onClick={() => openSection(key)}
                  >
                    <SectionIcon k={key} />
                    <span className={cn('truncate', navCollapsed && 'sr-only')}>
                      {t(`settingsNav.${key}`)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <SidebarCollapseToggle
          collapsed={navCollapsed}
          onToggle={() => setNavCollapsed(!navCollapsed)}
        />
      </nav>
      <div className="min-w-0 flex-1 overflow-auto px-4 py-4 sm:px-6 sm:py-5 lg:px-8 lg:py-7">
        <div className="mx-auto max-w-3xl">
          <div className="lg:hidden mb-4">
            <label className="sr-only" htmlFor="admin-settings-section">
              {t('settingsNav.pickSection')}
            </label>
            <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
              {visibleKeys.map((key) => (
                <button
                  key={key}
                  id={key === section ? 'admin-settings-section' : undefined}
                  type="button"
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-[12px] font-medium transition-colors',
                    section === key
                      ? 'border-blue-500/50 bg-blue-500/15 text-gray-100'
                      : 'border-white/10 bg-[var(--pos-surface)] text-gray-400',
                  )}
                  onClick={() => openSection(key)}
                >
                  <SectionIcon k={key} />
                  <span className="whitespace-nowrap">
                    {t(`settingsNav.${key}`)}
                  </span>
                </button>
              ))}
            </div>
          </div>
          {section === 'printer' && <PrinterSettings />}
          {section === 'areas' && <AreasSettings />}
          {section === 'kds' && <KdsSettings />}
          {section === 'preferences' && <PreferencesSettings />}
          {section === 'fiscal' && <FiscalSettings />}
          {section === 'backups' && <BackupsSettings />}
          {section === 'updates' && <SystemUpdatesSettings />}
          {section === 'billing' && <BillingSettings />}
          {section === 'lan' && <LanSettings />}
          {section === 'diskProtection' && <DiskProtectionSettings />}
          {section === 'about' && <AboutSettings />}
        </div>
      </div>
    </div>
  );
}

function SystemUpdatesSettings() {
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
      setError(String(e?.message || t('settingsUpdates.errorCheck')));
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
      setError(String(e?.message || t('settingsUpdates.errorDownload')));
    } finally {
      setChecking(false);
      void loadStatus();
    }
  }

  async function install() {
    if (!confirm(t('settingsUpdates.installConfirm'))) return;
    try {
      const r = await installFleetUpdates();
      if (r?.tillOnly) setError(t('settingsUpdates.installOnTill'));
      else if (r?.error) setError(String(r.error));
    } catch (e: any) {
      setError(String(e?.message || t('settingsUpdates.errorInstall')));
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
          <div className="text-[13px] font-medium text-[color:var(--pos-fg)]">
            {label}
          </div>
          <div className="mt-0.5 text-[12px] text-[color:var(--pos-fg-muted)]">
            {status?.currentVersion
              ? t('settingsUpdates.current', { version: status.currentVersion })
              : null}
          </div>
        </div>
        <div className="shrink-0 text-right text-[12px] text-[color:var(--pos-fg-muted)]">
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
            <div className="text-[13px] font-medium text-[color:var(--pos-fg)]">
              {t('settingsUpdates.appKds')}
            </div>
            <div className="mt-0.5 text-[12px] text-[color:var(--pos-fg-muted)]">
              {t('settingsUpdates.kdsHint')}
            </div>
          </div>
          <div className="shrink-0 text-right text-[12px] text-[color:var(--pos-fg-muted)]">
            {kdsSentAt
              ? t('settingsUpdates.kdsSent')
              : t('settingsUpdates.kdsIdle')}
          </div>
        </div>

        {progress !== null && (
          <div className="mt-4">
            <div className="mb-1 text-[12px] text-gray-500">
              {t('settingsUpdates.downloading', {
                percent: Math.round(progress),
              })}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-700">
              <div
                className="h-1.5 rounded-full bg-blue-400 transition-all duration-300"
                style={{
                  width: `${Math.max(0, Math.min(100, progress))}%`,
                }}
              />
            </div>
          </div>
        )}

        {lastCheckedAt && (
          <div className="mt-3 text-[12px] text-gray-500">
            {t('common.lastChecked', {
              time: new Date(lastCheckedAt).toLocaleString(),
            })}
          </div>
        )}
      </SettingsCard>
      <TillLogCard />
    </div>
  );
}

/** Download the till's log file for support (`/admin/till-log`). */
function TillLogCard() {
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

function BillingSettings() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<any>(null);
  const setErr = useStatusToast('error');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setErr(null);
    setLoading(true);
    try {
      const s = await (window.api.license?.getStatus?.() ??
        window.api.billing.getStatus());
      setStatus(s);
    } catch (e: any) {
      setErr(String(e?.message || t('settingsBilling.loadFailed')));
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const licensed = Boolean(status?.licensed) || status?.required === false;
  const st = String(
    status?.status || (licensed ? 'ACTIVE' : 'PAUSED'),
  ).toUpperCase();
  const periodEnd = status?.currentPeriodEnd
    ? new Date(status.currentPeriodEnd).toLocaleString()
    : null;
  const email = String(status?.email || '');
  const key = String(status?.key || '');

  async function openUrl(url?: string | null) {
    const u = String(url || '').trim();
    if (!u) return;
    await window.api.system
      ?.openExternal?.(u)
      .catch(() => window.open(u, '_blank', 'noopener,noreferrer'));
  }

  async function manageBilling() {
    setBusy(true);
    setErr(null);
    try {
      const r = await (window.api.license?.createPortalSession?.() ??
        window.api.billing.createPortalSession?.());
      if (r?.error) {
        setErr(String(r.error));
        return;
      }
      await openUrl(r?.url);
    } catch (e: any) {
      setErr(String(e?.message || t('settingsBilling.portalFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
    } catch {
      // ignore
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsBilling.title')}
        description={t('settingsBilling.help')}
        actions={
          <KebabMenu
            label={t('common.moreActions')}
            items={[
              {
                label: t('settingsBilling.manage'),
                onSelect: () => void manageBilling(),
                disabled: busy || !key,
              },
              {
                label: t('settingsBilling.refresh'),
                onSelect: () => void refresh(),
              },
              {
                label: t('settingsBilling.copy'),
                onSelect: () => void copyKey(),
                hidden: !key,
              },
            ]}
          />
        }
      />

      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : (
        <SettingsCard>
          {!status?.required && !status?.billingConfigured ? (
            <div className="text-[13px] text-gray-400">
              {t('settingsBilling.notRequired')}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    st === 'ACTIVE'
                      ? 'accent'
                      : st === 'PAST_DUE'
                        ? 'warn'
                        : 'danger'
                  }
                  dot
                >
                  {st === 'ACTIVE'
                    ? t('settingsBilling.active')
                    : st === 'PAST_DUE'
                      ? t('settingsBilling.paymentRequired')
                      : t('settingsBilling.paused')}
                </Badge>
                {periodEnd && (
                  <span className="text-[12px] text-gray-500">
                    {t('settingsBilling.periodEnds', { when: periodEnd })}
                  </span>
                )}
              </div>
              {email && (
                <div className="text-[13px]">
                  <span className="text-gray-500">
                    {t('settingsBilling.email')}
                  </span>
                  {email}
                </div>
              )}
              {key && (
                <div>
                  <div className="mb-1 text-[12px] text-gray-500">
                    {t('settingsBilling.licenseKey')}
                  </div>
                  <code className="block break-all rounded-md bg-black/30 px-2.5 py-2 text-[12px]">
                    {key}
                  </code>
                </div>
              )}
            </div>
          )}
        </SettingsCard>
      )}

      {status?.message ? (
        <div className="mt-2">
          <SettingsStatus>{String(status.message)}</SettingsStatus>
        </div>
      ) : null}
    </div>
  );
}

function PreferencesSettings() {
  const [loading, setLoading] = useState(true);
  const hasReservations = useLicenseCapabilities((s) => s.hasReservations);
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [currency, setCurrency] = useState<string>('EUR');
  const [eurExchangeRate, setEurExchangeRate] = useState('');
  const [language, setLanguage] = useState<'en' | 'sq'>('en');
  const [theme, setTheme] = useState<PosUiTheme>('dark');
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [value, setValue] = useState<string>('10');
  const [requireMgrDiscount, setRequireMgrDiscount] = useState(true);
  const [requireMgrVoid, setRequireMgrVoid] = useState(true);
  const [idleLockMins, setIdleLockMins] = useState<0 | 2 | 5 | 10 | 15 | 30>(
    10,
  );
  const [requireMgrServiceRemoval, setRequireMgrServiceRemoval] =
    useState(true);
  const [autoCloseShiftEnabled, setAutoCloseShiftEnabled] = useState(false);
  const [autoCloseShiftHours, setAutoCloseShiftHours] = useState<12 | 24>(12);
  const [overdueTablesHours, setOverdueTablesHours] = useState<
    6 | 12 | 24 | 48
  >(12);
  const [overdueTablesAction, setOverdueTablesAction] = useState<
    'remind' | 'void'
  >('remind');
  const [captureClockInOut, setCaptureClockInOut] = useState(true);
  const [cashCountOut, setCashCountOut] = useState(false);
  const [blockShiftReopenEnabled, setBlockShiftReopenEnabled] = useState(false);
  const [blockShiftReopenHours, setBlockShiftReopenHours] = useState<
    2 | 4 | 8 | 12 | 24
  >(12);
  const [reservationNoShowEnabled, setReservationNoShowEnabled] =
    useState(false);
  const [reservationNoShowMinutes, setReservationNoShowMinutes] =
    useState<number>(20);
  const setStatus = useStatusToast();
  const { t } = useTranslation();

  type PrefDraft = {
    currency: string;
    eurExchangeRate: string;
    language: 'en' | 'sq';
    theme: PosUiTheme;
    enabled: boolean;
    mode: 'PERCENT' | 'AMOUNT';
    value: string;
    requireMgrDiscount: boolean;
    requireMgrVoid: boolean;
    idleLockMins: 0 | 2 | 5 | 10 | 15 | 30;
    requireMgrServiceRemoval: boolean;
    captureClockInOut: boolean;
    cashCountOut: boolean;
    blockShiftReopenEnabled: boolean;
    blockShiftReopenHours: 2 | 4 | 8 | 12 | 24;
    autoCloseShiftEnabled: boolean;
    autoCloseShiftHours: 12 | 24;
    overdueTablesHours: 6 | 12 | 24 | 48;
    overdueTablesAction: 'remind' | 'void';
    reservationNoShowEnabled: boolean;
    reservationNoShowMinutes: number;
  };

  const draftRef = useRef<PrefDraft>({
    currency: 'EUR',
    eurExchangeRate: '',
    language: 'en',
    theme: 'dark',
    enabled: false,
    mode: 'PERCENT',
    value: '10',
    requireMgrDiscount: true,
    requireMgrVoid: true,
    idleLockMins: 10,
    requireMgrServiceRemoval: true,
    captureClockInOut: true,
    cashCountOut: false,
    blockShiftReopenEnabled: false,
    blockShiftReopenHours: 12,
    autoCloseShiftEnabled: false,
    autoCloseShiftHours: 12,
    overdueTablesHours: 12,
    overdueTablesAction: 'remind',
    reservationNoShowEnabled: false,
    reservationNoShowMinutes: 20,
  });
  const lastSavedRef = useRef('');
  // Set once the stored settings are on screen. Until then every field
  // shows a default, and saving would write those defaults over the real
  // settings (a lek till switched to EUR after one failed read).
  const loadedRef = useRef(false);
  const debounceRef = useRef<number | null>(null);

  draftRef.current = {
    currency,
    eurExchangeRate,
    language,
    theme,
    enabled,
    mode,
    value,
    requireMgrDiscount,
    requireMgrVoid,
    idleLockMins,
    requireMgrServiceRemoval,
    captureClockInOut,
    cashCountOut,
    blockShiftReopenEnabled,
    blockShiftReopenHours,
    autoCloseShiftEnabled,
    autoCloseShiftHours,
    overdueTablesHours,
    overdueTablesAction,
    reservationNoShowEnabled,
    reservationNoShowMinutes,
  };

  const persistDraft = useCallback(
    async (next: PrefDraft) => {
      if (!loadedRef.current) {
        setStatus(t('preferences.loadFailed'), 'error');
        return;
      }
      const cur = String(next.currency || '')
        .trim()
        .toUpperCase();
      if (!/^[A-Z]{3}$/.test(cur)) {
        setStatus(t('preferences.currencyInvalid'), 'warn');
        return;
      }
      const eurRaw = String(next.eurExchangeRate || '').trim();
      let eurRate: number | null = null;
      if (eurRaw) {
        eurRate = Number(eurRaw.replace(',', '.'));
        if (!Number.isFinite(eurRate) || eurRate <= 0) {
          setStatus(t('preferences.eurExchangeRateInvalid'), 'warn');
          return;
        }
      }
      const n = Number(String(next.value).replace(',', '.'));
      if (!Number.isFinite(n) || n < 0) {
        setStatus(t('preferences.invalidAmount'), 'warn');
        return;
      }
      const noShowMins = Math.max(
        5,
        Math.min(240, Math.round(Number(next.reservationNoShowMinutes) || 0)),
      );
      if (
        next.reservationNoShowEnabled &&
        (!Number.isFinite(noShowMins) || noShowMins < 5)
      ) {
        setStatus(t('preferences.noShowGrace'), 'warn');
        return;
      }
      const payload = {
        currency: cur,
        // Still stored under fiscal so easyPos invoice exRate keeps working.
        fiscal: { eurExchangeRate: eurRate },
        security: {
          idleLockMinutes: next.idleLockMins,
          approvals: {
            requireManagerPinForDiscount: next.requireMgrDiscount,
            requireManagerPinForVoid: next.requireMgrVoid,
            requireManagerPinForServiceChargeRemoval:
              next.requireMgrServiceRemoval,
          },
        },
        preferences: {
          language: next.language,
          theme: next.theme,
          serviceCharge: { enabled: next.enabled, mode: next.mode, value: n },
          captureClockInOut: next.captureClockInOut,
          cashCountAtClockOut: next.captureClockInOut
            ? next.cashCountOut
            : false,
          blockShiftReopen: {
            enabled: next.captureClockInOut
              ? next.blockShiftReopenEnabled
              : false,
            hours: next.blockShiftReopenHours,
          },
          autoCloseShift: {
            enabled: next.autoCloseShiftEnabled,
            hours: next.autoCloseShiftHours,
          },
          overdueTables: {
            hours: next.overdueTablesHours,
            action: next.overdueTablesAction,
          },
          reservationAutoNoShow: {
            enabled: next.reservationNoShowEnabled,
            minutes: noShowMins,
          },
        },
      };
      const key = JSON.stringify(payload);
      if (key === lastSavedRef.current) return;
      lastSavedRef.current = key;
      try {
        await window.api.settings.update(payload as any);
        try {
          document.documentElement.lang = next.language === 'sq' ? 'sq' : 'en';
        } catch {
          // ignore
        }
        try {
          window.dispatchEvent(
            new CustomEvent('pos:localeChanged', {
              detail: { lng: next.language },
            }),
          );
          applyPosUiTheme(next.theme);
          window.dispatchEvent(
            new CustomEvent('pos:themeChanged', {
              detail: { theme: next.theme },
            }),
          );
          window.dispatchEvent(
            new CustomEvent('pos:settingsChanged', {
              detail: {
                theme: next.theme,
                captureClockInOut: next.captureClockInOut,
              },
            }),
          );
        } catch {
          // ignore non-browser
        }
      } catch (e: any) {
        lastSavedRef.current = '';
        setStatus(String(e?.message || t('preferences.saveFailed')), 'error');
      }
    },
    [setStatus, t],
  );

  const persistImmediate = useCallback(
    (patch: Partial<PrefDraft> = {}) => {
      if (debounceRef.current != null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      const next = { ...draftRef.current, ...patch };
      draftRef.current = next;
      void persistDraft(next);
    },
    [persistDraft],
  );

  const persistDebounced = useCallback(
    (patch: Partial<PrefDraft> = {}) => {
      const next = { ...draftRef.current, ...patch };
      draftRef.current = next;
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null;
        void persistDraft(draftRef.current);
      }, 400);
    },
    [persistDraft],
  );

  useEffect(() => {
    return () => {
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const s: any = await window.api.settings.get().catch(() => null);
        if (!s) {
          setStatus(t('preferences.loadFailed'), 'error');
          return;
        }
        const cur =
          String((s as any)?.currency || 'EUR')
            .trim()
            .toUpperCase() || 'EUR';
        setCurrency(cur);
        const fiscal = (s as any)?.fiscal || {};
        setEurExchangeRate(
          fiscal.eurExchangeRate != null &&
            Number.isFinite(Number(fiscal.eurExchangeRate))
            ? String(fiscal.eurExchangeRate)
            : '',
        );
        const lang = String(
          (s as any)?.preferences?.language || 'en',
        ).toLowerCase();
        setLanguage(lang === 'sq' ? 'sq' : 'en');
        setTheme(normalizePosUiTheme((s as any)?.preferences?.theme));
        try {
          document.documentElement.lang = lang === 'sq' ? 'sq' : 'en';
        } catch {
          // ignore non-browser
        }
        const sc = (s as any)?.preferences?.serviceCharge || {};
        setEnabled(Boolean(sc.enabled));
        const m = String(sc.mode || 'PERCENT').toUpperCase();
        setMode(m === 'AMOUNT' ? 'AMOUNT' : 'PERCENT');
        setValue(sc.value != null ? String(sc.value) : '10');
        const approvals = (s as any)?.security?.approvals || {};
        setRequireMgrDiscount(approvals.requireManagerPinForDiscount !== false);
        setRequireMgrVoid(approvals.requireManagerPinForVoid !== false);
        setIdleLockMins(idleLockMinutes(s));
        setRequireMgrServiceRemoval(
          approvals.requireManagerPinForServiceChargeRemoval !== false,
        );
        const acs = (s as any)?.preferences?.autoCloseShift || {};
        setCaptureClockInOut(
          (s as any)?.preferences?.captureClockInOut !== false,
        );
        setCashCountOut((s as any)?.preferences?.cashCountAtClockOut === true);
        const bsr = (s as any)?.preferences?.blockShiftReopen || {};
        setBlockShiftReopenEnabled(Boolean(bsr.enabled));
        const bh = Number(bsr.hours);
        setBlockShiftReopenHours(
          bh === 2 || bh === 4 || bh === 8 || bh === 24 ? bh : 12,
        );
        setAutoCloseShiftEnabled(Boolean(acs.enabled));
        const h = Number(acs.hours);
        setAutoCloseShiftHours(h === 24 ? 24 : 12);
        const ot = (s as any)?.preferences?.overdueTables || {};
        const oh = Number(ot.hours);
        setOverdueTablesHours(oh === 6 || oh === 24 || oh === 48 ? oh : 12);
        setOverdueTablesAction(ot.action === 'void' ? 'void' : 'remind');
        const rns = (s as any)?.preferences?.reservationAutoNoShow || {};
        setReservationNoShowEnabled(Boolean(rns.enabled));
        const noShowMin = Number(rns.minutes);
        // Stored value is clamped to a safe range on save, but be defensive here.
        setReservationNoShowMinutes(
          Number.isFinite(noShowMin) && noShowMin >= 5 && noShowMin <= 240
            ? Math.round(noShowMin)
            : 20,
        );
        loadedRef.current = true;
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div>
      <SettingsHeader title={t('preferences.title')} />
      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : (
        <div className="space-y-3">
          <SettingsCard
            title={t('preferences.currency')}
            description={t('preferences.currencyHelp')}
          >
            <Select
              className="max-w-[180px]"
              value={currency}
              onChange={(e) => {
                const next = String(e.target.value || '').toUpperCase();
                setCurrency(next);
                persistImmediate({ currency: next });
              }}
            >
              <option value="EUR">EUR</option>
              <option value="QAR">QAR</option>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="AED">AED</option>
              <option value="ALL">ALL</option>
            </Select>
          </SettingsCard>

          <SettingsCard
            title={t('preferences.eurExchangeRate')}
            description={t('preferences.eurExchangeRateHelp')}
          >
            <Input
              className="max-w-[180px]"
              value={eurExchangeRate}
              onChange={(e) => {
                const next = e.target.value;
                setEurExchangeRate(next);
                persistDebounced({ eurExchangeRate: next });
              }}
              placeholder="100.5"
              inputMode="decimal"
            />
          </SettingsCard>

          <SettingsCard
            title={t('preferences.languages')}
            description={t(
              hasTables
                ? 'preferences.languagesHelp'
                : 'preferences.languagesHelpStore',
            )}
          >
            <Select
              className="max-w-xs"
              value={language}
              onChange={(e) => {
                const next = e.target.value === 'sq' ? 'sq' : 'en';
                setLanguage(next);
                persistImmediate({ language: next });
              }}
              aria-label={t('preferences.languages')}
            >
              <option value="en">{t('preferences.langEnglish')}</option>
              <option value="sq">{t('preferences.langAlbanian')}</option>
            </Select>
          </SettingsCard>

          <SettingsCard
            title={t('preferences.appearance')}
            description={t(
              hasTables
                ? 'preferences.appearanceHelp'
                : 'preferences.appearanceHelpStore',
            )}
          >
            <Segmented
              ariaLabel={t('preferences.appearance')}
              value={theme}
              onChange={(next) => {
                setTheme(next);
                applyPosUiTheme(next);
                persistImmediate({ theme: next });
              }}
              options={[
                { value: 'dark', label: t('preferences.themeDark') },
                { value: 'light', label: t('preferences.themeLight') },
              ]}
            />
          </SettingsCard>

          <SettingsCard
            title={t('preferences.idleLockTitle')}
            description={t('preferences.idleLockHelp')}
          >
            <Segmented
              block
              value={idleLockMins}
              onChange={(next) => {
                setIdleLockMins(next);
                persistImmediate({ idleLockMins: next });
              }}
              ariaLabel={t('preferences.idleLockTitle')}
              options={[
                { value: 0, label: t('preferences.idleLockOff') },
                { value: 2, label: t('preferences.minutesN', { n: 2 }) },
                { value: 5, label: t('preferences.minutesN', { n: 5 }) },
                { value: 10, label: t('preferences.minutesN', { n: 10 }) },
                { value: 15, label: t('preferences.minutesN', { n: 15 }) },
                { value: 30, label: t('preferences.minutesN', { n: 30 }) },
              ]}
            />
          </SettingsCard>

          <SettingsCard
            title={t('preferences.approvalsTitle')}
            description={t(
              hasTables
                ? 'preferences.approvalsHelp'
                : 'preferences.approvalsHelpStore',
            )}
          >
            <div className="space-y-4">
              <SettingsToggleRow
                title={t('preferences.requirePinDiscount')}
                description={t('preferences.requirePinDiscountHelp')}
                checked={requireMgrDiscount}
                onChange={(next) => {
                  setRequireMgrDiscount(next);
                  persistImmediate({ requireMgrDiscount: next });
                }}
                label={t('preferences.requirePinDiscount')}
              />
              <SettingsToggleRow
                title={t('preferences.requirePinVoids')}
                description={t('preferences.requirePinVoidsHelp')}
                checked={requireMgrVoid}
                onChange={(next) => {
                  setRequireMgrVoid(next);
                  persistImmediate({ requireMgrVoid: next });
                }}
                label={t('preferences.requirePinVoids')}
              />
              {hasTables ? (
                <SettingsToggleRow
                  title={t('preferences.requirePinService')}
                  description={t('preferences.requirePinServiceHelp')}
                  checked={requireMgrServiceRemoval}
                  onChange={(next) => {
                    setRequireMgrServiceRemoval(next);
                    persistImmediate({ requireMgrServiceRemoval: next });
                  }}
                  label={t('preferences.requirePinService')}
                />
              ) : null}
            </div>
          </SettingsCard>

          <SettingsCard
            title={t(
              hasTables
                ? 'preferences.captureClockTitle'
                : 'preferences.captureClockTitleStore',
            )}
            description={t(
              hasTables
                ? 'preferences.captureClockHelp'
                : 'preferences.captureClockHelpStore',
            )}
          >
            <div className="space-y-3">
              <SettingsToggleRow
                title={t('preferences.captureClockEnable')}
                description={t('preferences.captureClockEnableHelp')}
                checked={captureClockInOut}
                onChange={(next) => {
                  setCaptureClockInOut(next);
                  if (!next) setBlockShiftReopenEnabled(false);
                  persistImmediate({
                    captureClockInOut: next,
                    ...(next ? {} : { blockShiftReopenEnabled: false }),
                  });
                }}
                label={t('preferences.captureClockEnable')}
              />
              <SettingsToggleRow
                title={t('preferences.cashCountTitle')}
                description={t('preferences.cashCountHelp')}
                checked={captureClockInOut && cashCountOut}
                disabled={!captureClockInOut}
                onChange={(next) => {
                  setCashCountOut(next);
                  persistImmediate({ cashCountOut: next });
                }}
                label={t('preferences.cashCountTitle')}
              />
              <SettingsToggleRow
                title={t('preferences.blockShiftReopenEnable')}
                description={t(
                  hasTables
                    ? 'preferences.blockShiftReopenEnableHelp'
                    : 'preferences.blockShiftReopenEnableHelpStore',
                )}
                checked={blockShiftReopenEnabled && captureClockInOut}
                disabled={!captureClockInOut}
                onChange={(next) => {
                  if (!captureClockInOut) return;
                  setBlockShiftReopenEnabled(next);
                  persistImmediate({ blockShiftReopenEnabled: next });
                }}
                label={t('preferences.blockShiftReopenEnable')}
              />
              <div
                className={
                  captureClockInOut && blockShiftReopenEnabled
                    ? ''
                    : 'pointer-events-none opacity-45'
                }
              >
                <div className="mb-2 text-[13px] font-medium text-[color:var(--pos-fg)]">
                  {t('preferences.blockShiftReopenHours')}
                </div>
                <p className="mb-2 text-[12px] leading-snug text-[color:var(--pos-fg-muted)]">
                  {t('preferences.blockShiftReopenHoursHelp')}
                </p>
                <Segmented
                  block
                  value={blockShiftReopenHours}
                  onChange={(next) => {
                    setBlockShiftReopenHours(next);
                    persistImmediate({ blockShiftReopenHours: next });
                  }}
                  ariaLabel={t('preferences.blockShiftReopenHours')}
                  options={[
                    {
                      value: 2,
                      label: t('preferences.hours2'),
                      disabled: !captureClockInOut || !blockShiftReopenEnabled,
                    },
                    {
                      value: 4,
                      label: t('preferences.hours4'),
                      disabled: !captureClockInOut || !blockShiftReopenEnabled,
                    },
                    {
                      value: 8,
                      label: t('preferences.hours8'),
                      disabled: !captureClockInOut || !blockShiftReopenEnabled,
                    },
                    {
                      value: 12,
                      label: t('preferences.hours12'),
                      disabled: !captureClockInOut || !blockShiftReopenEnabled,
                    },
                    {
                      value: 24,
                      label: t('preferences.hours24'),
                      disabled: !captureClockInOut || !blockShiftReopenEnabled,
                    },
                  ]}
                />
              </div>
            </div>
          </SettingsCard>

          <SettingsCard
            title={t(
              hasTables
                ? 'preferences.autoCloseTitle'
                : 'preferences.autoCloseTitleStore',
            )}
            description={t(
              hasTables
                ? 'preferences.autoCloseHelp'
                : 'preferences.autoCloseHelpStore',
            )}
          >
            <div className="space-y-3">
              <SettingsToggleRow
                title={t('preferences.autoCloseEnable')}
                description={t('preferences.autoCloseEnableHelp')}
                checked={autoCloseShiftEnabled}
                onChange={(next) => {
                  setAutoCloseShiftEnabled(next);
                  persistImmediate({ autoCloseShiftEnabled: next });
                }}
                label={t('preferences.autoCloseEnable')}
              />
              <Segmented
                block
                value={autoCloseShiftHours}
                onChange={(next) => {
                  setAutoCloseShiftHours(next);
                  persistImmediate({ autoCloseShiftHours: next });
                }}
                ariaLabel={t('preferences.autoCloseTitle')}
                options={[
                  {
                    value: 12,
                    label: t('preferences.hours12'),
                    disabled: !autoCloseShiftEnabled,
                  },
                  {
                    value: 24,
                    label: t('preferences.hours24'),
                    disabled: !autoCloseShiftEnabled,
                  },
                ]}
              />
            </div>
          </SettingsCard>

          {hasTables ? (
            <SettingsCard
              title={t('preferences.overdueTitle')}
              description={t('preferences.overdueHelp')}
            >
              <div className="space-y-3">
                <Segmented
                  block
                  value={overdueTablesHours}
                  onChange={(next) => {
                    setOverdueTablesHours(next);
                    persistImmediate({ overdueTablesHours: next });
                  }}
                  ariaLabel={t('preferences.overdueTitle')}
                  options={[
                    { value: 6, label: t('preferences.hours6') },
                    { value: 12, label: t('preferences.hours12') },
                    { value: 24, label: t('preferences.hours24') },
                    { value: 48, label: t('preferences.hours48') },
                  ]}
                />
                <Segmented
                  block
                  value={overdueTablesAction}
                  onChange={(next) => {
                    setOverdueTablesAction(next);
                    persistImmediate({ overdueTablesAction: next });
                  }}
                  ariaLabel={t('preferences.overdueActionLabel')}
                  options={[
                    {
                      value: 'remind',
                      label: t('preferences.overdueRemind'),
                    },
                    { value: 'void', label: t('preferences.overdueVoid') },
                  ]}
                />
                <p className="text-[12px] text-gray-400">
                  {overdueTablesAction === 'void'
                    ? t('preferences.overdueVoidHelp')
                    : t('preferences.overdueRemindHelp')}
                </p>
              </div>
            </SettingsCard>
          ) : null}

          {hasReservations ? (
            <SettingsCard
              title={t('preferences.autoNoShowTitle')}
              description={t('preferences.autoNoShowHelp')}
            >
              <div className="space-y-3">
                <SettingsToggleRow
                  title={t('preferences.autoNoShowEnable')}
                  description={t('preferences.autoNoShowEnableHelp')}
                  checked={reservationNoShowEnabled}
                  onChange={(next) => {
                    setReservationNoShowEnabled(next);
                    persistImmediate({ reservationNoShowEnabled: next });
                  }}
                  label={t('preferences.autoNoShowEnable')}
                />
                <Segmented
                  block
                  value={reservationNoShowMinutes}
                  onChange={(next) => {
                    setReservationNoShowMinutes(next);
                    persistImmediate({ reservationNoShowMinutes: next });
                  }}
                  ariaLabel={t('preferences.autoNoShowTitle')}
                  options={[10, 15, 20, 30, 45, 60].map((p) => ({
                    value: p,
                    label: t('preferences.minutesShort', { count: p }),
                    disabled: !reservationNoShowEnabled,
                  }))}
                />
                <Field
                  label={t('preferences.customGrace')}
                  hint={t('preferences.graceRange')}
                >
                  <Input
                    type="number"
                    min={5}
                    max={240}
                    step={5}
                    className="max-w-[120px]"
                    disabled={!reservationNoShowEnabled}
                    value={reservationNoShowMinutes}
                    onChange={(e) => {
                      const next = Math.max(
                        5,
                        Math.min(240, Number(e.target.value) || 0),
                      );
                      setReservationNoShowMinutes(next);
                      persistDebounced({ reservationNoShowMinutes: next });
                    }}
                    onBlur={() => persistImmediate()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                  />
                </Field>
              </div>
            </SettingsCard>
          ) : null}

          {hasTables ? (
            <SettingsCard
              title={t('preferences.serviceChargeTitle')}
              description={t('preferences.serviceChargeHelp')}
            >
              <div className="space-y-3">
                <SettingsToggleRow
                  title={t('preferences.serviceChargeEnable')}
                  checked={enabled}
                  onChange={(next) => {
                    setEnabled(next);
                    persistImmediate({ enabled: next });
                  }}
                  label={t('preferences.serviceChargeEnable')}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Segmented
                    value={mode}
                    onChange={(next) => {
                      setMode(next);
                      persistImmediate({ mode: next });
                    }}
                    ariaLabel={t('preferences.serviceChargeTitle')}
                    options={[
                      {
                        value: 'PERCENT',
                        label: '%',
                        disabled: !enabled,
                      },
                      {
                        value: 'AMOUNT',
                        label: t('preferences.fixedAmount'),
                        disabled: !enabled,
                      },
                    ]}
                  />
                  <Input
                    className="max-w-[140px]"
                    disabled={!enabled}
                    placeholder={
                      mode === 'PERCENT'
                        ? t('order.discountPlaceholderPercent')
                        : t('order.discountPlaceholderAmount')
                    }
                    value={value}
                    onChange={(e) => {
                      setValue(e.target.value);
                      persistDebounced({ value: e.target.value });
                    }}
                    onBlur={() => persistImmediate()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                  />
                </div>
              </div>
            </SettingsCard>
          ) : null}
        </div>
      )}
    </div>
  );
}

function FiscalSettings() {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<'easypos'>('easypos');
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:8080');
  const [authToken, setAuthToken] = useState('');
  // Which easyPos service a newly entered token is for (QA v0.2.103, #8).
  const [tokenEnvironment, setTokenEnvironment] = useState<'' | 'dev' | 'prod'>(
    '',
  );
  const [authTokenConfigured, setAuthTokenConfigured] = useState(false);
  const [integrationApp, setIntegrationApp] = useState('');
  const [defaultOperatorId, setDefaultOperatorId] = useState('');
  // Each staff member's own operator code (QA round 6); blank = default.
  const [operatorCodes, setOperatorCodes] = useState<Record<string, string>>(
    {},
  );
  const [operatorStaff, setOperatorStaff] = useState<
    Array<{ id: number; displayName: string }>
  >([]);
  const [nipt, setNipt] = useState('');
  const [defaultSoldIn, setDefaultSoldIn] = useState('XPP');
  const [cloudFallbackArticleId, setCloudFallbackArticleId] = useState('');
  const [openingFloat, setOpeningFloat] = useState('');
  const [nonVatBusiness, setNonVatBusiness] = useState(false);
  const [storedVat, setStoredVat] = useState<Record<string, unknown>>({});
  const [posCurrency, setPosCurrency] = useState('');
  // Save and both tests write the whole fiscal block. Before the stored one
  // is loaded that block is defaults: fiscalization off, NIPT blank, the
  // VAT band setup gone.
  const fiscalLoadedRef = useRef(false);
  const setStatus = useStatusToast();
  const [testing, setTesting] = useState(false);
  const [testingMinimal, setTestingMinimal] = useState(false);
  const [tokenHint, setTokenHint] = useState<{
    configured: boolean;
    suffix?: string;
    tokenId?: string;
    deviceTail?: string;
  } | null>(null);
  const { t } = useTranslation();

  async function refreshTokenHint() {
    const hint = await window.api.settings
      .getFiscalTokenHint?.()
      .catch(() => null);
    if (hint) setTokenHint(hint);
  }

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const s: any = await window.api.settings.get().catch(() => null);
        if (!s) {
          setStatus(t('fiscal.loadFailed'), 'error');
          return;
        }
        const fiscal = (s as any)?.fiscal || {};
        setEnabled(Boolean(fiscal.enabled));
        setProvider(fiscal.provider === 'easypos' ? 'easypos' : 'easypos');
        setBaseUrl(String(fiscal.baseUrl || 'http://127.0.0.1:8080').trim());
        setAuthTokenConfigured(Boolean(fiscal.authTokenConfigured));
        setAuthToken('');
        setDefaultOperatorId(String(fiscal.defaultOperatorId || '').trim());
        setOperatorCodes(
          fiscal.operatorCodes && typeof fiscal.operatorCodes === 'object'
            ? (fiscal.operatorCodes as Record<string, string>)
            : {},
        );
        void window.api.auth
          .listUsers()
          .then((users: any[]) =>
            setOperatorStaff(
              (Array.isArray(users) ? users : [])
                .filter((u) => u?.active !== false)
                .map((u) => ({
                  id: Number(u.id),
                  displayName: String(u.displayName || ''),
                })),
            ),
          )
          .catch(() => undefined);
        setNipt(String(fiscal.nipt || '').trim());
        setIntegrationApp(String(fiscal.integrationApp || '').trim());
        setDefaultSoldIn(String(fiscal.defaultSoldIn || 'XPP').trim() || 'XPP');
        setCloudFallbackArticleId(
          String(fiscal.cloudFallbackArticleId || '').trim(),
        );
        setOpeningFloat(
          fiscal.openingFloat != null &&
            Number.isFinite(Number(fiscal.openingFloat))
            ? String(fiscal.openingFloat)
            : '',
        );
        const vat =
          fiscal.vat && typeof fiscal.vat === 'object' ? fiscal.vat : {};
        setStoredVat(vat);
        setNonVatBusiness(vat.nonVatBusiness === true);
        setPosCurrency(String((s as any)?.currency || '').toUpperCase());
        fiscalLoadedRef.current = true;
      } finally {
        setLoading(false);
      }
      await refreshTokenHint();
    })();
  }, []);

  /**
   * The fiscal settings block, assembled in one place.
   *
   * Saving, the connection test and the minimal-invoice test each write the
   * whole block, and they had four separate copies of it. A field added to
   * some but not all of them is silently dropped the next time one of the
   * others runs, which is a setting that un-sets itself when someone
   * presses Test.
   */
  function fiscalPayload(options: { enabled: boolean; withToken?: boolean }) {
    const url = String(baseUrl || '')
      .trim()
      .replace(/\/+$/g, '');
    const float = String(openingFloat || '').trim();
    return {
      enabled: options.enabled,
      provider,
      baseUrl: url || 'http://127.0.0.1:8080',
      ...(options.withToken !== false && authToken.trim()
        ? {
            authToken: authToken.trim(),
            ...(tokenEnvironment ? { tokenEnvironment } : {}),
          }
        : {}),
      integrationApp: String(integrationApp || '').trim() || undefined,
      defaultOperatorId: String(defaultOperatorId || '').trim() || undefined,
      operatorCodes: Object.fromEntries(
        Object.entries(operatorCodes)
          .map(([id, code]) => [id, String(code || '').trim()])
          .filter(([, code]) => code),
      ),
      nipt: String(nipt || '').trim() || undefined,
      defaultSoldIn: String(defaultSoldIn || '').trim() || 'XPP',
      cloudFallbackArticleId:
        String(cloudFallbackArticleId || '').trim() || undefined,
      // Blank means no float, not "leave whatever was there" — an empty box
      // has to be able to set the drawer back to zero.
      openingFloat: float ? Number(float.replace(',', '.')) : 0,
      // A seller outside the VAT scheme files every line at band A, and a
      // 0% line means A for them rather than C (exempt supply).
      vat: {
        ...storedVat,
        nonVatBusiness,
        zeroRateCode: nonVatBusiness
          ? 'A'
          : storedVat.zeroRateCode === 'A'
            ? 'A'
            : 'C',
      },
    };
  }

  /** False (and says so) while the stored fiscal block is not on screen. */
  function fiscalReady(): boolean {
    if (fiscalLoadedRef.current) return true;
    setStatus(t('fiscal.loadFailed'), 'error');
    return false;
  }

  async function save() {
    if (!fiscalReady()) return;
    const url = String(baseUrl || '')
      .trim()
      .replace(/\/+$/g, '');
    const cloud = /api\.(dev\.)?easypos\.al/i.test(url);
    if (enabled && !url) {
      setStatus(t('fiscal.baseUrlRequired'), 'warn');
      return;
    }
    if (enabled && !authToken && !authTokenConfigured) {
      setStatus(t('fiscal.authTokenRequired'), 'warn');
      return;
    }
    if (enabled && cloud && !String(integrationApp || '').trim()) {
      setStatus(t('fiscal.integrationAppRequired'), 'warn');
      return;
    }
    if (enabled && cloud && !String(defaultOperatorId || '').trim()) {
      setStatus(t('fiscal.operatorIdRequired'), 'warn');
      return;
    }
    const op = String(defaultOperatorId || '').trim();
    if (enabled && cloud && op === 'gh537ez200') {
      setStatus(t('fiscal.operatorIdTypo'), 'warn');
      return;
    }
    await window.api.settings.update({
      fiscal: fiscalPayload({ enabled }),
    } as any);
    const latest: any = await window.api.settings.get().catch(() => null);
    setAuthTokenConfigured(Boolean(latest?.fiscal?.authTokenConfigured));
    setAuthToken('');
    setStatus(t('fiscal.saved'));
    try {
      window.dispatchEvent(new CustomEvent('pos:settingsChanged'));
    } catch {
      // ignore
    }
    await refreshTokenHint();
  }

  async function testMinimalInvoice() {
    if (!fiscalReady()) return;
    setTestingMinimal(true);
    try {
      if (!window.api.settings.testFiscalMinimalInvoice) {
        setStatus(t('fiscal.testMinimalUnavailable'), 'warn');
        return;
      }
      if (authToken.trim()) {
        await window.api.settings.update({
          fiscal: fiscalPayload({ enabled: true }),
        } as any);
        setAuthTokenConfigured(true);
        setAuthToken('');
        setEnabled(true);
        await refreshTokenHint();
      }
      const r = await window.api.settings.testFiscalMinimalInvoice?.();
      if (r?.ok) {
        setStatus(r.message || t('fiscal.testMinimalOk'));
      } else {
        setStatus(r?.message || t('fiscal.testMinimalFailed'), 'error');
      }
    } catch (e: any) {
      setStatus(String(e?.message || t('fiscal.testMinimalFailed')), 'error');
    } finally {
      setTestingMinimal(false);
    }
  }

  async function testConnection() {
    if (!fiscalReady()) return;
    setTesting(true);
    try {
      if (authToken.trim()) {
        await window.api.settings.update({
          fiscal: fiscalPayload({ enabled: true }),
        } as any);
        setAuthTokenConfigured(true);
        setAuthToken('');
        setEnabled(true);
      } else if (!enabled) {
        await window.api.settings.update({
          fiscal: fiscalPayload({ enabled: true, withToken: false }),
        } as any);
        setEnabled(true);
      }
      const r = await window.api.settings.testFiscalConnection?.();
      if (r?.ok) {
        const key = r.messageKey ? `fiscal.${r.messageKey}` : null;
        setStatus(
          key && key.startsWith('fiscal.')
            ? t(key as any)
            : r.message || t('fiscal.testOk'),
        );
      } else {
        setStatus(r?.message || t('fiscal.testFailed'), 'error');
      }
    } catch (e: any) {
      setStatus(String(e?.message || t('fiscal.testFailed')), 'error');
    } finally {
      setTesting(false);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('fiscal.title')}
        actions={
          <>
            <Button variant="primary" onClick={() => void save()}>
              {t('fiscal.save')}
            </Button>
            <KebabMenu
              label={t('common.moreActions')}
              items={[
                {
                  label: testing
                    ? t('fiscal.testing')
                    : t('fiscal.testConnection'),
                  onSelect: () => void testConnection(),
                  disabled: !enabled || testing || testingMinimal,
                },
                {
                  label: testingMinimal
                    ? t('fiscal.testingMinimal')
                    : t('fiscal.testMinimalInvoice'),
                  onSelect: () => void testMinimalInvoice(),
                  // It files a real sale; only the test service may get one.
                  disabled:
                    !enabled ||
                    testing ||
                    testingMinimal ||
                    !isEasyPosDevUrl(baseUrl),
                },
              ]}
            />
          </>
        }
      />
      {/* Unresolved sales come first — they are money waiting on a decision. */}
      <div id="fiscal-review">
        <FiscalReviewPanel />
      </div>
      <SettingsCard
        title={t('fiscal.salesTitle')}
        description={t('fiscal.salesMovedToTickets')}
        actions={
          <Link to="/admin/tickets" className="pos-btn px-2.5 text-[12px]">
            {t('adminLayout.tickets')}
          </Link>
        }
      />
      {loading ? (
        <div className="opacity-70">{t('common.loading')}</div>
      ) : (
        <div className="space-y-4">
          <SettingsCard
            title={t('fiscal.enableTitle')}
            description={t('fiscal.enableHelp')}
          >
            <SettingsToggleRow
              title={t('fiscal.enableLabel')}
              checked={enabled}
              onChange={setEnabled}
              label={t('fiscal.enableLabel')}
            />
          </SettingsCard>

          {enabled && posCurrency && posCurrency !== 'ALL' ? (
            <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
              {t('fiscal.currencyWarning', { currency: posCurrency })}
            </div>
          ) : null}

          <SettingsCard
            title={t('fiscal.nonVatTitle')}
            description={t('fiscal.nonVatHelp')}
          >
            <SettingsToggleRow
              title={t('fiscal.nonVatLabel')}
              checked={nonVatBusiness}
              onChange={setNonVatBusiness}
              label={t('fiscal.nonVatLabel')}
            />
          </SettingsCard>

          <SettingsCard
            title={t('fiscal.middlewareTitle')}
            description={t('fiscal.middlewareHelp')}
          >
            <div className="space-y-3">
              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.provider')}</div>
                <select
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={provider}
                  onChange={(e) =>
                    setProvider(
                      e.target.value === 'easypos' ? 'easypos' : 'easypos',
                    )
                  }
                  disabled={!enabled}
                >
                  <option value="easypos">easyPos</option>
                </select>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.baseUrl')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.dev.easypos.al/fiscalisation-service/v1"
                  disabled={!enabled}
                />
                <div className="text-[11px] opacity-60 mt-1">
                  {t('fiscal.baseUrlHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.authToken')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full"
                  type="password"
                  value={authToken}
                  onChange={(e) => setAuthToken(e.target.value)}
                  placeholder={
                    authTokenConfigured
                      ? t('fiscal.authTokenConfigured')
                      : t('fiscal.authTokenPlaceholder')
                  }
                  disabled={!enabled}
                />
                {authTokenConfigured && !authToken.trim() ? (
                  <div className="text-xs text-emerald-400 mt-1">
                    {t('fiscal.authTokenStored')}
                  </div>
                ) : null}
                {authToken.trim() && /easypos\.al/i.test(baseUrl) ? (
                  <div className="mt-2">
                    <div className="text-xs mb-1">
                      {t('fiscal.tokenEnvironment')}
                    </div>
                    <select
                      className="bg-gray-700 rounded px-3 py-2 w-full"
                      value={tokenEnvironment}
                      onChange={(e) =>
                        setTokenEnvironment(e.target.value as 'dev' | 'prod')
                      }
                      disabled={!enabled}
                    >
                      <option value="" disabled>
                        {t('fiscal.tokenEnvironmentChoose')}
                      </option>
                      <option value="dev">
                        {t('fiscal.tokenEnvironmentDemo')}
                      </option>
                      <option value="prod">
                        {t('fiscal.tokenEnvironmentProd')}
                      </option>
                    </select>
                    <div className="text-[11px] opacity-60 mt-1">
                      {t('fiscal.tokenEnvironmentHelp')}
                    </div>
                  </div>
                ) : null}
                {tokenHint?.configured ? (
                  <div className="text-xs opacity-70 mt-1">
                    {t('fiscal.tokenHint', {
                      suffix: tokenHint.suffix || '—',
                      tokenId: tokenHint.tokenId || '—',
                      deviceTail: tokenHint.deviceTail || '—',
                    })}
                  </div>
                ) : null}
                <div className="text-[11px] opacity-60 mt-1">
                  {t('fiscal.tokenResyncHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.integrationApp')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full"
                  value={integrationApp}
                  onChange={(e) => setIntegrationApp(e.target.value)}
                  placeholder={t('fiscal.integrationAppPlaceholder')}
                  disabled={!enabled}
                />
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.operatorId')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={defaultOperatorId}
                  onChange={(e) => setDefaultOperatorId(e.target.value)}
                  placeholder={t('fiscal.operatorIdPlaceholder')}
                  disabled={!enabled}
                />
                <div className="text-[11px] opacity-60 mt-1">
                  {t('fiscal.operatorIdHelp')}
                </div>
              </label>

              {operatorStaff.length > 0 ? (
                <div className="block">
                  <div className="text-sm mb-1">
                    {t('fiscal.staffOperatorCodes')}
                  </div>
                  <div className="text-[11px] opacity-60 mb-2">
                    {t('fiscal.staffOperatorCodesHelp')}
                  </div>
                  <div className="space-y-1.5">
                    {operatorStaff.map((u) => (
                      <label
                        key={u.id}
                        className="flex items-center gap-3 text-sm"
                      >
                        <span className="w-40 truncate">{u.displayName}</span>
                        <input
                          className="bg-gray-700 rounded px-3 py-1.5 w-full max-w-[12rem]"
                          value={operatorCodes[String(u.id)] || ''}
                          onChange={(e) =>
                            setOperatorCodes((prev) => ({
                              ...prev,
                              [String(u.id)]: e.target.value.trim(),
                            }))
                          }
                          placeholder={defaultOperatorId || 'ab123cd456'}
                          disabled={!enabled}
                          aria-label={`${t('fiscal.staffOperatorCodes')}: ${u.displayName}`}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.nipt')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={nipt}
                  onChange={(e) => setNipt(e.target.value)}
                  placeholder={t('fiscal.niptPlaceholder')}
                  disabled={!enabled}
                />
                <div className="text-[11px] opacity-60 mt-1">
                  {t('fiscal.niptHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.defaultSoldIn')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={defaultSoldIn}
                  onChange={(e) => setDefaultSoldIn(e.target.value)}
                  placeholder="XPP"
                  disabled={!enabled}
                />
                <div className="text-[11px] opacity-60 mt-1">
                  {t('fiscal.defaultSoldInHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">
                  {t('fiscal.cloudFallbackArticleId')}
                </div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={cloudFallbackArticleId}
                  onChange={(e) => setCloudFallbackArticleId(e.target.value)}
                  placeholder="PROD001"
                  disabled={!enabled}
                />
                <div className="text-[11px] opacity-60 mt-1">
                  {t('fiscal.cloudFallbackArticleIdHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.openingFloat')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  placeholder="0"
                  disabled={!enabled}
                />
                <div className="text-[11px] opacity-60 mt-1">
                  {t('fiscal.openingFloatHelp')}
                </div>
              </label>

              {enabled ? <CashDeclarations /> : null}
              <ZReports />
            </div>
          </SettingsCard>
        </div>
      )}
    </div>
  );
}

/**
 * Payments the POS refused to retry because it could not tell whether
 * easyPos had already registered the invoice.
 *
 * Only an admin looking at easyPos can settle these, so the panel asks
 * exactly one question — is the invoice there or not — and makes the
 * consequence of each answer explicit. Both answers are irreversible in
 * practice: "not there" sends the payment again, "there" records it as
 * done forever.
 */
function FiscalReviewPanel() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const [rows, setRows] = useState<FiscalReviewDTO[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [nslf, setNslf] = useState('');
  const [nivf, setNivf] = useState('');
  const setStatus = useStatusToast();

  const supported = Boolean(window.api.settings.listFiscalReviews);

  const load = useCallback(async () => {
    if (!supported) return;
    try {
      setRows((await window.api.settings.listFiscalReviews?.()) ?? []);
    } catch {
      setRows([]);
    }
  }, [supported]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!rows?.length) return;
    const doc = String(params.get('doc') || '')
      .trim()
      .toLowerCase();
    const table = String(params.get('table') || '').trim();
    const area = String(params.get('area') || '').trim();
    const nslf = String(params.get('nslf') || '')
      .trim()
      .toLowerCase();
    const match =
      rows.find((row) => {
        const key = String(row.idempotencyKey || '').toLowerCase();
        return Boolean(doc && key && (key === doc || key.startsWith(doc)));
      }) ||
      rows.find((row) => {
        const have = String(row.nslf || '').toLowerCase();
        return Boolean(
          nslf && have && (have === nslf || have.startsWith(nslf)),
        );
      }) ||
      rows.find(
        (row) =>
          Boolean(table) &&
          String(row.tableLabel || '') === table &&
          (!area || String(row.area || '') === area),
      );
    if (match) setExpanded(match.idempotencyKey);
    const id = match
      ? `fiscal-review-${match.idempotencyKey}`
      : 'fiscal-review';
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({
        block: 'center',
        behavior: 'smooth',
      });
    }, 50);
  }, [rows, params]);

  const resolve = async (
    idempotencyKey: string,
    resolution: 'retry' | 'registered' | 'corrected',
    kind?: string,
  ) => {
    // Sending again an invoice easyPos already filed files the sale twice
    // (QA v0.2.103, H2): make the reviewer confirm they looked first. Not
    // for one easyPos refused or that was never sent: it cannot be filed
    // (QA v0.2.104, #11; the till checks this itself too).
    const definite = kind === 'rejected' || kind === 'not-sent';
    if (
      resolution === 'retry' &&
      !definite &&
      !window.confirm(t('fiscal.reviewRetryConfirm', { docId: idempotencyKey }))
    ) {
      return;
    }
    setBusyKey(idempotencyKey);
    try {
      const r = await window.api.settings.resolveFiscalReview?.({
        idempotencyKey,
        resolution,
        ...(resolution === 'registered'
          ? { nslf: nslf.trim(), nivf: nivf.trim() }
          : {}),
        ...(resolution === 'retry' ? { confirmedNotFiled: true } : {}),
      });
      if (r?.ok)
        setStatus(
          r.outcome === 'filed'
            ? t('fiscal.reviewAlreadyFiled')
            : t('fiscal.reviewResolved'),
        );
      else setStatus(r?.error || t('fiscal.reviewFailed'), 'error');
      setExpanded(null);
      setNslf('');
      setNivf('');
      await load();
    } catch (e: any) {
      setStatus(String(e?.message || t('fiscal.reviewFailed')), 'error');
    } finally {
      setBusyKey(null);
    }
  };

  // Stay out of the way entirely when there is nothing to reconcile.
  if (!supported || !rows || rows.length === 0) return null;

  return (
    <div className="mb-4 rounded border border-amber-600/60 bg-amber-950/30 p-3">
      <div className="font-medium text-amber-300">
        {t('fiscal.reviewTitle')} ({rows.length})
      </div>
      <div className="text-[11px] opacity-80 mt-1 mb-3">
        {t('fiscal.reviewHelp')}
      </div>

      <div className="flex flex-col gap-2">
        {rows.map((row) => {
          const open = expanded === row.idempotencyKey;
          const busy = busyKey === row.idempotencyKey;
          return (
            <div
              key={row.idempotencyKey}
              id={`fiscal-review-${row.idempotencyKey}`}
              className={cn(
                'rounded bg-gray-900/60 p-2 text-xs',
                expanded === row.idempotencyKey && 'ring-1 ring-amber-400/70',
              )}
            >
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <span className="font-medium">
                  {[row.area, row.tableLabel && `Table ${row.tableLabel}`]
                    .filter(Boolean)
                    .join(' ') || '—'}
                </span>
                <span className="rounded bg-amber-900/60 px-1.5 py-0.5 text-[10px] uppercase tracking-wide">
                  {row.kind === 'correction-required'
                    ? t('fiscal.reviewKindCorrection')
                    : row.kind === 'deferred'
                      ? t('fiscal.reviewKindDeferred')
                      : row.kind === 'unrecorded'
                        ? t('fiscal.reviewKindUnrecorded')
                        : row.kind === 'rejected'
                          ? t('fiscal.reviewKindRejected')
                          : row.kind === 'not-sent'
                            ? t('fiscal.reviewKindNotSent')
                            : t('fiscal.reviewKindUnknown')}
                </span>
                {row.total != null ? (
                  <span className="tabular-nums">
                    {makeFormatAmount()(Number(row.total))}
                  </span>
                ) : null}
                <span className="opacity-60">
                  {new Date(row.updatedAt).toLocaleString()}
                </span>
                <span className="opacity-60">
                  {t('fiscal.reviewAttempts', { count: row.attempts })}
                </span>
              </div>
              <div className="mt-1 font-mono break-all opacity-80">
                {t('fiscal.reviewDocId')}: {row.idempotencyKey}
              </div>
              {row.nivf || row.nslf ? (
                <div className="mt-1 font-mono break-all opacity-80">
                  {[
                    row.nivf && `${t('fiscal.reviewNivf')}: ${row.nivf}`,
                    row.nslf && `${t('fiscal.reviewNslf')}: ${row.nslf}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
              ) : null}
              {row.lastError ? (
                <div className="mt-1 opacity-70 break-words">
                  {row.lastError}
                </div>
              ) : null}

              {/* A correction has one honest answer: file it in easyPos,
                  then say so. Retrying or re-recording makes no sense. */}
              {row.kind === 'deferred' ? (
                <div className="mt-2 flex flex-col gap-1 border-t border-gray-700 pt-2 opacity-80">
                  <div>{t('fiscal.reviewDeferredHelp')}</div>
                  {(() => {
                    const end = Date.parse(String(row.deadlineAt || ''));
                    if (!Number.isFinite(end)) return null;
                    const hours = Math.round((end - Date.now()) / 36e5);
                    return (
                      <div>
                        {hours > 0
                          ? t('fiscal.reviewDeferredDeadline', { hours })
                          : t('fiscal.reviewDeferredOverdue')}
                      </div>
                    );
                  })()}
                </div>
              ) : row.kind === 'unrecorded' ? (
                <div className="mt-2 flex flex-col gap-2 border-t border-gray-700 pt-2">
                  <div className="opacity-80">
                    {t('fiscal.reviewUnrecordedHelp')}
                  </div>
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50"
                      onClick={() =>
                        void resolve(row.idempotencyKey, 'corrected')
                      }
                    >
                      {t('fiscal.reviewConfirmCancelled')}
                    </button>
                  </div>
                </div>
              ) : row.kind === 'correction-required' ? (
                <div className="mt-2 flex flex-col gap-2 border-t border-gray-700 pt-2">
                  <div className="opacity-80">
                    {t('fiscal.reviewCorrectionHelp')}
                  </div>
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50"
                      onClick={() =>
                        void resolve(row.idempotencyKey, 'corrected')
                      }
                    >
                      {t('fiscal.reviewConfirmCorrected')}
                    </button>
                  </div>
                </div>
              ) : row.kind === 'not-sent' || row.kind === 'rejected' ? (
                // Certainly not in easyPos (never sent, or refused): no
                // lookup to do, just file it (the till checks this too).
                <div className="mt-2 flex flex-col gap-2 border-t border-gray-700 pt-2">
                  <div className="opacity-80">
                    {row.kind === 'not-sent'
                      ? t('fiscal.reviewNotSentHelp')
                      : t('fiscal.reviewRejectedHelp')}
                  </div>
                  <div>
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50"
                      onClick={() =>
                        void resolve(row.idempotencyKey, 'retry', row.kind)
                      }
                    >
                      {t('fiscal.reviewSendAgain')}
                    </button>
                  </div>
                </div>
              ) : open ? (
                <div className="mt-2 flex flex-col gap-2 border-t border-gray-700 pt-2">
                  <div className="opacity-80">
                    {t('fiscal.reviewFoundHelp')}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <label className="flex-1 min-w-[140px]">
                      <div className="mb-1">{t('fiscal.reviewNslf')}</div>
                      <input
                        className="w-full bg-gray-800 rounded px-2 py-1"
                        value={nslf}
                        onChange={(e) => setNslf(e.target.value)}
                      />
                    </label>
                    <label className="flex-1 min-w-[140px]">
                      <div className="mb-1">{t('fiscal.reviewNivf')}</div>
                      <input
                        className="w-full bg-gray-800 rounded px-2 py-1"
                        value={nivf}
                        onChange={(e) => setNivf(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50"
                      onClick={() =>
                        void resolve(row.idempotencyKey, 'registered')
                      }
                    >
                      {t('fiscal.reviewConfirmFound')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                      onClick={() => setExpanded(null)}
                    >
                      {t('common.cancel')}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                    onClick={() => {
                      setExpanded(row.idempotencyKey);
                      setNslf('');
                      setNivf('');
                    }}
                  >
                    {t('fiscal.reviewFound')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                    title={t('fiscal.reviewNotFoundHelp')}
                    onClick={() =>
                      void resolve(row.idempotencyKey, 'retry', row.kind)
                    }
                  >
                    {t('fiscal.reviewNotFound')}
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DiskProtectionSettings() {
  const { t } = useTranslation();
  const setStatus = useStatusToast();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [prefs, setPrefs] = useState<{
    state: string;
    unlockMode: 'os' | 'disabled';
    osAvailable: boolean;
    protectionOff: boolean;
    ledger: 'plain' | 'encrypted' | 'none';
  } | null>(null);
  const [ledgerAction, setLedgerAction] = useState<
    'repair' | 'disable' | 'enable' | null
  >(null);
  const [ledgerBusy, setLedgerBusy] = useState(false);
  const [ledgerResult, setLedgerResult] = useState<{
    tone: 'ok' | 'error';
    lines: string[];
  } | null>(null);
  const [eraseOpen, setEraseOpen] = useState(false);
  const [eraseTyped, setEraseTyped] = useState('');
  const erasePhrase = t('settingsVault.erasePhrase');
  const vaultLocked =
    prefs?.state === 'locked' ||
    prefs?.state === 'setup' ||
    prefs?.state === 'broken';

  async function reload() {
    setLoading(true);
    try {
      const api = window.api.vault;
      const next = api?.getPrefs
        ? await api.getPrefs()
        : await api?.getStatus();
      if (next && 'unlockMode' in next) {
        setPrefs({
          state: String(next.state || 'disabled'),
          unlockMode: (next.unlockMode || 'disabled') as 'os' | 'disabled',
          osAvailable: Boolean(next.osAvailable),
          protectionOff: Boolean((next as any).protectionOff),
          ledger: ((next as any).ledger || 'none') as
            | 'plain'
            | 'encrypted'
            | 'none',
        });
      } else {
        setPrefs(null);
      }
    } catch {
      setPrefs(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function runLedgerAction() {
    const action = ledgerAction;
    const api = window.api.vault;
    if (!action || !api) return;
    setLedgerBusy(true);
    setLedgerResult(null);
    try {
      if (action === 'enable') {
        await api.enableProtection?.();
        setLedgerAction(null);
        setStatus(t('settingsVault.enableRestarting'));
        return;
      }
      const r =
        action === 'repair'
          ? await api.repair?.()
          : await api.disableProtection?.();
      if (!r) throw new Error('not supported');
      if (r.ok) {
        const lines = [
          action === 'repair'
            ? r.issuesFound
              ? t('settingsVault.repairFixed', { rows: r.rows })
              : t('settingsVault.repairHealthy', { rows: r.rows })
            : t('settingsVault.disableDone', { rows: r.rows }),
          ...r.issues,
          t('settingsVault.oldFileKept', { file: r.backupFile }),
        ];
        setLedgerResult({ tone: 'ok', lines });
        setStatus(lines[0]);
      } else {
        const lines = [
          action === 'repair'
            ? t('settingsVault.repairFailed')
            : t('settingsVault.disableFailed'),
          ...(r.detail ? [r.detail] : []),
          ...(r.issues || []).filter((x) => x !== 'ok'),
        ];
        setLedgerResult({ tone: 'error', lines });
        setStatus(lines[0], 'error');
      }
      setLedgerAction(null);
      await reload();
    } catch (e: any) {
      const msg = isTillOnly(e)
        ? t('common.tillOnly')
        : String(e?.message || e || '');
      setLedgerResult({
        tone: 'error',
        lines: [t('settingsVault.actionFailed'), msg].filter(Boolean),
      });
      setLedgerAction(null);
    } finally {
      setLedgerBusy(false);
    }
  }

  async function eraseAll() {
    if (eraseTyped.trim().toUpperCase() !== erasePhrase.toUpperCase()) return;
    setBusy(true);
    try {
      const r = await window.api.admin.eraseTickets({ confirm: erasePhrase });
      if (!r?.ok) {
        setStatus(
          r?.error === 'backup-failed'
            ? t('settingsVault.eraseBackupFailed')
            : t('settingsVault.eraseFailed'),
          'error',
        );
        return;
      }
      setEraseOpen(false);
      setEraseTyped('');
      setStatus(t('settingsVault.erased'));
    } catch (e) {
      if (isTillOnly(e)) {
        setEraseOpen(false);
        setEraseTyped('');
        setStatus(t('common.tillOnly'), 'error');
        return;
      }
      setStatus(t('settingsVault.eraseFailed'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsVault.title')}
        description={t('settingsVault.help')}
      />
      <SettingsCard>
        {loading ? (
          <div className="text-[13px] text-gray-400">{t('common.loading')}</div>
        ) : prefs?.protectionOff && prefs.state === 'disabled' ? (
          <div className="space-y-3">
            <p className="text-[13px] leading-relaxed text-gray-400">
              {t('settingsVault.statusTurnedOff')}
            </p>
            <Button
              disabled={ledgerBusy}
              onClick={() => setLedgerAction('enable')}
            >
              {t('settingsVault.enableButton')}
            </Button>
          </div>
        ) : !prefs || prefs.state === 'disabled' ? (
          <p className="text-[13px] leading-relaxed text-gray-400">
            {t('settingsVault.statusOff')}
          </p>
        ) : prefs.state === 'locked' || prefs.state === 'setup' ? (
          <p className="text-[13px] leading-relaxed text-gray-400">
            {t('settingsVault.statusLocked')}
          </p>
        ) : prefs.state === 'broken' ? (
          <p className="text-[13px] leading-relaxed text-gray-400">
            {t('settingsVault.statusBroken')}
          </p>
        ) : (
          <div className="space-y-4">
            <p className="text-[13px] leading-relaxed text-gray-400">
              {t('settingsVault.statusOs')}
            </p>
            {!prefs.osAvailable ? (
              <p className="text-[12px] leading-relaxed text-gray-500">
                {t('settingsVault.osUnavailable')}
              </p>
            ) : null}
          </div>
        )}
      </SettingsCard>

      {prefs && prefs.ledger !== 'none' ? (
        <div className="mt-5">
          <SettingsCard
            title={t('settingsVault.repairTitle')}
            description={t('settingsVault.repairHelp')}
          >
            <Button
              disabled={ledgerBusy || loading}
              onClick={() => setLedgerAction('repair')}
            >
              {t('settingsVault.repairButton')}
            </Button>
          </SettingsCard>
        </div>
      ) : null}

      {prefs?.state === 'open' && prefs.ledger === 'encrypted' ? (
        <div className="mt-5">
          <SettingsCard
            title={t('settingsVault.disableTitle')}
            description={t('settingsVault.disableHelp')}
          >
            <Button
              variant="danger"
              disabled={ledgerBusy || loading}
              onClick={() => setLedgerAction('disable')}
            >
              {t('settingsVault.disableButton')}
            </Button>
          </SettingsCard>
        </div>
      ) : null}

      {ledgerResult ? (
        <div
          className={`mt-5 rounded-lg border px-4 py-3 text-[13px] leading-relaxed ${
            ledgerResult.tone === 'ok'
              ? 'border-emerald-700/60 bg-emerald-900/25 text-emerald-100'
              : 'border-rose-700/60 bg-rose-900/30 text-rose-100'
          }`}
        >
          {ledgerResult.lines.map((line, i) => (
            <div key={i} className={i === 0 ? 'font-semibold' : 'opacity-90'}>
              {line}
            </div>
          ))}
        </div>
      ) : null}

      <Modal
        open={ledgerAction != null}
        onClose={() => {
          if (ledgerBusy) return;
          setLedgerAction(null);
        }}
        title={
          ledgerAction === 'repair'
            ? t('settingsVault.repairConfirmTitle')
            : ledgerAction === 'disable'
              ? t('settingsVault.disableConfirmTitle')
              : t('settingsVault.enableConfirmTitle')
        }
        size="sm"
        footer={
          <>
            <Button
              disabled={ledgerBusy}
              onClick={() => setLedgerAction(null)}
              className="max-sm:flex-1"
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant={ledgerAction === 'disable' ? 'danger' : 'primary'}
              loading={ledgerBusy}
              disabled={ledgerBusy}
              className="max-sm:flex-1"
              onClick={() => void runLedgerAction()}
            >
              {ledgerAction === 'repair'
                ? t('settingsVault.repairButton')
                : ledgerAction === 'disable'
                  ? t('settingsVault.disableButton')
                  : t('settingsVault.enableButton')}
            </Button>
          </>
        }
      >
        <p className="text-[13px] leading-relaxed text-gray-300">
          {ledgerAction === 'repair'
            ? t('settingsVault.repairConfirmBody')
            : ledgerAction === 'disable'
              ? t('settingsVault.disableConfirmBody')
              : t('settingsVault.enableConfirmBody')}
        </p>
      </Modal>

      <div className="mt-5">
        <SettingsCard
          title={t('settingsVault.eraseTitle')}
          description={t('settingsVault.eraseHelp')}
        >
          <Button
            variant="danger"
            disabled={busy || loading || vaultLocked}
            onClick={() => {
              setEraseTyped('');
              setEraseOpen(true);
            }}
          >
            {t('settingsVault.eraseButton')}
          </Button>
          {vaultLocked ? (
            <p className="mt-3 text-[12px] leading-relaxed text-gray-500">
              {t('settingsVault.eraseLocked')}
            </p>
          ) : null}
        </SettingsCard>
      </div>

      <Modal
        open={eraseOpen}
        onClose={() => {
          if (busy) return;
          setEraseOpen(false);
        }}
        title={t('settingsVault.eraseConfirmTitle')}
        size="sm"
        footer={
          <>
            <Button
              disabled={busy}
              onClick={() => setEraseOpen(false)}
              className="max-sm:flex-1"
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={busy}
              disabled={
                busy ||
                eraseTyped.trim().toUpperCase() !== erasePhrase.toUpperCase()
              }
              className="max-sm:flex-1"
              onClick={() => void eraseAll()}
            >
              {t('settingsVault.eraseConfirmAction')}
            </Button>
          </>
        }
      >
        <p className="mb-3 text-[13px] leading-relaxed text-gray-300">
          {t('settingsVault.eraseConfirmBody', { phrase: erasePhrase })}
        </p>
        <Field
          label={t('settingsVault.erasePhraseLabel', { phrase: erasePhrase })}
        >
          <Input
            autoComplete="off"
            autoCapitalize="characters"
            value={eraseTyped}
            onChange={(e) => setEraseTyped(e.target.value)}
          />
        </Field>
      </Modal>
    </div>
  );
}

/** Automatic backups (`autoBackup.ts`): off unless switched on here. */
function AutoBackupCard() {
  const { t } = useTranslation();
  const setStatus = useStatusToast();
  const [auto, setAuto] = useState(false);
  const [onZ, setOnZ] = useState(true);
  const [everyHours, setEveryHours] = useState(6);
  const [keep, setKeep] = useState(30);
  const [folder, setFolder] = useState('');
  const [saving, setSaving] = useState(false);
  const [last, setLast] = useState<any>(null);

  async function load() {
    try {
      const s: any = await window.api.settings.get();
      const b = s?.backups || {};
      setAuto(b.auto === true);
      setOnZ(b.onZ !== false);
      setEveryHours(Number(b.everyHours) || 6);
      setKeep(Number(b.keep) || 30);
      setFolder(String(b.folder || ''));
    } catch {
      // keep defaults
    }
    try {
      setLast(await (window.api as any).backups.autoStatus?.());
    } catch {
      setLast(null);
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function save(patch: Record<string, unknown>) {
    setSaving(true);
    try {
      await window.api.settings.update({ backups: patch } as any);
      setStatus(t('settingsBackups.autoSaved'));
      await load();
    } catch (e: any) {
      setStatus(e?.message || t('settingsBackups.autoSaveFailed'), 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsCard>
      <div className="space-y-3">
        <SettingsToggleRow
          title={t('settingsBackups.autoTitle')}
          description={t('settingsBackups.autoHelp')}
          checked={auto}
          onChange={(next) => void save({ auto: next })}
          label={t('settingsBackups.autoTitle')}
        />
        {auto ? (
          <>
            <SettingsToggleRow
              title={t('settingsBackups.autoOnZ')}
              checked={onZ}
              onChange={(next) => void save({ onZ: next })}
              label={t('settingsBackups.autoOnZ')}
            />
            <Field label={t('settingsBackups.autoEvery')}>
              <Select
                value={String(everyHours)}
                disabled={saving}
                onChange={(e) =>
                  void save({ everyHours: Number(e.target.value) })
                }
              >
                {[1, 2, 3, 4, 6, 8, 12, 24].map((h) => (
                  <option key={h} value={h}>
                    {t('settingsBackups.hours', { count: h })}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('settingsBackups.autoKeep')}>
              <Select
                value={String(keep)}
                disabled={saving}
                onChange={(e) => void save({ keep: Number(e.target.value) })}
              >
                {[7, 14, 30, 60, 90].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </Field>
            <Field
              label={t('settingsBackups.autoFolder')}
              hint={t('settingsBackups.autoFolderHelp')}
            >
              <div className="flex gap-2">
                <Input
                  value={folder}
                  placeholder={String.raw`E:\OneTap backups`}
                  onChange={(e) => setFolder(e.target.value)}
                />
                <Button
                  variant="secondary"
                  disabled={saving}
                  onClick={() => void save({ folder: folder.trim() })}
                >
                  {t('common.save')}
                </Button>
              </div>
            </Field>
          </>
        ) : null}
        {last ? (
          <div
            className={cn(
              'text-[12px]',
              last.ok ? 'text-gray-400' : 'text-red-300',
            )}
          >
            {last.ok
              ? t('settingsBackups.autoLastOk', {
                  when: new Date(last.at).toLocaleString(),
                  where: last.copied || last.file || '',
                })
              : t('settingsBackups.autoLastFailed', {
                  when: new Date(last.at).toLocaleString(),
                  error: last.error || '',
                })}
          </div>
        ) : null}
      </div>
    </SettingsCard>
  );
}

function BackupsSettings() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<
    Array<{ name: string; bytes: number; createdAt: string }>
  >([]);
  const setStatus = useStatusToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function reload() {
    setLoading(true);
    try {
      const list = await (window.api as any).backups.list();
      setRows(Array.isArray(list) ? list : []);
    } catch (e: any) {
      setStatus(e?.message || t('settingsBackups.failedLoad'), 'error');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  function fmtBytes(n: number) {
    const b = Number(n || 0);
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${Math.round(b / 1024)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  async function createBackup() {
    setBusy('create');
    try {
      const r = await (window.api as any).backups.create();
      if (!r?.ok) setStatus(r?.error || t('settingsBackups.failed'), 'error');
      else setStatus(t('settingsBackups.created'));
      await reload();
    } catch (e: any) {
      setStatus(e?.message || t('settingsBackups.failed'), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function restoreBackup(name: string) {
    const ok = confirm(t('settingsBackups.restoreConfirm', { name }));
    if (!ok) return;
    setBusy(`restore:${name}`);
    try {
      const r = await (window.api as any).backups.restore({ name });
      if (!r?.ok) {
        setStatus(r?.error || t('settingsBackups.restoreFailed'), 'error');
      } else if (r?.devRestartRequired) {
        setStatus(t('settingsBackups.restoredDev'));
      } else {
        setStatus(t('settingsBackups.restoring'));
      }
    } catch (e: any) {
      setStatus(
        isTillOnly(e)
          ? t('common.tillOnly')
          : e?.message || t('settingsBackups.restoreFailed'),
        'error',
      );
    } finally {
      setBusy(null);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsBackups.title')}
        description={t('settingsBackups.help')}
        actions={
          <KebabMenu
            label={t('settingsBackups.actionsAria')}
            disabled={busy != null}
            items={[
              {
                label:
                  busy === 'create'
                    ? t('settingsBackups.creating')
                    : t('settingsBackups.backupNow'),
                onSelect: () => void createBackup(),
                disabled: busy != null,
              },
              {
                label: t('settingsBackups.refresh'),
                onSelect: () => void reload(),
                disabled: busy != null,
              },
            ]}
          />
        }
      />

      <AutoBackupCard />

      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : rows.length === 0 ? (
        <SettingsCard>
          <div className="text-[13px] text-gray-400">
            {t('settingsBackups.empty')}
          </div>
        </SettingsCard>
      ) : (
        <SettingsCard padded={false}>
          <div className="divide-y divide-white/7">
            {rows.map((b) => (
              <div
                key={b.name}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium">
                    {b.name}
                  </div>
                  <div className="text-[12px] text-gray-500">
                    {new Date(b.createdAt).toLocaleString()} ·{' '}
                    {fmtBytes(b.bytes)}
                  </div>
                </div>
                <KebabMenu
                  label={t('common.moreActions')}
                  disabled={busy != null}
                  items={[
                    {
                      label: t('settingsBackups.restore'),
                      onSelect: () => void restoreBackup(b.name),
                      disabled: busy != null,
                      danger: true,
                    },
                  ]}
                />
              </div>
            ))}
          </div>
        </SettingsCard>
      )}
    </div>
  );
}

/**
 * Timing and colours for service: when a table is flagged as waiting too
 * long and how long a paid table shows "to clear" (`@shared/tableState`),
 * when kitchen tickets turn amber and red, and kitchen sounds. Saved for
 * the venue; open screens pick it up without a restart.
 */
function ServiceTimingCard() {
  const { t } = useTranslation();
  const setStatus = useStatusToast();
  const [idle, setIdle] = useState(30);
  const [clear, setClear] = useState(10);
  const [amber, setAmber] = useState(8);
  const [red, setRed] = useState(15);
  const [soundNew, setSoundNew] = useState(false);
  const [soundRush, setSoundRush] = useState(false);
  useEffect(() => {
    void window.api.settings
      .get()
      .then((s: any) => {
        const f = s?.preferences?.floor || {};
        setIdle(Number(f.idleMinutes) || 30);
        setClear(Number(f.clearMinutes) || 10);
        setAmber(Number(s?.kds?.ticketAmberMinutes) || 8);
        setRed(Number(s?.kds?.ticketRedMinutes) || 15);
        setSoundNew(s?.kds?.soundNewTicket === true);
        setSoundRush(s?.kds?.soundRush === true);
      })
      .catch(() => undefined);
  }, []);
  const save = async (patch: Record<string, unknown>) => {
    try {
      await window.api.settings.update(patch as any);
      setStatus(t('serviceTiming.saved'));
    } catch (e: any) {
      setStatus(e?.message || t('serviceTiming.failed'), 'error');
    }
  };
  const num = (v: string) => Math.round(Number(v));
  return (
    <SettingsCard>
      <div className="space-y-3" data-testid="service-timing">
        <div className="text-[13px] font-semibold">
          {t('serviceTiming.title')}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={t('serviceTiming.idle')}
            hint={t('serviceTiming.idleHelp')}
          >
            <Input
              inputMode="numeric"
              value={String(idle)}
              onChange={(e) => setIdle(num(e.target.value) || 0)}
              onBlur={() =>
                void save({
                  preferences: {
                    floor: { idleMinutes: idle, clearMinutes: clear },
                  },
                })
              }
            />
          </Field>
          <Field label={t('serviceTiming.clear')}>
            <Input
              inputMode="numeric"
              value={String(clear)}
              onChange={(e) => setClear(num(e.target.value) || 0)}
              onBlur={() =>
                void save({
                  preferences: {
                    floor: { idleMinutes: idle, clearMinutes: clear },
                  },
                })
              }
            />
          </Field>
          <Field label={t('serviceTiming.amber')}>
            <Input
              inputMode="numeric"
              value={String(amber)}
              onChange={(e) => setAmber(num(e.target.value) || 0)}
              onBlur={() =>
                void save({
                  kds: { ticketAmberMinutes: amber, ticketRedMinutes: red },
                })
              }
            />
          </Field>
          <Field label={t('serviceTiming.red')}>
            <Input
              inputMode="numeric"
              value={String(red)}
              onChange={(e) => setRed(num(e.target.value) || 0)}
              onBlur={() =>
                void save({
                  kds: { ticketAmberMinutes: amber, ticketRedMinutes: red },
                })
              }
            />
          </Field>
        </div>
        <SettingsToggleRow
          title={t('serviceTiming.soundNew')}
          checked={soundNew}
          onChange={(next) => {
            setSoundNew(next);
            void save({ kds: { soundNewTicket: next } });
          }}
          label={t('serviceTiming.soundNew')}
        />
        <SettingsToggleRow
          title={t('serviceTiming.soundRush')}
          checked={soundRush}
          onChange={(next) => {
            setSoundRush(next);
            void save({ kds: { soundRush: next } });
          }}
          label={t('serviceTiming.soundRush')}
        />
      </div>
    </SettingsCard>
  );
}

function KdsSettings() {
  const { t } = useTranslation();
  const setStatus = useStatusToast();
  const [kdsOn, setKdsOn] = useState(true);
  const [savingMaster, setSavingMaster] = useState(false);
  const [stations, setStations] = useState<Record<KdsStation, boolean>>(() => {
    const init = {} as Record<KdsStation, boolean>;
    for (const st of ALL_KDS_STATIONS) init[st] = true;
    return init;
  });
  const [loadingStations, setLoadingStations] = useState(true);
  const [savingStation, setSavingStation] = useState<KdsStation | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s: any = await window.api.settings.get();
        const map = s?.kds?.stations;
        if (!alive) return;
        setKdsOn(s?.kds?.enabled !== false);
        setStations((prev) => {
          const next = { ...prev };
          for (const st of ALL_KDS_STATIONS) {
            next[st] = !map || map[st] !== false;
          }
          return next;
        });
      } catch {
        /* keep defaults (all enabled) */
      } finally {
        if (alive) setLoadingStations(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const toggleMaster = async () => {
    const next = !kdsOn;
    setKdsOn(next);
    setSavingMaster(true);
    try {
      await window.api.settings.update({ kds: { enabled: next } } as any);
      setStatus(next ? t('kdsSettings.masterOn') : t('kdsSettings.masterOff'));
    } catch {
      setKdsOn(!next);
      setStatus(t('kdsSettings.masterSaveFailed'), 'error');
    } finally {
      setSavingMaster(false);
    }
  };

  const toggleStation = async (station: KdsStation) => {
    const next = { ...stations, [station]: !stations[station] };
    setStations(next);
    setSavingStation(station);
    try {
      await window.api.settings.update({ kds: { stations: next } });
      setStatus(
        next[station]
          ? t('kdsSettings.stationEnabled', {
              station: t(`kdsSettings.station${station}`),
            })
          : t('kdsSettings.stationDisabled', {
              station: t(`kdsSettings.station${station}`),
            }),
      );
    } catch {
      // Roll back on failure.
      setStations((prev) => ({ ...prev, [station]: !next[station] }));
      setStatus(
        t('kdsSettings.stationSaveFailed', {
          station: t(`kdsSettings.station${station}`),
        }),
        'error',
      );
    } finally {
      setSavingStation(null);
    }
  };

  return (
    <div>
      <SettingsHeader
        title={t('kdsSettings.title')}
        description={t('kdsSettings.updatesHelp')}
        actions={
          <Button
            variant="primary"
            disabled={!kdsOn}
            onClick={async () => {
              await window.api.kds.openWindow();
            }}
          >
            {t('kdsSettings.openWindow')}
          </Button>
        }
      />
      <ServiceTimingCard />
      <div className="space-y-3">
        <SettingsCard>
          <SettingsToggleRow
            title={t('kdsSettings.masterLabel')}
            description={t('kdsSettings.masterHelp')}
            checked={kdsOn}
            onChange={() => void toggleMaster()}
            disabled={loadingStations || savingMaster}
            label={t('kdsSettings.masterLabel')}
          />
        </SettingsCard>

        <SettingsCard
          title={t('kdsSettings.stationsTitle')}
          description={t('kdsSettings.stationsHelp')}
        >
          <div className={`space-y-4 ${kdsOn ? '' : 'opacity-50'}`}>
            {ALL_KDS_STATIONS.map((st) => (
              <SettingsToggleRow
                key={st}
                title={t(`kdsSettings.station${st}`)}
                checked={stations[st]}
                onChange={() => void toggleStation(st)}
                disabled={!kdsOn || loadingStations || savingStation === st}
                label={t(`kdsSettings.station${st}`)}
              />
            ))}
          </div>
        </SettingsCard>

        {!kdsOn ? (
          <SettingsStatus>{t('kdsSettings.openWindowDisabled')}</SettingsStatus>
        ) : null}
      </div>
    </div>
  );
}

function RoutingCard({
  route,
  assignedCategories,
  availableCategories,
  enabledProfiles,
  routingEnabled,
  onPatch,
  onAddCategory,
  onRemoveCategory,
  onRemove,
}: {
  route: PrintRouteDTO;
  assignedCategories: Array<{ key: string; label: string; missing?: boolean }>;
  availableCategories: Array<{ id: number; name: string }>;
  enabledProfiles: Array<{ id: string; name: string; mode?: string }>;
  routingEnabled: boolean;
  onPatch: (patch: Partial<PrintRouteDTO>, persistImmediate: boolean) => void;
  onAddCategory: (categoryId: string) => void;
  onRemoveCategory: (categoryId: string) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const title = route.name.trim() || t('settingsPrinter.unnamedRouting');

  return (
    <div className="space-y-2 px-3 py-2.5">
      <div className="flex items-center gap-2">
        <Input
          className="min-w-0 flex-1"
          value={route.name}
          placeholder={t('settingsPrinter.routingNamePlaceholder')}
          disabled={!routingEnabled}
          aria-label={t('settingsPrinter.routingName')}
          onChange={(e) => onPatch({ name: e.target.value }, false)}
          onBlur={() => onPatch({}, true)}
        />
        <KebabMenu
          label={t('settingsPrinter.removeRoutingAria', { name: title })}
          items={[
            {
              label: t('settingsPrinter.removeRouting'),
              danger: true,
              disabled: !routingEnabled,
              onSelect: onRemove,
            },
          ]}
        />
      </div>
      <Select
        value={route.printerId}
        disabled={!routingEnabled}
        aria-label={t('settingsPrinter.printer')}
        onChange={(e) =>
          onPatch({ printerId: String(e.target.value || 'default') }, true)
        }
      >
        {enabledProfiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} ({p.mode || 'NETWORK'})
          </option>
        ))}
        {route.printerId &&
        !enabledProfiles.some((p) => p.id === route.printerId) ? (
          <option value={route.printerId}>{route.printerId}</option>
        ) : null}
      </Select>
      {assignedCategories.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {assignedCategories.map((c) => (
            <span
              key={c.key}
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-white/10 bg-[var(--pos-surface-2)] px-2 py-1 text-[12px]"
            >
              <span className="truncate">{c.label}</span>
              {c.missing ? (
                <span
                  className="text-[10px] text-gray-500"
                  title={t('settingsPrinter.unknownKey')}
                >
                  ?
                </span>
              ) : null}
              <button
                type="button"
                className="rounded p-0.5 text-gray-400 hover:bg-white/10 hover:text-gray-200 disabled:opacity-40"
                disabled={!routingEnabled}
                aria-label={t('settingsPrinter.removeRouteAria', {
                  label: c.label,
                })}
                onClick={() => onRemoveCategory(c.key)}
              >
                <IconClose className="size-3" />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <div className="text-[12px] text-gray-500">
          {t('settingsPrinter.noCategoriesOnRoute')}
        </div>
      )}
      {availableCategories.length > 0 ? (
        <Select
          value=""
          disabled={!routingEnabled}
          aria-label={t('settingsPrinter.addCategory')}
          onChange={(e) => {
            const id = String(e.target.value || '').trim();
            if (id) onAddCategory(id);
          }}
        >
          <option value="">
            {t('settingsPrinter.addCategoryPlaceholder')}
          </option>
          {availableCategories.map((c) => (
            <option key={c.id} value={String(c.id)}>
              {c.name}
            </option>
          ))}
        </Select>
      ) : null}
    </div>
  );
}

type PrinterProfile = {
  id: string;
  name: string;
  enabled?: boolean;
  mode?: 'NETWORK' | 'SYSTEM' | 'SERIAL';
  ip?: string;
  port?: number;
  deviceName?: string;
  silent?: boolean;
  systemRawEscpos?: boolean;
  serialPath?: string;
  baudRate?: number;
  dataBits?: 7 | 8;
  stopBits?: 1 | 2;
  parity?: 'none' | 'even' | 'odd';
  paperWidthMm?: 58 | 80;
};

function printerSettingsPayload(d: {
  profiles: PrinterProfile[];
  routingEnabled: boolean;
  receiptPrinterId: string;
  fallbackPrinterId: string;
  routes: PrintRouteDTO[];
}) {
  return {
    printers: d.profiles,
    printerRouting: {
      enabled: d.routingEnabled,
      receiptPrinterId: d.receiptPrinterId,
      station: { ALL: d.fallbackPrinterId || undefined },
      fallbackPrinterId: d.fallbackPrinterId || undefined,
      routes: d.routes,
      categories: categoryMapFromRoutes(d.routes),
    },
  };
}

function PrinterSettings() {
  type Profile = PrinterProfile;
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [routingEnabled, setRoutingEnabled] = useState(false);
  const [receiptPrinterId, setReceiptPrinterId] = useState<string>('default');
  // ORDER items whose category is not on any named routing.
  const [fallbackPrinterId, setFallbackPrinterId] = useState<string>('default');
  const [routes, setRoutes] = useState<PrintRouteDTO[]>([]);
  const [menuCategories, setMenuCategories] = useState<
    Array<{ id: number; name: string }>
  >([]);

  const [printers, setPrinters] = useState<
    { name: string; isDefault?: boolean }[]
  >([]);
  const [serialPorts, setSerialPorts] = useState<
    { path: string; manufacturer?: string }[]
  >([]);
  const setStatus = useStatusToast('warn');
  const draftRef = useRef({
    profiles: [] as Profile[],
    routingEnabled: false,
    receiptPrinterId: 'default',
    fallbackPrinterId: 'default',
    routes: [] as PrintRouteDTO[],
  });
  const readyRef = useRef(false);
  const lastSavedRef = useRef('');
  const savingRef = useRef(false);
  const dirtyRef = useRef(false);
  const debounceRef = useRef<number | null>(null);

  const persistNow = useCallback(async () => {
    if (!readyRef.current) return;
    dirtyRef.current = true;
    if (savingRef.current) return;
    savingRef.current = true;
    try {
      while (dirtyRef.current) {
        dirtyRef.current = false;
        const payload = printerSettingsPayload(draftRef.current);
        const key = JSON.stringify(payload);
        if (key === lastSavedRef.current) continue;
        try {
          await window.api.settings.update(payload as any);
          lastSavedRef.current = key;
        } catch (e: any) {
          lastSavedRef.current = '';
          setStatus(
            String(e?.message || t('settingsPrinter.saveFailed')),
            'error',
          );
          break;
        }
      }
    } finally {
      savingRef.current = false;
    }
  }, [setStatus, t]);

  const persistImmediate = useCallback(() => {
    if (debounceRef.current != null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    void persistNow();
  }, [persistNow]);

  const persistDebounced = useCallback(() => {
    if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      void persistNow();
    }, 400);
  }, [persistNow]);

  useEffect(() => {
    return () => {
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const ensureProfile = (p: any, idx: number): Profile => {
    // CORRECTNESS: previously used Math.random() which produced a different id
    // on every render — that broke React keys and re-mounted list rows on
    // every save/transform, dropping focus and causing reconciliation churn.
    const id = String(p?.id || `p${idx}`);
    const mode: any =
      p?.mode ||
      (p?.serialPath ? 'SERIAL' : p?.deviceName ? 'SYSTEM' : 'NETWORK');
    return {
      id,
      name: String(p?.name || `Printer ${idx + 1}`),
      enabled: p?.enabled !== false,
      mode:
        mode === 'SYSTEM' ? 'SYSTEM' : mode === 'SERIAL' ? 'SERIAL' : 'NETWORK',
      ip: p?.ip ? String(p.ip) : '',
      port: Number(p?.port || 9100),
      deviceName: p?.deviceName ? String(p.deviceName) : '',
      silent: p?.silent !== false,
      systemRawEscpos: p?.systemRawEscpos !== false,
      serialPath: p?.serialPath ? String(p.serialPath) : '',
      baudRate: Number(p?.baudRate || 19200),
      dataBits: (Number(p?.dataBits || 8) === 7 ? 7 : 8) as 7 | 8,
      stopBits: (Number(p?.stopBits || 1) === 2 ? 2 : 1) as 1 | 2,
      parity: String(p?.parity || 'none') as any as 'none' | 'even' | 'odd',
      paperWidthMm: Number(p?.paperWidthMm) === 58 ? 58 : 80,
    };
  };

  useEffect(() => {
    (async () => {
      const s = await window.api.settings.get();

      const legacy: any = (s as any)?.printer || {};
      const arr: any[] =
        Array.isArray((s as any)?.printers) && (s as any).printers.length
          ? (s as any).printers
          : legacy && Object.keys(legacy).length
            ? [
                {
                  id: 'default',
                  name: 'Default printer',
                  enabled: true,
                  ...legacy,
                },
              ]
            : [];

      const r: any = (s as any)?.printerRouting || {};
      setRoutingEnabled(Boolean(r?.enabled));
      setReceiptPrinterId(String(r?.receiptPrinterId || 'default'));
      setFallbackPrinterId(
        String(r?.fallbackPrinterId || r?.station?.ALL || 'default'),
      );
      // Category routing: allow routing by the *actual* menu categories.
      // Storage format: mapping of categoryId (string) -> printerProfileId.
      const rawCats = (await window.api.menu
        .listCategoriesWithItems()
        .catch(() => [] as any[])) as any[];
      const cats = (Array.isArray(rawCats) ? rawCats : []).map((c: any) => ({
        id: Number(c?.id || 0),
        name: String(c?.name || '').trim(),
      }));
      setMenuCategories(cats.filter((c) => c.id > 0 && c.name));
      const norm = (x: any) =>
        String(x ?? '')
          .trim()
          .toLowerCase();
      const nameToId = new Map<string, number>();
      for (const c of cats) {
        if (c.id > 0 && c.name) nameToId.set(norm(c.name), c.id);
      }
      const remapCategoryId = (raw: string): string => {
        const k = String(raw || '').trim();
        if (!k) return '';
        if (/^\d+$/.test(k)) return k;
        const id = nameToId.get(norm(k));
        return id ? String(id) : k;
      };
      const rawCatMap: Record<string, string> = (r?.categories || {}) as any;
      const remappedCats: Record<string, string> = {};
      for (const [k0, v0] of Object.entries(rawCatMap || {})) {
        const v = String(v0 || '').trim();
        const k = remapCategoryId(k0);
        if (!k || !v) continue;
        remappedCats[k] = v;
      }
      const printerNames: Record<string, string> = {};
      const loadedProfiles = arr.map((p, idx) => {
        const profile = ensureProfile(p, idx);
        printerNames[profile.id] = profile.name;
        return profile;
      });
      const loadedRoutes = normalizePrintRoutes(
        Array.isArray(r?.routes)
          ? { routes: r.routes }
          : { categories: remappedCats },
        { printerNames },
      ).map((route) => ({
        ...route,
        categoryIds: Array.from(
          new Set(route.categoryIds.map(remapCategoryId).filter(Boolean)),
        ),
      }));
      setRoutes(loadedRoutes);

      const loadedRouting = Boolean(r?.enabled);
      const loadedReceipt = String(r?.receiptPrinterId || 'default');
      const loadedFallback = String(
        r?.fallbackPrinterId || r?.station?.ALL || 'default',
      );
      setProfiles(loadedProfiles);
      draftRef.current = {
        profiles: loadedProfiles,
        routingEnabled: loadedRouting,
        receiptPrinterId: loadedReceipt,
        fallbackPrinterId: loadedFallback,
        routes: loadedRoutes,
      };
      lastSavedRef.current = JSON.stringify(
        printerSettingsPayload(draftRef.current),
      );
      readyRef.current = true;

      try {
        const list =
          (await (window.api.settings as any).listPrinters?.()) || [];
        setPrinters(list);
      } catch {
        // ignore
      }
      try {
        const list =
          (await (window.api.settings as any).listSerialPorts?.()) || [];
        setSerialPorts(list);
      } catch {
        // Silent: nobody asked for this probe, it just runs when the section
        // opens, and a machine with no serial support would greet the admin
        // with a toast every single visit. The refresh button still reports.
      }
    })();
  }, []);

  const enabledProfiles = profiles.filter((p) => p.enabled !== false);
  const pickOptions = (includeEmpty = true) => (
    <>
      {includeEmpty && <option value="">(not set)</option>}
      {enabledProfiles.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name} ({p.mode})
        </option>
      ))}
    </>
  );

  const categoryNameById = useMemo(() => {
    const m = new Map<number, string>();
    for (const c of menuCategories) m.set(Number(c.id), String(c.name || ''));
    return m;
  }, [menuCategories]);

  const usedCategoryIds = useMemo(() => {
    const used = new Set<string>();
    for (const route of routes) {
      for (const id of route.categoryIds) {
        if (/^\d+$/.test(id)) used.add(id);
      }
    }
    return used;
  }, [routes]);

  const availableCategoriesToAdd = useMemo(
    () =>
      menuCategories.filter(
        (c) => c.id > 0 && !usedCategoryIds.has(String(c.id)),
      ),
    [menuCategories, usedCategoryIds],
  );

  const commitRoutes = (next: PrintRouteDTO[], immediate: boolean) => {
    setRoutes(next);
    draftRef.current = { ...draftRef.current, routes: next };
    if (immediate) persistImmediate();
    else persistDebounced();
  };

  const patchRoute = (
    id: string,
    patch: Partial<PrintRouteDTO>,
    immediate: boolean,
  ) => {
    const next = routes.map((r) => (r.id === id ? { ...r, ...patch } : r));
    commitRoutes(next, immediate);
  };

  const assignedCategoriesFor = (route: PrintRouteDTO) =>
    route.categoryIds.map((key) => {
      const categoryId = /^\d+$/.test(key) ? Number(key) : null;
      const label =
        categoryId != null
          ? categoryNameById.get(categoryId) ||
            t('settingsPrinter.missingCategory', { id: categoryId })
          : t('settingsPrinter.categoryKey', { key });
      return {
        key,
        label,
        missing: categoryId == null || !categoryNameById.has(categoryId),
      };
    });

  return (
    <div>
      <SettingsHeader title={t('settingsPrinter.title')} />

      <div className="space-y-3">
        {hasTables ? (
          <>
            <SettingsCard
              title={t('settingsPrinter.routing')}
              description={t('settingsPrinter.routingHelp')}
              actions={
                <IconButton
                  label={t('settingsPrinter.addRoute')}
                  icon={<IconPlus />}
                  disabled={!routingEnabled}
                  onClick={() => {
                    const printerId =
                      fallbackPrinterId || enabledProfiles[0]?.id || 'default';
                    const next: PrintRouteDTO[] = [
                      ...routes,
                      {
                        id: newPrintRouteId(),
                        name: nextPrintRouteName(routes, (n) =>
                          t('settingsPrinter.routingN', { n }),
                        ),
                        printerId,
                        categoryIds: [],
                      },
                    ];
                    commitRoutes(next, true);
                  }}
                />
              }
            >
              <div className="space-y-3">
                <SettingsToggleRow
                  title={t('settingsPrinter.enableRouting')}
                  checked={routingEnabled}
                  onChange={(next) => {
                    setRoutingEnabled(next);
                    draftRef.current = {
                      ...draftRef.current,
                      routingEnabled: next,
                    };
                    persistImmediate();
                  }}
                  label={t('settingsPrinter.enableRouting')}
                />
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <Field label={t('settingsPrinter.receiptPrinter')}>
                    <Select
                      value={receiptPrinterId}
                      onChange={(e) => {
                        const value = e.target.value;
                        setReceiptPrinterId(value);
                        draftRef.current = {
                          ...draftRef.current,
                          receiptPrinterId: value,
                        };
                        persistImmediate();
                      }}
                      disabled={!routingEnabled}
                    >
                      {pickOptions(false)}
                    </Select>
                  </Field>
                  <Field label={t('settingsPrinter.fallbackPrinter')}>
                    <Select
                      value={fallbackPrinterId}
                      onChange={(e) => {
                        const value = e.target.value;
                        setFallbackPrinterId(value);
                        draftRef.current = {
                          ...draftRef.current,
                          fallbackPrinterId: value,
                        };
                        persistImmediate();
                      }}
                      disabled={!routingEnabled}
                    >
                      {pickOptions(false)}
                    </Select>
                  </Field>
                </div>
                {routes.length === 0 ? (
                  <div className="text-[12px] text-gray-500">
                    {t('settingsPrinter.noRoutes')}
                  </div>
                ) : (
                  <div className="divide-y divide-white/7 overflow-hidden rounded-md border border-white/7">
                    {routes.map((route) => (
                      <RoutingCard
                        key={route.id}
                        route={route}
                        assignedCategories={assignedCategoriesFor(route)}
                        availableCategories={availableCategoriesToAdd}
                        enabledProfiles={enabledProfiles}
                        routingEnabled={routingEnabled}
                        onPatch={(patch, immediate) =>
                          patchRoute(route.id, patch, immediate)
                        }
                        onAddCategory={(categoryId) => {
                          const next = routes.map((r) => {
                            const without = r.categoryIds.filter(
                              (id) => id !== categoryId,
                            );
                            if (r.id !== route.id) {
                              return { ...r, categoryIds: without };
                            }
                            return {
                              ...r,
                              categoryIds: [...without, categoryId],
                            };
                          });
                          commitRoutes(next, true);
                        }}
                        onRemoveCategory={(categoryId) => {
                          patchRoute(
                            route.id,
                            {
                              categoryIds: route.categoryIds.filter(
                                (id) => id !== categoryId,
                              ),
                            },
                            true,
                          );
                        }}
                        onRemove={() =>
                          commitRoutes(
                            routes.filter((r) => r.id !== route.id),
                            true,
                          )
                        }
                      />
                    ))}
                  </div>
                )}
              </div>
            </SettingsCard>
          </>
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <div className="text-[13px] font-semibold text-gray-100">
            {t('settingsPrinter.profiles')}
          </div>
          <IconButton
            label={t('settingsPrinter.addPrinter')}
            icon={<IconPlus />}
            onClick={() => {
              setProfiles((arr) => {
                const next = [
                  ...arr,
                  ensureProfile(
                    {
                      name: t('settingsPrinter.printerN', {
                        n: arr.length + 1,
                      }),
                      enabled: true,
                      mode: 'NETWORK',
                    },
                    arr.length,
                  ),
                ];
                draftRef.current = { ...draftRef.current, profiles: next };
                return next;
              });
              persistImmediate();
            }}
          />
        </div>

        <div className="space-y-2">
          {profiles.map((p) => (
            <PrinterProfileCard
              key={p.id}
              profile={p}
              printers={printers}
              serialPorts={serialPorts}
              onUpdate={(patch, persist = true) => {
                setProfiles((arr) => {
                  const next = arr.map((x) =>
                    x.id === p.id ? { ...x, ...patch } : x,
                  );
                  draftRef.current = { ...draftRef.current, profiles: next };
                  return next;
                });
                if (persist) persistImmediate();
                else persistDebounced();
              }}
              onCommit={persistImmediate}
              onDelete={() => {
                setProfiles((arr) => {
                  const next = arr.filter((x) => x.id !== p.id);
                  draftRef.current = { ...draftRef.current, profiles: next };
                  return next;
                });
                persistImmediate();
              }}
              onRefreshPrinters={async () => {
                const list =
                  (await (window.api.settings as any).listPrinters?.()) || [];
                setPrinters(list);
              }}
              onRefreshSerial={async () => {
                try {
                  const list =
                    (await (window.api.settings as any).listSerialPorts?.()) ||
                    [];
                  setSerialPorts(list);
                  if (!list.length) setStatus(t('settingsPrinter.noSerial'));
                } catch (e: any) {
                  setStatus(
                    String(
                      e?.message || t('settingsPrinter.serialUnavailable'),
                    ),
                    'error',
                  );
                }
              }}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function PrinterProfileCard({
  profile: p,
  printers,
  serialPorts,
  onUpdate,
  onCommit,
  onDelete,
  onRefreshPrinters,
  onRefreshSerial,
}: {
  profile: PrinterProfile;
  printers: { name: string; isDefault?: boolean }[];
  serialPorts: { path: string; manufacturer?: string }[];
  onUpdate: (patch: Partial<PrinterProfile>, persist?: boolean) => void;
  onCommit: () => void;
  onDelete: () => void;
  onRefreshPrinters: () => Promise<void>;
  onRefreshSerial: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [testing, setTesting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const notify = useStatusToast();
  const [discovered, setDiscovered] = useState<NetworkPrinterDTO[]>([]);

  async function runTestPrint() {
    setTesting(true);
    try {
      const fn = (window.api.settings as any).testPrintProfile as
        | ((
            profile: PrinterProfile,
          ) => Promise<{ ok: boolean; error?: string }>)
        | undefined;
      if (typeof fn !== 'function') {
        notify(t('settingsPrinter.testUnavailable'), 'warn');
        return;
      }
      const r = await fn(p);
      if (r?.ok) notify(t('settingsPrinter.testSent'));
      else notify(r?.error || t('settingsPrinter.testFailed'), 'error');
    } catch (e: any) {
      notify(
        String(e?.message || e || t('settingsPrinter.testFailed')),
        'error',
      );
    } finally {
      setTesting(false);
    }
  }

  async function runNetworkScan() {
    setScanning(true);
    try {
      const fn = window.api.settings.scanNetworkPrinters;
      if (typeof fn !== 'function') {
        notify(t('settingsPrinter.scanUnavailable'), 'warn');
        return;
      }
      const list = (await fn()) || [];
      setDiscovered(list);
      if (list.length === 0) {
        notify(t('settingsPrinter.scanNone'), 'warn');
        return;
      }
      notify(
        list.length === 1
          ? t('settingsPrinter.foundOne')
          : t('settingsPrinter.foundMany', { count: list.length }),
      );
      // One hit and this profile has no address yet — pick it so the
      // admin does not have to open the dropdown for a single device.
      if (list.length === 1 && !String(p.ip || '').trim()) {
        applyDiscovered(list[0]);
      }
    } catch (e: any) {
      notify(
        String(e?.message || e || t('settingsPrinter.scanFailed')),
        'error',
      );
    } finally {
      setScanning(false);
    }
  }

  function applyDiscovered(hit: NetworkPrinterDTO) {
    const genericName =
      !p.name || /^(Default printer|Printer \d+)$/i.test(p.name);
    onUpdate({
      ip: hit.ip,
      port: hit.port,
      ...(genericName && hit.source === 'mdns' && hit.name
        ? { name: hit.name }
        : {}),
    });
  }

  const selectedKey = p.ip
    ? `${String(p.ip).trim()}:${Number(p.port || 9100)}`
    : '';
  const dropdownOptions = (() => {
    const rows = [...discovered];
    if (
      p.ip &&
      !rows.some(
        (d) =>
          d.ip === String(p.ip).trim() && d.port === Number(p.port || 9100),
      )
    ) {
      rows.unshift({
        ip: String(p.ip).trim(),
        port: Number(p.port || 9100),
        name: `${p.name || 'Current'} (${p.ip}:${p.port || 9100})`,
        source: 'tcp',
      });
    }
    return rows;
  })();
  const mode = p.mode || 'NETWORK';
  const modeLabel =
    mode === 'NETWORK'
      ? t('settingsPrinter.modeNetwork')
      : mode === 'SYSTEM'
        ? t('settingsPrinter.modeUsb')
        : t('settingsPrinter.modeSerial');
  const connectionDetail =
    mode === 'NETWORK'
      ? `${p.ip || '—'}:${p.port || 9100}`
      : mode === 'SYSTEM'
        ? p.deviceName || t('settingsPrinter.defaultPrinterParen')
        : p.serialPath || t('settingsPrinter.noneParen');

  return (
    <div className="overflow-visible rounded-lg border border-white/7 bg-[var(--pos-canvas)]">
      <div className="flex items-center gap-1 pr-1">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-left hover:bg-white/[0.03]"
          onClick={() => setExpanded((v) => !v)}
        >
          <span
            className="transition-transform duration-150"
            style={{ transform: expanded ? 'rotate(90deg)' : undefined }}
          >
            <IconChevronRight className="pos-icon opacity-70" />
          </span>

          <span className="flex-1 truncate font-semibold">{p.name}</span>

          <Badge>{modeLabel}</Badge>
          <Badge tone={p.enabled !== false ? 'accent' : 'neutral'} dot>
            {p.enabled !== false
              ? t('settingsPrinter.enabled')
              : t('settingsPrinter.disabled')}
          </Badge>
        </button>
        <KebabMenu
          label={t('common.moreActions')}
          items={[
            {
              label: testing
                ? t('settingsPrinter.printing')
                : t('settingsPrinter.testPrint'),
              onSelect: () => void runTestPrint(),
              disabled:
                testing ||
                (mode === 'NETWORK' && !p.ip) ||
                (mode === 'SERIAL' && !p.serialPath),
            },
            {
              label: t('settingsPrinter.removePrinter'),
              onSelect: onDelete,
              danger: true,
            },
          ]}
        />
      </div>

      <div className="px-3 pb-1 -mt-1 text-[11px] text-gray-500 flex items-center gap-2">
        <span>ID: {p.id}</span>
        <span className="opacity-40">·</span>
        <span className="truncate">{connectionDetail}</span>
      </div>

      {expanded && (
        <div className="px-3 pb-3 pt-2 space-y-3 border-t border-gray-700/50 mt-1">
          <div className="space-y-3">
            <Input
              placeholder={t('settingsPrinter.namePlaceholder')}
              value={p.name}
              onChange={(e) => onUpdate({ name: e.target.value }, false)}
              onBlur={onCommit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
            <SettingsToggleRow
              title={t('settingsPrinter.enabled')}
              checked={p.enabled !== false}
              onChange={(next) => onUpdate({ enabled: next })}
              label={t('settingsPrinter.enabled')}
            />
          </div>

          <select
            className="bg-gray-700 rounded px-3 py-2 w-full"
            value={mode}
            onChange={(e) => onUpdate({ mode: e.target.value as any })}
          >
            <option value="NETWORK">
              {t('settingsPrinter.modeNetworkOpt')}
            </option>
            <option value="SYSTEM">{t('settingsPrinter.modeUsbOpt')}</option>
            <option value="SERIAL">{t('settingsPrinter.modeSerialOpt')}</option>
          </select>

          <label className="flex items-center gap-2 text-sm">
            {t('settingsPrinter.paperWidth')}
            <select
              className="bg-gray-700 rounded px-3 py-2 flex-1"
              value={p.paperWidthMm === 58 ? 58 : 80}
              onChange={(e) =>
                onUpdate({
                  paperWidthMm: Number(e.target.value) === 58 ? 58 : 80,
                })
              }
            >
              <option value={80}>{t('settingsPrinter.paper80')}</option>
              <option value={58}>{t('settingsPrinter.paper58')}</option>
            </select>
          </label>

          {mode === 'NETWORK' && (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <select
                  className="bg-gray-700 rounded px-3 py-2 flex-1"
                  value={selectedKey}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v) {
                      onUpdate({ ip: '', port: 9100 });
                      return;
                    }
                    const [ip, portStr] = v.split(':');
                    const hit =
                      discovered.find((d) => `${d.ip}:${d.port}` === v) ||
                      ({
                        ip,
                        port: Number(portStr || 9100),
                        name: '',
                        source: 'tcp' as const,
                      } satisfies NetworkPrinterDTO);
                    applyDiscovered(hit);
                  }}
                >
                  <option value="">
                    {scanning
                      ? t('settingsPrinter.scanning')
                      : t('settingsPrinter.selectPrinter')}
                  </option>
                  {dropdownOptions.map((d) => (
                    <option
                      key={`${d.ip}:${d.port}`}
                      value={`${d.ip}:${d.port}`}
                    >
                      {d.name} — {d.ip}:{d.port}
                    </option>
                  ))}
                </select>
                <Button
                  disabled={scanning}
                  onClick={() => void runNetworkScan()}
                >
                  {scanning
                    ? t('settingsPrinter.scanning')
                    : t('settingsPrinter.scan')}
                </Button>
              </div>
              <div className="text-xs opacity-70">
                Scan finds receipt printers on this LAN (raw port 9100). If
                yours is missing, type the address below.
              </div>
              <div className="flex items-center gap-2">
                <input
                  className="bg-gray-700 rounded px-3 py-2 flex-1"
                  placeholder={t('settingsPrinter.ipPlaceholder')}
                  value={p.ip || ''}
                  onChange={(e) => onUpdate({ ip: e.target.value }, false)}
                  onBlur={onCommit}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                />
                <input
                  className="w-28 bg-gray-700 rounded px-3 py-2"
                  type="number"
                  min={1}
                  value={Number(p.port || 9100)}
                  onChange={(e) =>
                    onUpdate({ port: Number(e.target.value) }, false)
                  }
                  onBlur={onCommit}
                />
              </div>
            </div>
          )}

          {mode === 'SYSTEM' && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <select
                  className="bg-gray-700 rounded px-3 py-2 flex-1"
                  value={p.deviceName || ''}
                  onChange={(e) => onUpdate({ deviceName: e.target.value })}
                >
                  <option value="">(default printer)</option>
                  {printers.map((sp) => (
                    <option key={sp.name} value={sp.name}>
                      {sp.name}
                      {sp.isDefault ? ' (default)' : ''}
                    </option>
                  ))}
                </select>
                <Button onClick={() => void onRefreshPrinters()}>
                  {t('settingsPrinter.refresh')}
                </Button>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={p.silent !== false}
                  onChange={(e) => onUpdate({ silent: e.target.checked })}
                />
                Silent print (no OS dialog)
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={p.systemRawEscpos !== false}
                  onChange={(e) =>
                    onUpdate({ systemRawEscpos: e.target.checked })
                  }
                />
                Send raw ESC/POS (recommended for receipt printers)
              </label>
            </div>
          )}

          {mode === 'SERIAL' && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <select
                  className="bg-gray-700 rounded px-3 py-2 flex-1"
                  value={p.serialPath || ''}
                  onChange={(e) => onUpdate({ serialPath: e.target.value })}
                >
                  <option value="">{t('settingsPrinter.selectSerial')}</option>
                  {serialPorts.map((sp) => (
                    <option key={sp.path} value={sp.path}>
                      {sp.path}
                      {sp.manufacturer ? ` (${sp.manufacturer})` : ''}
                    </option>
                  ))}
                </select>
                <Button onClick={() => void onRefreshSerial()}>
                  {t('settingsPrinter.refresh')}
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  className="bg-gray-700 rounded px-3 py-2"
                  type="number"
                  min={1200}
                  placeholder={t('settingsPrinter.baudPlaceholder')}
                  value={Number(p.baudRate || 19200)}
                  onChange={(e) =>
                    onUpdate({ baudRate: Number(e.target.value) }, false)
                  }
                  onBlur={onCommit}
                />
                <select
                  className="bg-gray-700 rounded px-3 py-2"
                  value={p.parity || 'none'}
                  onChange={(e) => onUpdate({ parity: e.target.value as any })}
                >
                  <option value="none">
                    {t('settingsPrinter.parityNone')}
                  </option>
                  <option value="even">
                    {t('settingsPrinter.parityEven')}
                  </option>
                  <option value="odd">{t('settingsPrinter.parityOdd')}</option>
                </select>
                <select
                  className="bg-gray-700 rounded px-3 py-2"
                  value={p.dataBits || 8}
                  onChange={(e) =>
                    onUpdate({ dataBits: Number(e.target.value) as any })
                  }
                >
                  <option value={8}>{t('settingsPrinter.data8')}</option>
                  <option value={7}>{t('settingsPrinter.data7')}</option>
                </select>
                <select
                  className="bg-gray-700 rounded px-3 py-2"
                  value={p.stopBits || 1}
                  onChange={(e) =>
                    onUpdate({ stopBits: Number(e.target.value) as any })
                  }
                >
                  <option value={1}>{t('settingsPrinter.stop1')}</option>
                  <option value={2}>{t('settingsPrinter.stop2')}</option>
                </select>
              </div>
              <div className="text-xs opacity-70">
                Typical Epson: 19200, none, 8, 1.
              </div>
            </div>
          )}

          {/* Test print: sends a "Hello, world!" ESC/POS slip directly to the
              CURRENT (in-memory) profile so admins can validate config
              before saving. Disabled when the profile lacks a destination. */}
          <div className="pt-2 border-t border-gray-700/50">
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                disabled={
                  testing ||
                  (mode === 'NETWORK' && !p.ip) ||
                  (mode === 'SERIAL' && !p.serialPath)
                }
                onClick={() => void runTestPrint()}
              >
                {testing
                  ? t('settingsPrinter.printing')
                  : t('settingsPrinter.testPrint')}
              </Button>
              <span className="text-[11px] opacity-60">
                Sends a Hello-World slip with the values currently shown above.
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function namedTableAreas(
  rows: { name: string; count: number }[],
): { name: string; count: number }[] {
  return rows
    .map((x) => ({ ...x, name: String(x.name || '').trim() }))
    .filter((x) => x.name);
}

function AreasSettings() {
  const { t } = useTranslation();
  const [areas, setAreas] = useState<{ name: string; count: number }[]>([]);
  const [editingArea, setEditingArea] = useState<string | null>(null);
  const [removeIdx, setRemoveIdx] = useState<number | null>(null);
  const addArea = () => setAreas((arr) => [...arr, { name: '', count: 8 }]);
  const lastSavedRef = useRef('');
  // Saving sends the whole list; before it is loaded that is only the rows
  // added on screen, and every other area would be deleted.
  const areasLoadedRef = useRef(false);

  const persistAreas = useCallback(
    async (rows: { name: string; count: number }[]) => {
      if (!areasLoadedRef.current) {
        toast.error(t('settingsAreas.loadFailed'));
        return;
      }
      const named = namedTableAreas(rows);
      const key = JSON.stringify(named);
      if (key === lastSavedRef.current) return;
      lastSavedRef.current = key;
      try {
        await window.api.settings.update({ tableAreas: named });
        toast.success(t('settingsAreas.saved'));
      } catch (e: any) {
        lastSavedRef.current = '';
        toast.error(e?.message || t('settingsAreas.saveFailed'));
      }
    },
    [t],
  );

  useEffect(() => {
    (async () => {
      let s: any;
      try {
        s = await window.api.settings.get();
      } catch {
        toast.error(t('settingsAreas.loadFailed'));
        return;
      }
      const loaded = Array.isArray(s?.tableAreas) ? s.tableAreas : [];
      setAreas(loaded);
      lastSavedRef.current = JSON.stringify(namedTableAreas(loaded));
      areasLoadedRef.current = true;
    })();
  }, []);

  return (
    <div>
      <SettingsHeader
        title={t('settingsAreas.title')}
        description={t('settingsAreas.help')}
        actions={
          <IconButton
            label={t('settingsAreas.addArea')}
            icon={<IconPlus />}
            onClick={addArea}
          />
        }
      />

      <div className="space-y-2">
        {areas.length === 0 ? (
          <SettingsCard>
            <EmptyState
              compact
              title={t('settingsAreas.emptyTitle')}
              description={t('settingsAreas.emptyBody')}
              action={
                <Button variant="primary" onClick={addArea}>
                  <IconPlus />
                  {t('settingsAreas.addArea')}
                </Button>
              }
            />
          </SettingsCard>
        ) : (
          areas.map((a, idx) => (
            <div key={idx} className="flex items-center gap-2 px-0 py-1">
              <Input
                className="flex-1"
                value={a.name}
                autoFocus={!a.name && idx === areas.length - 1}
                onChange={(e) =>
                  setAreas((arr) =>
                    arr.map((x, i) =>
                      i === idx ? { ...x, name: e.target.value } : x,
                    ),
                  )
                }
                onBlur={(e) => {
                  const name = e.target.value;
                  const next = areas.map((x, i) =>
                    i === idx ? { ...x, name } : x,
                  );
                  setAreas(next);
                  if (!String(name).trim()) return;
                  void persistAreas(next);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    (e.target as HTMLInputElement).blur();
                  }
                }}
              />
              <KebabMenu
                label={t('settingsAreas.removeAria', {
                  name: a.name || idx + 1,
                })}
                items={[
                  {
                    label: t('settingsAreas.editLayout'),
                    onSelect: () => {
                      if (!String(a.name || '').trim()) {
                        toast.error(t('settingsAreas.nameFirst'));
                        return;
                      }
                      setEditingArea(a.name.trim());
                    },
                  },
                  {
                    label: t('common.remove'),
                    danger: true,
                    // Removing an area drops its tables from every
                    // device, so ask first.
                    onSelect: () => setRemoveIdx(idx),
                  },
                ]}
              />
            </div>
          ))
        )}
      </div>

      <ConfirmDialog
        open={removeIdx != null && Boolean(areas[removeIdx])}
        title={t('settingsAreas.removeTitle', {
          name: (removeIdx != null && areas[removeIdx]?.name) || '',
        })}
        body={t('settingsAreas.removeBody')}
        confirmLabel={t('common.remove')}
        cancelLabel={t('common.cancel')}
        destructive
        onCancel={() => setRemoveIdx(null)}
        onConfirm={() => {
          const idx = removeIdx;
          setRemoveIdx(null);
          if (idx == null) return;
          const next = areas.filter((_, i) => i !== idx);
          setAreas(next);
          void persistAreas(next);
        }}
      />

      {editingArea && (
        <AreaLayoutEditorModal
          area={editingArea}
          onClose={() => setEditingArea(null)}
        />
      )}
    </div>
  );
}

// Modal that hosts the FloorCanvas in editable mode for a single area.
// The canvas writes to the shared `layout:global:<area>` key on the
// server; every other connected client receives a `layout:changed`
// broadcast and refetches automatically — see `broadcastLayoutChanged`
// in src/main/services/realtime.ts.
function AreaLayoutEditorModal({
  area,
  onClose,
}: {
  area: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // FloorCanvas needs *some* userId for legacy IPC compatibility but the
  // server now ignores it (the layout is shared). Use the admin's id if
  // available, otherwise the current POS user's, otherwise 0.
  const adminUser = useAdminSessionStore((s) => s.user);
  const posUser = useSessionStore((s) => s.user);
  const userId = Number(adminUser?.id || posUser?.id || 0);
  const [editable, setEditable] = useState(true);
  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex"
      onClick={onClose}
    >
      {/* Full-page editor so the design surface fills the screen and
          matches the dimensions/aspect of the waiter floor view. */}
      <div
        className="bg-gray-800 w-full h-full flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-gray-700 flex items-center gap-3 shrink-0">
          <div className="text-base font-semibold flex-1 truncate">
            {t('settingsAreas.layoutTitle', { area })}
          </div>
          <button type="button" className="pos-btn" onClick={onClose}>
            {t('settingsAreas.done')}
          </button>
        </div>
        <div className="flex-1 min-h-0 flex flex-col p-3 sm:p-4">
          <FloorCanvas
            userId={userId}
            area={area}
            editable={editable}
            onEditableChange={setEditable}
            fillAvailableHeight
          />
        </div>
        <div className="px-4 py-2 border-t border-gray-700 text-xs opacity-70 shrink-0">
          {t('settingsAreas.layoutHint')}
        </div>
      </div>
    </div>
  );
}

function AboutSettings() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [businessName, setBusinessName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const setStatus = useStatusToast();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const s: any = await window.api.settings.get().catch(() => null);
        if (cancelled) return;
        setBusinessName(String(s?.restaurantName || '').trim());
        setAddress(String(s?.businessInfo?.address || ''));
        setPhone(String(s?.businessInfo?.phone || ''));
        setEmail(String(s?.businessInfo?.email || ''));
        setWebsite(String(s?.businessInfo?.website || ''));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    setSaving(true);
    try {
      const nm = String(businessName || '').trim();
      if (nm.length < 2) {
        setStatus(t('settingsAbout.nameRequired'), 'warn');
        return;
      }
      const em = String(email || '').trim();
      if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        setStatus(t('settingsAbout.emailInvalid'), 'warn');
        return;
      }
      await window.api.settings.update({
        // Keep backward compatibility: this is the name used across the app today.
        restaurantName: nm,
        businessInfo: {
          address: String(address || ''),
          phone: String(phone || ''),
          email: em,
          website: String(website || ''),
        },
      } as any);
      setStatus(t('settingsAbout.saved'));
    } catch (e: any) {
      setStatus(String(e?.message || t('settingsAbout.saveFailed')), 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsAbout.title')}
        description={t('settingsAbout.receiptHint')}
      />
      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : (
        <SettingsCard>
          <div className="space-y-3">
            <Field label={t('settingsAbout.name')}>
              <Input
                placeholder={t('settingsAbout.namePlaceholder')}
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
              />
            </Field>
            <Field label={t('settingsAbout.address')}>
              <Textarea
                placeholder={t('settingsAbout.addressPlaceholder')}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </Field>
            <Field label={t('settingsAbout.phone')}>
              <Input
                placeholder="+355 …"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
            <Field label={t('settingsAbout.email')}>
              <Input
                placeholder="info@restaurant.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                inputMode="email"
              />
            </Field>
            <Field label={t('settingsAbout.website')}>
              <Input
                placeholder="https://restaurant.com"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                inputMode="url"
              />
            </Field>
            <Button
              variant="primary"
              block
              onClick={() => void save()}
              disabled={saving}
              loading={saving}
            >
              {saving ? t('common.saving') : t('settingsAbout.save')}
            </Button>
          </div>
        </SettingsCard>
      )}
    </div>
  );
}

function LanSettings() {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const lan = (key: string) =>
    t(hasTables ? `adminLan.${key}` : `adminLan.${key}Store`);
  const [loading, setLoading] = useState(true);
  const [requirePairingCode, setRequirePairingCode] = useState(true);
  const [pairingCode, setPairingCode] = useState<string>('');
  const [openAtLogin, setOpenAtLogin] = useState(true);
  const [ips, setIps] = useState<string[]>([]);
  const draftRef = useRef({
    requirePairingCode: true,
    pairingCode: '',
    openAtLogin: true,
  });
  // Every save sends the whole block; before it is loaded that block says
  // phones are off (a failed read, then one toggle, cut every waiter off).
  const lanLoadedRef = useRef(false);

  useEffect(() => {
    (async () => {
      try {
        const [s, ipList] = await Promise.all([
          window.api.settings.get(),
          window.api.network.getIps().catch(() => [] as string[]),
        ]);
        const next = {
          requirePairingCode: Boolean(
            (s as any)?.security?.requirePairingCode ?? true,
          ),
          pairingCode: String((s as any)?.security?.pairingCode || ''),
          openAtLogin: (s as any)?.host?.openAtLogin !== false,
        };
        draftRef.current = next;
        lanLoadedRef.current = true;
        setRequirePairingCode(next.requirePairingCode);
        setPairingCode(next.pairingCode);
        setOpenAtLogin(next.openAtLogin);
        setIps(ipList || []);
      } catch {
        toast.error(t('adminLan.loadFailed'));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  function pickBestLanIp(list: string[]): string {
    const rank = (ip: string) => {
      if (ip.startsWith('192.168.')) return 0; // most common Wi‑Fi LAN
      if (ip.startsWith('10.')) return 1;
      if (
        ip.startsWith('172.16.') ||
        ip.startsWith('172.17.') ||
        ip.startsWith('172.18.') ||
        ip.startsWith('172.19.')
      )
        return 3;
      if (ip.startsWith('172.2') || ip.startsWith('172.3')) return 3; // 172.20-31 (rough)
      if (ip.startsWith('172.')) return 4;
      return 9;
    };
    return (
      (list || [])
        .filter(Boolean)
        .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0] || ''
    );
  }

  const primaryIp = pickBestLanIp(ips);
  // What staff type into the OneTap app when Scan does not find the till.
  const tillAddress = primaryIp ? `${primaryIp}:3333` : '';

  async function persist(patch: {
    requirePairingCode?: boolean;
    pairingCode?: string;
    openAtLogin?: boolean;
  }) {
    if (!lanLoadedRef.current) {
      toast.error(t('adminLan.loadFailed'));
      return;
    }
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    if (patch.requirePairingCode != null)
      setRequirePairingCode(next.requirePairingCode);
    if (patch.pairingCode != null) setPairingCode(next.pairingCode);
    if (patch.openAtLogin != null) setOpenAtLogin(next.openAtLogin);
    try {
      const updated = await window.api.settings.update({
        security: {
          requirePairingCode: next.requirePairingCode,
          ...(patch.pairingCode != null
            ? { pairingCode: next.pairingCode }
            : {}),
        },
        host: { openAtLogin: next.openAtLogin },
      } as any);
      const saved = {
        requirePairingCode: Boolean(
          (updated as any)?.security?.requirePairingCode ?? true,
        ),
        pairingCode: String(
          (updated as any)?.security?.pairingCode || next.pairingCode || '',
        ),
        openAtLogin: (updated as any)?.host?.openAtLogin !== false,
      };
      draftRef.current = saved;
      setRequirePairingCode(saved.requirePairingCode);
      setPairingCode(saved.pairingCode);
      setOpenAtLogin(saved.openAtLogin);
    } catch (e: any) {
      toast.error(String(e?.message || t('adminLan.saveFailed')));
    }
  }

  async function copySetupUrl() {
    if (!tillAddress) return;
    try {
      await navigator.clipboard.writeText(tillAddress);
      toast.success(t('adminLan.copied'));
    } catch {
      toast.error(t('adminLan.copyFailed'));
    }
  }

  return (
    <div>
      <SettingsHeader title={lan('title')} />

      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : (
        <div className="space-y-3">
          <SettingsCard>
            <div className="space-y-4">
              <SettingsToggleRow
                title={t('adminLan.openAtLogin')}
                description={lan('openAtLoginHint')}
                checked={openAtLogin}
                onChange={(next) => void persist({ openAtLogin: next })}
                label={t('adminLan.openAtLogin')}
              />
              <SettingsToggleRow
                title={t('adminLan.requirePairing')}
                description={t('adminLan.requirePairingHelp')}
                checked={requirePairingCode}
                onChange={(next) => void persist({ requirePairingCode: next })}
                label={t('adminLan.requirePairing')}
              />
            </div>
          </SettingsCard>

          <SettingsCard
            title={t('adminLan.pairingCode')}
            description={lan('pairingHint')}
            actions={
              <KebabMenu
                label={t('common.moreActions')}
                items={[
                  {
                    label: t('adminLan.regenerate'),
                    onSelect: () => {
                      const n = new Uint32Array(1);
                      crypto.getRandomValues(n);
                      const code = String(100000 + (n[0] % 900000));
                      void persist({ pairingCode: code });
                    },
                  },
                ]}
              />
            }
          >
            <Input value={pairingCode || t('adminLan.notGenerated')} readOnly />
          </SettingsCard>

          <SettingsCard
            title={t('adminLan.setupLink')}
            description={tillAddress ? lan('setupHint') : t('adminLan.noWifi')}
          >
            {tillAddress ? (
              <div className="flex items-center gap-2">
                <Input
                  className="min-w-0 flex-1 text-[12px]"
                  value={tillAddress}
                  readOnly
                />
                <IconButton
                  label={t('adminLan.copy')}
                  icon={<IconCopy />}
                  onClick={() => void copySetupUrl()}
                />
              </div>
            ) : null}
          </SettingsCard>
        </div>
      )}
    </div>
  );
}

/**
 * Cash declared to the tax service by hand (QA round 6, fiscal): the
 * opening float as counted, and cash put in or taken out during the day.
 */
/** End-of-day Z report: issue one, see the latest, print one again. */
function ZReports() {
  const { t } = useTranslation();
  const api = (window.api as any).admin as
    | {
        issueZReport?: (i?: { confirmEmpty?: boolean }) => Promise<any>;
        listZReports?: () => Promise<any[]>;
        reprintZReport?: (i: { number: number }) => Promise<any>;
      }
    | undefined;
  const [rows, setRows] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const load = useCallback(async () => {
    try {
      setRows((await api?.listZReports?.()) ?? []);
    } catch {
      setRows([]);
    }
  }, [api]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!api?.issueZReport) return null;
  const issue = async () => {
    if (!window.confirm(t('zReport.confirm'))) return;
    setBusy(true);
    setStatus(null);
    try {
      let r = await api.issueZReport!();
      // Nothing since the last Z: issue an empty one only if asked to.
      if (r?.code === 'Z_EMPTY') {
        if (!window.confirm(t('zReport.confirmEmpty'))) return;
        r = await api.issueZReport!({ confirmEmpty: true });
      }
      // Not issued (the figures could not all be read): nothing was
      // numbered, so the same Z can be tried again.
      if (r?.ok === false) {
        setStatus({ ok: false, text: String(r?.error || t('zReport.failed')) });
        return;
      }
      setStatus({
        ok: true,
        text: t(r?.printed ? 'zReport.issued' : 'zReport.issuedNotPrinted', {
          number: r?.report?.number,
        }),
      });
      await load();
    } catch (e: any) {
      setStatus({ ok: false, text: String(e?.message || t('zReport.failed')) });
    } finally {
      setBusy(false);
    }
  };
  const reprint = async (number: number) => {
    setBusy(true);
    try {
      const r = await api.reprintZReport?.({ number });
      setStatus(
        r?.ok
          ? { ok: true, text: t('zReport.reprinted', { number }) }
          : { ok: false, text: String(r?.error || t('zReport.failed')) },
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="block mt-4">
      <div className="text-sm mb-1">{t('zReport.title')}</div>
      <div className="text-[11px] opacity-60 mb-2">{t('zReport.help')}</div>
      <button
        type="button"
        disabled={busy}
        className="px-3 py-1.5 rounded bg-blue-700 hover:bg-blue-800 disabled:opacity-50"
        onClick={() => void issue()}
      >
        {t('zReport.issue')}
      </button>
      {status ? (
        <div
          className={`text-xs mt-2 ${status.ok ? 'text-emerald-400' : 'text-red-400'}`}
        >
          {status.text}
        </div>
      ) : null}
      {rows.length ? (
        <ul className="mt-3 flex flex-col gap-1 text-xs">
          {rows.map((z) => (
            <li key={z.number} className="flex items-center gap-2">
              <span className="font-medium">Z {z.number}</span>
              <span className="opacity-70">
                {new Date(z.issuedAt).toLocaleString()} ·{' '}
                {t('zReport.salesCount', { count: z.sales?.count ?? 0 })} ·{' '}
                {Number(z.sales?.gross ?? 0).toFixed(2)} {z.currency}
              </span>
              <button
                type="button"
                disabled={busy}
                className="ml-auto px-2 py-0.5 rounded bg-gray-700 hover:bg-gray-600 disabled:opacity-50"
                onClick={() => void reprint(Number(z.number))}
              >
                {t('zReport.reprint')}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function CashDeclarations() {
  const { t } = useTranslation();
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(
    null,
  );
  const declare = async (kind: 'opening' | 'deposit' | 'withdraw') => {
    const n = Number(String(amount).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || (kind !== 'opening' && n <= 0)) {
      setStatus({ ok: false, text: t('fiscal.cashAmountInvalid') });
      return;
    }
    const api = (window.api.settings as any).declareCash as
      | ((input: any) => Promise<any>)
      | undefined;
    if (!api) return;
    setBusy(true);
    setStatus(null);
    try {
      const r = await api({ kind, amount: n, requestKey: newIdempotencyKey() });
      if (r?.ok) {
        setStatus({
          ok: true,
          text:
            r.kind === 'already-declared'
              ? t('fiscal.cashAlreadyDeclared')
              : t('fiscal.cashDeclared'),
        });
        setAmount('');
      } else {
        setStatus({
          ok: false,
          text: String(r?.error || t('fiscal.cashFailed')),
        });
      }
    } catch (e: any) {
      setStatus({
        ok: false,
        text: String(e?.message || t('fiscal.cashFailed')),
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="block">
      <div className="text-sm mb-1">{t('fiscal.cashDeclarations')}</div>
      <div className="text-[11px] opacity-60 mb-2">
        {t('fiscal.cashDeclarationsHelp')}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="bg-gray-700 rounded px-3 py-2 w-36"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="0 L"
          aria-label={t('fiscal.cashDeclarations')}
          disabled={busy}
        />
        <button
          type="button"
          className="pos-btn"
          disabled={busy}
          onClick={() => void declare('opening')}
        >
          {t('fiscal.cashOpening')}
        </button>
        <button
          type="button"
          className="pos-btn"
          disabled={busy}
          onClick={() => void declare('deposit')}
        >
          {t('fiscal.cashIn')}
        </button>
        <button
          type="button"
          className="pos-btn"
          disabled={busy}
          onClick={() => void declare('withdraw')}
        >
          {t('fiscal.cashOut')}
        </button>
      </div>
      {status ? (
        <div
          className={`text-[12px] mt-1 ${status.ok ? 'text-emerald-300' : 'text-rose-300'}`}
        >
          {status.text}
        </div>
      ) : null}
    </div>
  );
}
