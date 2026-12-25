import { useTranslation } from 'react-i18next';
import { type KdsStation } from '@shared/kdsStations';
import { Select } from '../../../components/ui/Field';
import { Modal as KitModal } from '../../../components/ui/Modal';

export const CATEGORY_PRESETS = [
  'Drinks',
  'Food',
  'Desserts',
  'Starters',
  'Mains',
  'Sides',
  'Salads',
  'Breakfast',
  'Hot Drinks',
  'Soft Drinks',
  'Alcohol',
] as const;

export function isPresetName(name: string): boolean {
  const n = String(name || '')
    .trim()
    .toLowerCase();
  return CATEGORY_PRESETS.some((p) => p.toLowerCase() === n);
}

export function guessDefaultKdsStation(name: string): KdsStation | null {
  const n = String(name || '')
    .trim()
    .toLowerCase();
  if (
    n === 'drinks' ||
    n === 'hot drinks' ||
    n === 'soft drinks' ||
    n === 'alcohol' ||
    n === 'beverages'
  ) {
    return 'BAR';
  }
  if (
    n === 'food' ||
    n === 'starters' ||
    n === 'mains' ||
    n === 'sides' ||
    n === 'salads' ||
    n === 'breakfast' ||
    n === 'desserts'
  ) {
    return 'KITCHEN';
  }
  return null;
}

export function kdsLinkLabel(
  t: (key: string) => string,
  station: KdsStation | null | undefined,
): string {
  if (!station) return t('adminMenu.notOnKds');
  return t(`kdsSettings.station${station}`);
}

export function presetLabel(
  t: (key: string, opts?: { defaultValue?: string }) => string,
  name: string,
) {
  return t(`adminMenu.presets.${name.replace(/\s+/g, '')}`, {
    defaultValue: name,
  });
}

/** A menu rate of 0 means "not set": the default rate is charged and filed. */
export function vatRateUnset(rate: unknown): boolean {
  const n = Number(rate);
  return !(Number.isFinite(n) && n > 0);
}

export function vatPercent(rate: number): number {
  const n = Number(rate);
  if (!Number.isFinite(n)) return 0;
  return n > 1 ? Math.round(n) : Math.round(n * 100);
}

export function KdsStationSelect({
  value,
  onChange,
  disabled,
}: {
  value: KdsStation | '';
  onChange: (next: KdsStation | '') => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Select
      value={value}
      onChange={(e) => onChange((e.target.value || '') as KdsStation | '')}
      disabled={disabled}
    >
      <option value="">{t('adminMenu.notOnKds')}</option>
      {(['KITCHEN', 'BAR', 'DESSERT'] as KdsStation[]).map((st) => (
        <option key={st} value={st}>
          {t(`kdsSettings.station${st}`)}
        </option>
      ))}
    </Select>
  );
}

/**
 * The admin menu's dialog frame. Same props as before; the kit's Modal
 * now draws it (focus trap, Escape, the backdrop ghost-tap guard).
 */
export function Modal({
  title,
  subtitle,
  children,
  onClose,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const description =
    subtitle !== undefined ? subtitle || undefined : t('adminMenu.modalHint');
  return (
    <KitModal
      open
      size="xl"
      title={title}
      description={description}
      onClose={onClose}
    >
      <div className="admin-panel p-4 sm:p-5">{children}</div>
    </KitModal>
  );
}
