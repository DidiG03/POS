import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type KdsStation } from '@shared/kdsStations';
import { Button } from '../../../components/ui/Button';
import { Field, Input, Select } from '../../../components/ui/Field';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';
import { resolveCategoryIcon, type CategoryIconId } from '@shared/categoryIcon';
import { CategoryIconPicker } from '../../../components/CategoryGlyph';
import { MenuCategory } from './menuTypes';
import {
  CATEGORY_PRESETS,
  isPresetName,
  presetLabel,
  KdsStationSelect,
} from './menuHelpers';

export const OTHER_CATEGORY = '__OTHER__' as const;

export function CategoryEditor({
  category,
  allCategories,
  disabled,
  onSave,
  onDelete,
  showDelete = true,
}: {
  category: MenuCategory;
  allCategories: MenuCategory[];
  disabled: boolean;
  onSave: (patch: {
    name?: string;
    sortOrder?: number;
    color?: string | null;
    icon?: string | null;
    active?: boolean;
    kdsStation?: KdsStation | null;
  }) => Promise<any>;
  onDelete: () => Promise<any>;
  showDelete?: boolean;
}) {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [name, setName] = useState(category.name);
  // A name typed under "Other…" is a real category name, not a legacy
  // one: keep it editable as text instead of labelling it "Legacy:".
  const [customName, setCustomName] = useState(
    () => !isPresetName(category.name),
  );
  const [color, setColor] = useState<string>(
    String(category.color || '#374151'),
  );
  const [colorText, setColorText] = useState<string>(
    String(category.color || '#374151'),
  );
  const [sortOrder, setSortOrder] = useState(String(category.sortOrder ?? 0));
  const [kdsStation, setKdsStation] = useState<KdsStation | ''>(
    (category.kdsStation as KdsStation | null) ?? '',
  );
  const [icon, setIcon] = useState<CategoryIconId>(() =>
    resolveCategoryIcon(category.icon, category.name),
  );

  useEffect(() => {
    setName(category.name);
    setCustomName(!isPresetName(category.name));
    const next = String(category.color || '#374151');
    setColor(next);
    setColorText(next);
    setSortOrder(String(category.sortOrder ?? 0));
    setKdsStation((category.kdsStation as KdsStation | null) ?? '');
    setIcon(resolveCategoryIcon(category.icon, category.name));
  }, [
    category.id,
    category.name,
    category.sortOrder,
    category.color,
    category.icon,
    category.kdsStation,
  ]);

  function normalizeColorInput(v: string): string | null {
    const raw = String(v || '').trim();
    if (!raw) return null;
    const up = raw.startsWith('#')
      ? raw.toUpperCase()
      : `#${raw.toUpperCase()}`;
    if (/^#[0-9A-F]{6}$/.test(up)) return up;
    return null;
  }

  const nextName = name.trim();
  const nameTaken = Boolean(
    nextName &&
      allCategories.some(
        (c) =>
          Number(c.id) !== Number(category.id) &&
          String(c.name || '')
            .trim()
            .toLowerCase() === nextName.toLowerCase(),
      ),
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
        <Field
          className="md:col-span-6"
          label={t('adminMenu.name')}
          error={nameTaken ? t('adminMenu.nameTaken') : undefined}
        >
          {hasTables ? (
            <div className="space-y-2">
              <Select
                value={customName ? OTHER_CATEGORY : name}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next === OTHER_CATEGORY) {
                    setCustomName(true);
                    if (isPresetName(name)) setName('');
                    return;
                  }
                  setCustomName(false);
                  setName(next);
                }}
                disabled={disabled}
              >
                {CATEGORY_PRESETS.map((n) => (
                  <option key={n} value={n}>
                    {presetLabel(t, n)}
                  </option>
                ))}
                <option value={OTHER_CATEGORY}>{t('adminMenu.other')}</option>
              </Select>
              {customName ? (
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('adminMenu.categoryNamePlaceholder')}
                  disabled={disabled}
                />
              ) : null}
            </div>
          ) : (
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('adminMenu.categoryNamePlaceholder')}
              disabled={disabled}
            />
          )}
        </Field>
        <Field className="md:col-span-6" label={t('adminMenu.color')}>
          <div className="flex items-center gap-2">
            <input
              type="color"
              className="h-[var(--pos-control-h)] w-12 shrink-0 cursor-pointer rounded border border-white/10 bg-transparent"
              value={color}
              onChange={(e) => {
                setColor(e.target.value);
                setColorText(e.target.value);
              }}
              title={t('adminMenu.pickColor')}
              disabled={disabled}
            />
            <Input
              className="font-mono"
              placeholder="#RRGGBB"
              value={colorText}
              onChange={(e) => setColorText(e.target.value)}
              onBlur={() => {
                const norm = normalizeColorInput(colorText);
                if (norm) {
                  setColor(norm);
                  setColorText(norm);
                }
              }}
            />
          </div>
        </Field>
        {hasTables ? (
          <Field
            className="md:col-span-12"
            label={t('adminMenu.kdsDisplay')}
            hint={t('adminMenu.kdsHint')}
          >
            <KdsStationSelect
              value={kdsStation}
              onChange={setKdsStation}
              disabled={disabled}
            />
          </Field>
        ) : null}
        <Field
          className="md:col-span-12"
          label={t('adminMenu.categoryIcon')}
          hint={t('adminMenu.categoryIconHint')}
        >
          <CategoryIconPicker
            value={icon}
            onChange={setIcon}
            disabled={disabled}
          />
        </Field>
      </div>

      <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button
          block
          disabled={disabled || nameTaken || !nextName}
          onClick={() => {
            const norm =
              normalizeColorInput(colorText) ?? (color ? String(color) : null);
            if (nameTaken || !nextName) return;
            onSave({
              name: name.trim(),
              color: norm,
              icon,
              sortOrder: Number(sortOrder || 0),
              kdsStation: kdsStation || null,
            });
          }}
        >
          {t('common.save')}
        </Button>
        {showDelete ? (
          <Button
            variant="danger"
            disabled={disabled}
            onClick={() => onDelete()}
          >
            {t('common.delete')}
          </Button>
        ) : null}
      </div>
      {showDelete ? (
        <div className="text-xs text-gray-500">
          {t('adminMenu.deleteCategoryHint')}
        </div>
      ) : null}
    </div>
  );
}
