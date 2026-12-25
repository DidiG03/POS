import {
  SettingsCard,
  SettingsToggleRow,
} from '../../../components/SettingsChrome';

import type { PrefDraft } from './prefDraft';

import type { TFunction } from 'i18next';

export type ApprovalsCardProps = {
  t: TFunction<'translation', undefined>;
  hasTables: boolean;
  requireMgrDiscount: boolean;
  setRequireMgrDiscount: React.Dispatch<React.SetStateAction<boolean>>;
  persistImmediate: (patch?: Partial<PrefDraft>) => void;
  requireMgrVoid: boolean;
  setRequireMgrVoid: React.Dispatch<React.SetStateAction<boolean>>;
  requireMgrServiceRemoval: boolean;
  setRequireMgrServiceRemoval: React.Dispatch<React.SetStateAction<boolean>>;
};

export function ApprovalsCard({
  t,
  hasTables,
  requireMgrDiscount,
  setRequireMgrDiscount,
  persistImmediate,
  requireMgrVoid,
  setRequireMgrVoid,
  requireMgrServiceRemoval,
  setRequireMgrServiceRemoval,
}: ApprovalsCardProps) {
  return (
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
  );
}
