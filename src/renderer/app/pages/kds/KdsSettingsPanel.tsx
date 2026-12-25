import { kdsStationLabel } from '@shared/kdsStations';
import { type KdsTheme } from '../../../utils/kdsDisplayConfig';

import type { TFunction } from 'i18next';
import type { KdsStation } from '../../../../shared/kdsStations';

import type { NavigateFunction } from 'react-router-dom';

export type KdsSettingsPanelProps = {
  tr: TFunction<'translation', undefined>;
  enabledStations: KdsStation[];
  station: KdsStation;
  setStation: (next: KdsStation) => void;
  theme: KdsTheme;
  setTheme: (next: KdsTheme) => void;
  cooker: boolean;
  setCooker: (next: boolean) => void;
  ageTh: { warningMinutes: number; lateMinutes: number };
  isStandaloneKds: boolean;
  updateMessage: string | null;
  handleCheckForUpdates: () => Promise<void>;
  updateChecking: boolean;
  handleQuitKds: () => Promise<void>;
  posHost:
    | { host?: string | undefined; httpPort?: number | undefined }
    | undefined;
  navigate: NavigateFunction;
};

export function KdsSettingsPanel({
  tr,
  enabledStations,
  station,
  setStation,
  theme,
  setTheme,
  cooker,
  setCooker,
  ageTh,
  isStandaloneKds,
  updateMessage,
  handleCheckForUpdates,
  updateChecking,
  handleQuitKds,
  posHost,
  navigate,
}: KdsSettingsPanelProps) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto space-y-5 max-w-3xl">
      <section className="bg-gray-900 border border-gray-800 rounded-lg p-4 space-y-3">
        <div className="text-sm font-semibold">{tr('kds.displayStation')}</div>
        <div className="text-xs opacity-70">{tr('kds.displayStationHelp')}</div>
        <div className="flex flex-wrap gap-2">
          {enabledStations.map((st) => {
            const active = station === st;
            return (
              <button
                key={st}
                type="button"
                onClick={() => setStation(st)}
                className={`px-4 py-2 rounded-lg text-sm font-medium ${
                  active
                    ? 'bg-success-strong text-white'
                    : 'bg-gray-800 text-gray-200 hover:bg-gray-700'
                }`}
              >
                {tr(`kdsSettings.station${st}`, {
                  defaultValue: kdsStationLabel(st),
                })}
              </button>
            );
          })}
        </div>
      </section>

      <section className="bg-gray-900 border border-gray-800 rounded-lg p-4 space-y-3">
        <div className="text-sm font-semibold">{tr('kds.theme')}</div>
        <div className="text-xs opacity-70">{tr('kds.themeHelp')}</div>
        <div className="flex flex-wrap gap-2">
          {(['dark', 'light'] as const).map((opt) => {
            const active = theme === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => setTheme(opt)}
                aria-pressed={active}
                className={`px-4 py-2 rounded-lg text-sm font-medium ${
                  active
                    ? 'bg-success-strong text-white'
                    : 'bg-gray-800 text-gray-200 hover:bg-gray-700'
                }`}
              >
                {tr(
                  opt === 'dark'
                    ? 'preferences.themeDark'
                    : 'preferences.themeLight',
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section className="bg-gray-900 border border-gray-800 rounded-lg p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold">
              {tr('kds.cookerScreen')}
            </div>
            <div className="text-xs opacity-70">{tr('kds.cookerHelp')}</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={cooker}
            aria-label={tr('kds.cookerScreen')}
            onClick={() => setCooker(!cooker)}
            style={{ minHeight: 0 }}
            className={`relative inline-flex h-6 w-[2.625rem] shrink-0 items-center rounded-full transition-colors before:absolute before:left-1/2 before:top-1/2 before:size-11 before:-translate-x-1/2 before:-translate-y-1/2 ${
              cooker ? 'bg-success-strong' : 'bg-gray-700'
            }`}
          >
            <span
              className={`inline-block size-5 transform rounded-full bg-white shadow-sm transition-transform ${
                cooker ? 'translate-x-[1.125rem]' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>
        {cooker ? (
          <div className="text-xs text-success">{tr('kds.cookerOn')}</div>
        ) : null}
      </section>

      {isStandaloneKds ? (
        <section className="bg-gray-900 border border-gray-800 rounded-lg p-4 space-y-3">
          <div className="text-sm font-semibold">{tr('kds.app')}</div>
          <div className="text-xs opacity-70">{tr('kds.appHelp')}</div>
          {updateMessage ? (
            <div className="text-sm text-success/90">{updateMessage}</div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleCheckForUpdates()}
              disabled={updateChecking}
              className="px-4 py-2 rounded-lg bg-accent-strong hover:bg-accent-strong/85 disabled:opacity-50 text-sm font-medium"
            >
              {updateChecking
                ? tr('kds.checkingUpdates')
                : tr('kds.checkUpdates')}
            </button>
            <button
              type="button"
              onClick={() => void handleQuitKds()}
              className="px-4 py-2 rounded-lg bg-gray-800 hover:bg-gray-700 text-sm font-medium"
            >
              {tr('kds.quitApp')}
            </button>
          </div>
        </section>
      ) : null}

      {isStandaloneKds ? (
        <section className="bg-gray-900 border border-gray-800 rounded-lg p-4 space-y-3">
          <div className="text-sm font-semibold">{tr('kds.posConnection')}</div>
          {posHost?.host ? (
            <div className="text-sm font-mono opacity-80">{posHost.host}</div>
          ) : (
            <div className="text-sm opacity-70">{tr('kds.notConnected')}</div>
          )}
          <button
            type="button"
            onClick={() => navigate('/kds-setup')}
            className="px-4 py-2 rounded-lg bg-accent-strong hover:bg-accent-strong/85 text-sm font-medium"
          >
            {tr('boot.scan')}
          </button>
        </section>
      ) : null}

      <section className="bg-gray-900 border border-gray-800 rounded-lg p-4 space-y-3">
        <div className="text-sm font-semibold">{tr('kds.timerColors')}</div>
        <div className="text-xs opacity-70 space-y-1">
          <div>
            <span className="text-success font-mono">
              {tr('kds.timerGreen')}
            </span>{' '}
            — {tr('kds.timerUnder', { min: ageTh.warningMinutes })}
          </div>
          <div>
            <span className="text-warning font-mono">
              {tr('kds.timerAmber')}
            </span>{' '}
            — {ageTh.warningMinutes}–{ageTh.lateMinutes - 1} min
          </div>
          <div>
            <span className="text-danger font-mono">{tr('kds.timerRed')}</span>{' '}
            — {tr('kds.timerOver', { min: ageTh.lateMinutes })}
          </div>
        </div>
      </section>
    </div>
  );
}
