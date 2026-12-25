import {
  SettingsCard,
  SettingsToggleRow,
} from '../../../components/SettingsChrome';

import { Segmented } from '../../../../components/ui/Segmented';

import type { PrefDraft } from './prefDraft';

import type { TFunction } from 'i18next';

export type ClockCaptureCardProps = {
  t: TFunction<'translation', undefined>;
  hasTables: boolean;
  captureClockInOut: boolean;
  setCaptureClockInOut: React.Dispatch<React.SetStateAction<boolean>>;
  setBlockShiftReopenEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  persistImmediate: (patch?: Partial<PrefDraft>) => void;
  cashCountOut: boolean;
  setCashCountOut: React.Dispatch<React.SetStateAction<boolean>>;
  blockShiftReopenEnabled: boolean;
  blockShiftReopenHours: 2 | 4 | 8 | 12 | 24;
  setBlockShiftReopenHours: React.Dispatch<
    React.SetStateAction<2 | 4 | 8 | 12 | 24>
  >;
};

export function ClockCaptureCard({
  t,
  hasTables,
  captureClockInOut,
  setCaptureClockInOut,
  setBlockShiftReopenEnabled,
  persistImmediate,
  cashCountOut,
  setCashCountOut,
  blockShiftReopenEnabled,
  blockShiftReopenHours,
  setBlockShiftReopenHours,
}: ClockCaptureCardProps) {
  return (
    <SettingsCard
      title={t(
        hasTables
          ? 'preferences.captureClockTitle'
          : 'preferences.captureClockTitleStore',
      )}
      description={t(
        hasTables
          ? 'preferences.captureClockHelp'
          : 'preferences.captureClockHelpStore',
      )}
    >
      <div className="space-y-3">
        <SettingsToggleRow
          title={t('preferences.captureClockEnable')}
          description={t('preferences.captureClockEnableHelp')}
          checked={captureClockInOut}
          onChange={(next) => {
            setCaptureClockInOut(next);
            if (!next) setBlockShiftReopenEnabled(false);
            persistImmediate({
              captureClockInOut: next,
              ...(next ? {} : { blockShiftReopenEnabled: false }),
            });
          }}
          label={t('preferences.captureClockEnable')}
        />
        <SettingsToggleRow
          title={t('preferences.cashCountTitle')}
          description={t('preferences.cashCountHelp')}
          checked={captureClockInOut && cashCountOut}
          disabled={!captureClockInOut}
          onChange={(next) => {
            setCashCountOut(next);
            persistImmediate({ cashCountOut: next });
          }}
          label={t('preferences.cashCountTitle')}
        />
        <SettingsToggleRow
          title={t('preferences.blockShiftReopenEnable')}
          description={t(
            hasTables
              ? 'preferences.blockShiftReopenEnableHelp'
              : 'preferences.blockShiftReopenEnableHelpStore',
          )}
          checked={blockShiftReopenEnabled && captureClockInOut}
          disabled={!captureClockInOut}
          onChange={(next) => {
            if (!captureClockInOut) return;
            setBlockShiftReopenEnabled(next);
            persistImmediate({ blockShiftReopenEnabled: next });
          }}
          label={t('preferences.blockShiftReopenEnable')}
        />
        <div
          className={
            captureClockInOut && blockShiftReopenEnabled
              ? ''
              : 'pointer-events-none opacity-45'
          }
        >
          <div className="mb-2 text-ui font-medium text-[color:var(--pos-fg)]">
            {t('preferences.blockShiftReopenHours')}
          </div>
          <p className="mb-2 text-xs leading-snug text-[color:var(--pos-fg-muted)]">
            {t('preferences.blockShiftReopenHoursHelp')}
          </p>
          <Segmented
            block
            value={blockShiftReopenHours}
            onChange={(next) => {
              setBlockShiftReopenHours(next);
              persistImmediate({ blockShiftReopenHours: next });
            }}
            ariaLabel={t('preferences.blockShiftReopenHours')}
            options={[
              {
                value: 2,
                label: t('preferences.hours2'),
                disabled: !captureClockInOut || !blockShiftReopenEnabled,
              },
              {
                value: 4,
                label: t('preferences.hours4'),
                disabled: !captureClockInOut || !blockShiftReopenEnabled,
              },
              {
                value: 8,
                label: t('preferences.hours8'),
                disabled: !captureClockInOut || !blockShiftReopenEnabled,
              },
              {
                value: 12,
                label: t('preferences.hours12'),
                disabled: !captureClockInOut || !blockShiftReopenEnabled,
              },
              {
                value: 24,
                label: t('preferences.hours24'),
                disabled: !captureClockInOut || !blockShiftReopenEnabled,
              },
            ]}
          />
        </div>
      </div>
    </SettingsCard>
  );
}
