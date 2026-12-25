import type { PrefDraft } from './prefDraft';
import {
  SettingsCard,
  SettingsToggleRow,
} from '../../../components/SettingsChrome';
import { Input } from '../../../../components/ui/Field';
import { Segmented } from '../../../../components/ui/Segmented';

import type { TFunction } from 'i18next';

export type ServiceChargeCardProps = {
  hasTables: boolean;
  t: TFunction<'translation', undefined>;
  enabled: boolean;
  setEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  persistImmediate: (patch?: Partial<PrefDraft>) => void;
  mode: 'PERCENT' | 'AMOUNT';
  setMode: React.Dispatch<React.SetStateAction<'PERCENT' | 'AMOUNT'>>;
  value: string;
  setValue: React.Dispatch<React.SetStateAction<string>>;
  persistDebounced: (patch?: Partial<PrefDraft>) => void;
};

export function ServiceChargeCard({
  hasTables,
  t,
  enabled,
  setEnabled,
  persistImmediate,
  mode,
  setMode,
  value,
  setValue,
  persistDebounced,
}: ServiceChargeCardProps) {
  return (
    <>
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
    </>
  );
}
