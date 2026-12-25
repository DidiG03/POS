import { useTranslation } from 'react-i18next';
import type { PrintRouteDTO } from '@shared/ipc';
import { KebabMenu } from '../../components/SettingsChrome';
import { Input, Select } from '../../../components/ui/Field';
import { IconClose } from '../../../components/icons';

export function RoutingCard({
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
              className="inline-flex max-w-full items-center gap-1 rounded-md border border-white/10 bg-[var(--pos-surface-2)] px-2 py-1 text-xs"
            >
              <span className="truncate">{c.label}</span>
              {c.missing ? (
                <span
                  className="text-2xs text-gray-500"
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
        <div className="text-xs text-gray-500">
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
