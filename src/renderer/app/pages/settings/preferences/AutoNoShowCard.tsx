import type { PrefDraft } from './prefDraft';
import { SettingsToggleRow } from '../../../components/SettingsChrome';
import { Field, Input } from '../../../../components/ui/Field';
import { Segmented } from '../../../../components/ui/Segmented';

import type { TFunction } from 'i18next';

export type AutoNoShowCardProps = {
  t: TFunction<'translation', undefined>;
  reservationNoShowEnabled: boolean;
  setReservationNoShowEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  persistImmediate: (patch?: Partial<PrefDraft>) => void;
  reservationNoShowMinutes: number;
  setReservationNoShowMinutes: React.Dispatch<React.SetStateAction<number>>;
  persistDebounced: (patch?: Partial<PrefDraft>) => void;
};

export function AutoNoShowCard({
  t,
  reservationNoShowEnabled,
  setReservationNoShowEnabled,
  persistImmediate,
  reservationNoShowMinutes,
  setReservationNoShowMinutes,
  persistDebounced,
}: AutoNoShowCardProps) {
  return (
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
  );
}
