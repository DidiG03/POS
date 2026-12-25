import {
  SettingsCard,
  SettingsToggleRow,
} from '../../../components/SettingsChrome';

import { Segmented } from '../../../../components/ui/Segmented';

import type { PrefDraft } from './prefDraft';
import type { TFunction } from 'i18next';

export type AutoCloseCardProps = {
  t: TFunction<'translation', undefined>;
  hasTables: boolean;
  autoCloseShiftEnabled: boolean;
  setAutoCloseShiftEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  persistImmediate: (patch?: Partial<PrefDraft>) => void;
  autoCloseShiftHours: 12 | 24;
  setAutoCloseShiftHours: React.Dispatch<React.SetStateAction<12 | 24>>;
};

export function AutoCloseCard({
  t,
  hasTables,
  autoCloseShiftEnabled,
  setAutoCloseShiftEnabled,
  persistImmediate,
  autoCloseShiftHours,
  setAutoCloseShiftHours,
}: AutoCloseCardProps) {
  return (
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
  );
}
