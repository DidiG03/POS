import type { PrefDraft } from './prefDraft';
import { Segmented } from '../../../../components/ui/Segmented';

import type { TFunction } from 'i18next';

export type OverdueCardProps = {
  overdueTablesHours: 6 | 12 | 24 | 48;
  setOverdueTablesHours: React.Dispatch<React.SetStateAction<6 | 12 | 24 | 48>>;
  persistImmediate: (patch?: Partial<PrefDraft>) => void;
  t: TFunction<'translation', undefined>;
  overdueTablesAction: 'remind' | 'void';
  setOverdueTablesAction: React.Dispatch<
    React.SetStateAction<'remind' | 'void'>
  >;
};

export function OverdueCard({
  overdueTablesHours,
  setOverdueTablesHours,
  persistImmediate,
  t,
  overdueTablesAction,
  setOverdueTablesAction,
}: OverdueCardProps) {
  return (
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
      <p className="text-xs text-gray-400">
        {overdueTablesAction === 'void'
          ? t('preferences.overdueVoidHelp')
          : t('preferences.overdueRemindHelp')}
      </p>
    </div>
  );
}
