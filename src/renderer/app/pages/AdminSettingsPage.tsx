import { lazy, Suspense, useEffect, type ComponentType } from 'react';
import { retryLazyImport } from '../../utils/lazyRetry';
import { PageSpinner } from '../../components/PageSpinner';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { cn } from '../../components/ui/cn';
import {
  SETTINGS_NAV_COLLAPSED_KEY,
  SidebarCollapseToggle,
  useStoredFlag,
} from '../../components/SidebarCollapseToggle';
import { useLicenseCapabilities } from '../../stores/licenseCapabilities';
import {
  SectionKey,
  NAV_GROUPS,
  isSectionKey,
  readStoredSection,
  writeStoredSection,
  SectionIcon,
} from './settings/sections';

/** Each section is its own chunk: only the one on screen is downloaded. */
function lazySection<T extends ComponentType>(
  load: () => Promise<{ default: T }>,
) {
  return lazy(() => retryLazyImport(load));
}
const FiscalSettings = lazySection(() =>
  import('./settings/FiscalSettings').then((m) => ({
    default: m.FiscalSettings,
  })),
);
const SystemUpdatesSettings = lazySection(() =>
  import('./settings/SystemUpdatesSettings').then((m) => ({
    default: m.SystemUpdatesSettings,
  })),
);
const BillingSettings = lazySection(() =>
  import('./settings/BillingSettings').then((m) => ({
    default: m.BillingSettings,
  })),
);
const PreferencesSettings = lazySection(() =>
  import('./settings/PreferencesSettings').then((m) => ({
    default: m.PreferencesSettings,
  })),
);
const DiskProtectionSettings = lazySection(() =>
  import('./settings/DiskProtectionSettings').then((m) => ({
    default: m.DiskProtectionSettings,
  })),
);
const BackupsSettings = lazySection(() =>
  import('./settings/BackupsSettings').then((m) => ({
    default: m.BackupsSettings,
  })),
);
const KdsSettings = lazySection(() =>
  import('./settings/KdsSettings').then((m) => ({ default: m.KdsSettings })),
);
const PrinterSettings = lazySection(() =>
  import('./settings/PrinterSettings').then((m) => ({
    default: m.PrinterSettings,
  })),
);
const AreasSettings = lazySection(() =>
  import('./settings/AreasSettings').then((m) => ({
    default: m.AreasSettings,
  })),
);
const AboutSettings = lazySection(() =>
  import('./settings/AboutSettings').then((m) => ({
    default: m.AboutSettings,
  })),
);
const LanSettings = lazySection(() =>
  import('./settings/LanSettings').then((m) => ({ default: m.LanSettings })),
);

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
                    'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-2 text-xs font-medium transition-colors',
                    section === key
                      ? 'border-accent/50 bg-accent-soft text-gray-100'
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
          <Suspense
            fallback={
              <div className="relative min-h-[40vh]">
                <PageSpinner variant="overlay" />
              </div>
            }
          >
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
          </Suspense>
        </div>
      </div>
    </div>
  );
}
