import {
  IconBuilding,
  IconCard,
  IconCloudDown,
  IconGrid,
  IconLock,
  IconMonitor,
  IconPrinter,
  IconReceipt,
  IconRefresh,
  IconSliders,
  IconWifi,
} from '../../../components/icons';

export type SectionKey =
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

export const NAV_GROUPS: Array<{ labelKey: string; keys: SectionKey[] }> = [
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

export const ALL_SECTION_KEYS: SectionKey[] = NAV_GROUPS.flatMap((g) => g.keys);

export const SETTINGS_SECTION_STORAGE = 'pos_admin_settings_section';

export function isSectionKey(
  value: string | null | undefined,
): value is SectionKey {
  return Boolean(value && (ALL_SECTION_KEYS as string[]).includes(value));
}

export function readStoredSection(): SectionKey | null {
  try {
    const value = sessionStorage.getItem(SETTINGS_SECTION_STORAGE);
    return isSectionKey(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeStoredSection(key: SectionKey) {
  try {
    sessionStorage.setItem(SETTINGS_SECTION_STORAGE, key);
  } catch {
    // ignore quota / private-mode failures
  }
}

export const SECTION_ICONS: Record<SectionKey, typeof IconPrinter> = {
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

export function SectionIcon({ k }: { k: SectionKey }) {
  const Icon = SECTION_ICONS[k];
  return <Icon className="pos-icon shrink-0 opacity-80" />;
}
