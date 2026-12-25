import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ALL_KDS_STATIONS, type KdsStation } from '@shared/kdsStations';
import {
  SettingsCard,
  SettingsHeader,
  SettingsStatus,
  SettingsToggleRow,
} from '../../components/SettingsChrome';
import { Button } from '../../../components/ui/Button';
import { Field, Input } from '../../../components/ui/Field';
import { useStatusToast } from './statusToast';
import { errorMessage } from '../../../utils/errorMessage';

/**
 * Timing and colours for service: when a table is flagged as waiting too
 * long and how long a paid table shows "to clear" (`@shared/tableState`),
 * when kitchen tickets turn amber and red, and kitchen sounds. Saved for
 * the venue; open screens pick it up without a restart.
 */
export function ServiceTimingCard() {
  const { t } = useTranslation();
  const setStatus = useStatusToast();
  const [idle, setIdle] = useState(30);
  const [clear, setClear] = useState(10);
  const [amber, setAmber] = useState(8);
  const [red, setRed] = useState(15);
  const [soundNew, setSoundNew] = useState(false);
  const [soundRush, setSoundRush] = useState(false);
  useEffect(() => {
    void window.api.settings
      .get()
      .then((s: any) => {
        const f = s?.preferences?.floor || {};
        setIdle(Number(f.idleMinutes) || 30);
        setClear(Number(f.clearMinutes) || 10);
        setAmber(Number(s?.kds?.ticketAmberMinutes) || 8);
        setRed(Number(s?.kds?.ticketRedMinutes) || 15);
        setSoundNew(s?.kds?.soundNewTicket === true);
        setSoundRush(s?.kds?.soundRush === true);
      })
      .catch(() => undefined);
  }, []);
  const save = async (patch: Record<string, unknown>) => {
    try {
      await window.api.settings.update(patch as any);
      setStatus(t('serviceTiming.saved'));
    } catch (e: any) {
      setStatus(errorMessage(e, t('serviceTiming.failed')), 'error');
    }
  };
  const num = (v: string) => Math.round(Number(v));
  return (
    <SettingsCard>
      <div className="space-y-3" data-testid="service-timing">
        <div className="text-ui font-semibold">{t('serviceTiming.title')}</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label={t('serviceTiming.idle')}
            hint={t('serviceTiming.idleHelp')}
          >
            <Input
              inputMode="numeric"
              value={String(idle)}
              onChange={(e) => setIdle(num(e.target.value) || 0)}
              onBlur={() =>
                void save({
                  preferences: {
                    floor: { idleMinutes: idle, clearMinutes: clear },
                  },
                })
              }
            />
          </Field>
          <Field label={t('serviceTiming.clear')}>
            <Input
              inputMode="numeric"
              value={String(clear)}
              onChange={(e) => setClear(num(e.target.value) || 0)}
              onBlur={() =>
                void save({
                  preferences: {
                    floor: { idleMinutes: idle, clearMinutes: clear },
                  },
                })
              }
            />
          </Field>
          <Field label={t('serviceTiming.amber')}>
            <Input
              inputMode="numeric"
              value={String(amber)}
              onChange={(e) => setAmber(num(e.target.value) || 0)}
              onBlur={() =>
                void save({
                  kds: { ticketAmberMinutes: amber, ticketRedMinutes: red },
                })
              }
            />
          </Field>
          <Field label={t('serviceTiming.red')}>
            <Input
              inputMode="numeric"
              value={String(red)}
              onChange={(e) => setRed(num(e.target.value) || 0)}
              onBlur={() =>
                void save({
                  kds: { ticketAmberMinutes: amber, ticketRedMinutes: red },
                })
              }
            />
          </Field>
        </div>
        <SettingsToggleRow
          title={t('serviceTiming.soundNew')}
          checked={soundNew}
          onChange={(next) => {
            setSoundNew(next);
            void save({ kds: { soundNewTicket: next } });
          }}
          label={t('serviceTiming.soundNew')}
        />
        <SettingsToggleRow
          title={t('serviceTiming.soundRush')}
          checked={soundRush}
          onChange={(next) => {
            setSoundRush(next);
            void save({ kds: { soundRush: next } });
          }}
          label={t('serviceTiming.soundRush')}
        />
      </div>
    </SettingsCard>
  );
}

export function KdsSettings() {
  const { t } = useTranslation();
  const setStatus = useStatusToast();
  const [kdsOn, setKdsOn] = useState(true);
  const [savingMaster, setSavingMaster] = useState(false);
  const [stations, setStations] = useState<Record<KdsStation, boolean>>(() => {
    const init = {} as Record<KdsStation, boolean>;
    for (const st of ALL_KDS_STATIONS) init[st] = true;
    return init;
  });
  const [loadingStations, setLoadingStations] = useState(true);
  const [savingStation, setSavingStation] = useState<KdsStation | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s: any = await window.api.settings.get();
        const map = s?.kds?.stations;
        if (!alive) return;
        setKdsOn(s?.kds?.enabled !== false);
        setStations((prev) => {
          const next = { ...prev };
          for (const st of ALL_KDS_STATIONS) {
            next[st] = !map || map[st] !== false;
          }
          return next;
        });
      } catch {
        /* keep defaults (all enabled) */
      } finally {
        if (alive) setLoadingStations(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const toggleMaster = async () => {
    const next = !kdsOn;
    setKdsOn(next);
    setSavingMaster(true);
    try {
      await window.api.settings.update({ kds: { enabled: next } } as any);
      setStatus(next ? t('kdsSettings.masterOn') : t('kdsSettings.masterOff'));
    } catch {
      setKdsOn(!next);
      setStatus(t('kdsSettings.masterSaveFailed'), 'error');
    } finally {
      setSavingMaster(false);
    }
  };

  const toggleStation = async (station: KdsStation) => {
    const next = { ...stations, [station]: !stations[station] };
    setStations(next);
    setSavingStation(station);
    try {
      await window.api.settings.update({ kds: { stations: next } });
      setStatus(
        next[station]
          ? t('kdsSettings.stationEnabled', {
              station: t(`kdsSettings.station${station}`),
            })
          : t('kdsSettings.stationDisabled', {
              station: t(`kdsSettings.station${station}`),
            }),
      );
    } catch {
      // Roll back on failure.
      setStations((prev) => ({ ...prev, [station]: !next[station] }));
      setStatus(
        t('kdsSettings.stationSaveFailed', {
          station: t(`kdsSettings.station${station}`),
        }),
        'error',
      );
    } finally {
      setSavingStation(null);
    }
  };

  return (
    <div>
      <SettingsHeader
        title={t('kdsSettings.title')}
        description={t('kdsSettings.updatesHelp')}
        actions={
          <Button
            variant="primary"
            disabled={!kdsOn}
            onClick={async () => {
              await window.api.kds.openWindow();
            }}
          >
            {t('kdsSettings.openWindow')}
          </Button>
        }
      />
      <ServiceTimingCard />
      <div className="space-y-3">
        <SettingsCard>
          <SettingsToggleRow
            title={t('kdsSettings.masterLabel')}
            description={t('kdsSettings.masterHelp')}
            checked={kdsOn}
            onChange={() => void toggleMaster()}
            disabled={loadingStations || savingMaster}
            label={t('kdsSettings.masterLabel')}
          />
        </SettingsCard>

        <SettingsCard
          title={t('kdsSettings.stationsTitle')}
          description={t('kdsSettings.stationsHelp')}
        >
          <div className={`space-y-4 ${kdsOn ? '' : 'opacity-50'}`}>
            {ALL_KDS_STATIONS.map((st) => (
              <SettingsToggleRow
                key={st}
                title={t(`kdsSettings.station${st}`)}
                checked={stations[st]}
                onChange={() => void toggleStation(st)}
                disabled={!kdsOn || loadingStations || savingStation === st}
                label={t(`kdsSettings.station${st}`)}
              />
            ))}
          </div>
        </SettingsCard>

        {!kdsOn ? (
          <SettingsStatus>{t('kdsSettings.openWindowDisabled')}</SettingsStatus>
        ) : null}
      </div>
    </div>
  );
}
