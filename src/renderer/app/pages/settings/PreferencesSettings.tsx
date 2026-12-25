import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { idleLockMinutes } from '@shared/idleLock';
import {
  SettingsCard,
  SettingsHeader,
  SettingsStatus,
} from '../../components/SettingsChrome';
import { Input, Select } from '../../../components/ui/Field';
import { Segmented } from '../../../components/ui/Segmented';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';
import { applyPosUiTheme } from '../../../theme';
import { normalizePosUiTheme, type PosUiTheme } from '@shared/uiTheme';
import { useStatusToast } from './statusToast';
import { ServiceChargeCard } from './preferences/ServiceChargeCard';
import { AutoNoShowCard } from './preferences/AutoNoShowCard';
import { OverdueCard } from './preferences/OverdueCard';
import type { PrefDraft } from './preferences/prefDraft';
import { AutoCloseCard } from './preferences/AutoCloseCard';
import { ClockCaptureCard } from './preferences/ClockCaptureCard';
import { ApprovalsCard } from './preferences/ApprovalsCard';
import { errorMessage } from '../../../utils/errorMessage';

export function PreferencesSettings() {
  const [loading, setLoading] = useState(true);
  const hasReservations = useLicenseCapabilities((s) => s.hasReservations);
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [currency, setCurrency] = useState<string>('EUR');
  const [eurExchangeRate, setEurExchangeRate] = useState('');
  const [language, setLanguage] = useState<'en' | 'sq'>('en');
  const [theme, setTheme] = useState<PosUiTheme>('dark');
  const [enabled, setEnabled] = useState(false);
  const [mode, setMode] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [value, setValue] = useState<string>('10');
  const [requireMgrDiscount, setRequireMgrDiscount] = useState(true);
  const [requireMgrVoid, setRequireMgrVoid] = useState(true);
  const [idleLockMins, setIdleLockMins] = useState<0 | 2 | 5 | 10 | 15 | 30>(
    10,
  );
  const [requireMgrServiceRemoval, setRequireMgrServiceRemoval] =
    useState(true);
  const [autoCloseShiftEnabled, setAutoCloseShiftEnabled] = useState(false);
  const [autoCloseShiftHours, setAutoCloseShiftHours] = useState<12 | 24>(12);
  const [overdueTablesHours, setOverdueTablesHours] = useState<
    6 | 12 | 24 | 48
  >(12);
  const [overdueTablesAction, setOverdueTablesAction] = useState<
    'remind' | 'void'
  >('remind');
  const [captureClockInOut, setCaptureClockInOut] = useState(true);
  const [cashCountOut, setCashCountOut] = useState(false);
  const [blockShiftReopenEnabled, setBlockShiftReopenEnabled] = useState(false);
  const [blockShiftReopenHours, setBlockShiftReopenHours] = useState<
    2 | 4 | 8 | 12 | 24
  >(12);
  const [reservationNoShowEnabled, setReservationNoShowEnabled] =
    useState(false);
  const [reservationNoShowMinutes, setReservationNoShowMinutes] =
    useState<number>(20);
  const setStatus = useStatusToast();
  const { t } = useTranslation();

  const draftRef = useRef<PrefDraft>({
    currency: 'EUR',
    eurExchangeRate: '',
    language: 'en',
    theme: 'dark',
    enabled: false,
    mode: 'PERCENT',
    value: '10',
    requireMgrDiscount: true,
    requireMgrVoid: true,
    idleLockMins: 10,
    requireMgrServiceRemoval: true,
    captureClockInOut: true,
    cashCountOut: false,
    blockShiftReopenEnabled: false,
    blockShiftReopenHours: 12,
    autoCloseShiftEnabled: false,
    autoCloseShiftHours: 12,
    overdueTablesHours: 12,
    overdueTablesAction: 'remind',
    reservationNoShowEnabled: false,
    reservationNoShowMinutes: 20,
  });
  const lastSavedRef = useRef('');
  // Set once the stored settings are on screen. Until then every field
  // shows a default, and saving would write those defaults over the real
  // settings (a lek till switched to EUR after one failed read).
  const loadedRef = useRef(false);
  const debounceRef = useRef<number | null>(null);

  draftRef.current = {
    currency,
    eurExchangeRate,
    language,
    theme,
    enabled,
    mode,
    value,
    requireMgrDiscount,
    requireMgrVoid,
    idleLockMins,
    requireMgrServiceRemoval,
    captureClockInOut,
    cashCountOut,
    blockShiftReopenEnabled,
    blockShiftReopenHours,
    autoCloseShiftEnabled,
    autoCloseShiftHours,
    overdueTablesHours,
    overdueTablesAction,
    reservationNoShowEnabled,
    reservationNoShowMinutes,
  };

  const persistDraft = useCallback(
    async (next: PrefDraft) => {
      if (!loadedRef.current) {
        setStatus(t('preferences.loadFailed'), 'error');
        return;
      }
      const cur = String(next.currency || '')
        .trim()
        .toUpperCase();
      if (!/^[A-Z]{3}$/.test(cur)) {
        setStatus(t('preferences.currencyInvalid'), 'warn');
        return;
      }
      const eurRaw = String(next.eurExchangeRate || '').trim();
      let eurRate: number | null = null;
      if (eurRaw) {
        eurRate = Number(eurRaw.replace(',', '.'));
        if (!Number.isFinite(eurRate) || eurRate <= 0) {
          setStatus(t('preferences.eurExchangeRateInvalid'), 'warn');
          return;
        }
      }
      const n = Number(String(next.value).replace(',', '.'));
      if (!Number.isFinite(n) || n < 0) {
        setStatus(t('preferences.invalidAmount'), 'warn');
        return;
      }
      const noShowMins = Math.max(
        5,
        Math.min(240, Math.round(Number(next.reservationNoShowMinutes) || 0)),
      );
      if (
        next.reservationNoShowEnabled &&
        (!Number.isFinite(noShowMins) || noShowMins < 5)
      ) {
        setStatus(t('preferences.noShowGrace'), 'warn');
        return;
      }
      const payload = {
        currency: cur,
        // Still stored under fiscal so easyPos invoice exRate keeps working.
        fiscal: { eurExchangeRate: eurRate },
        security: {
          idleLockMinutes: next.idleLockMins,
          approvals: {
            requireManagerPinForDiscount: next.requireMgrDiscount,
            requireManagerPinForVoid: next.requireMgrVoid,
            requireManagerPinForServiceChargeRemoval:
              next.requireMgrServiceRemoval,
          },
        },
        preferences: {
          language: next.language,
          theme: next.theme,
          serviceCharge: { enabled: next.enabled, mode: next.mode, value: n },
          captureClockInOut: next.captureClockInOut,
          cashCountAtClockOut: next.captureClockInOut
            ? next.cashCountOut
            : false,
          blockShiftReopen: {
            enabled: next.captureClockInOut
              ? next.blockShiftReopenEnabled
              : false,
            hours: next.blockShiftReopenHours,
          },
          autoCloseShift: {
            enabled: next.autoCloseShiftEnabled,
            hours: next.autoCloseShiftHours,
          },
          overdueTables: {
            hours: next.overdueTablesHours,
            action: next.overdueTablesAction,
          },
          reservationAutoNoShow: {
            enabled: next.reservationNoShowEnabled,
            minutes: noShowMins,
          },
        },
      };
      const key = JSON.stringify(payload);
      if (key === lastSavedRef.current) return;
      lastSavedRef.current = key;
      try {
        await window.api.settings.update(payload as any);
        try {
          document.documentElement.lang = next.language === 'sq' ? 'sq' : 'en';
        } catch {
          // ignore
        }
        try {
          window.dispatchEvent(
            new CustomEvent('pos:localeChanged', {
              detail: { lng: next.language },
            }),
          );
          applyPosUiTheme(next.theme);
          window.dispatchEvent(
            new CustomEvent('pos:themeChanged', {
              detail: { theme: next.theme },
            }),
          );
          window.dispatchEvent(
            new CustomEvent('pos:settingsChanged', {
              detail: {
                theme: next.theme,
                captureClockInOut: next.captureClockInOut,
              },
            }),
          );
        } catch {
          // ignore non-browser
        }
      } catch (e: any) {
        lastSavedRef.current = '';
        setStatus(errorMessage(e, t('preferences.saveFailed')), 'error');
      }
    },
    [setStatus, t],
  );

  const persistImmediate = useCallback(
    (patch: Partial<PrefDraft> = {}) => {
      if (debounceRef.current != null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      const next = { ...draftRef.current, ...patch };
      draftRef.current = next;
      void persistDraft(next);
    },
    [persistDraft],
  );

  const persistDebounced = useCallback(
    (patch: Partial<PrefDraft> = {}) => {
      const next = { ...draftRef.current, ...patch };
      draftRef.current = next;
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
      debounceRef.current = window.setTimeout(() => {
        debounceRef.current = null;
        void persistDraft(draftRef.current);
      }, 400);
    },
    [persistDraft],
  );

  useEffect(() => {
    return () => {
      if (debounceRef.current != null) window.clearTimeout(debounceRef.current);
    };
  }, []);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const s: any = await window.api.settings.get().catch(() => null);
        if (!s) {
          setStatus(t('preferences.loadFailed'), 'error');
          return;
        }
        const cur =
          String((s as any)?.currency || 'EUR')
            .trim()
            .toUpperCase() || 'EUR';
        setCurrency(cur);
        const fiscal = (s as any)?.fiscal || {};
        setEurExchangeRate(
          fiscal.eurExchangeRate != null &&
            Number.isFinite(Number(fiscal.eurExchangeRate))
            ? String(fiscal.eurExchangeRate)
            : '',
        );
        const lang = String(
          (s as any)?.preferences?.language || 'en',
        ).toLowerCase();
        setLanguage(lang === 'sq' ? 'sq' : 'en');
        setTheme(normalizePosUiTheme((s as any)?.preferences?.theme));
        try {
          document.documentElement.lang = lang === 'sq' ? 'sq' : 'en';
        } catch {
          // ignore non-browser
        }
        const sc = (s as any)?.preferences?.serviceCharge || {};
        setEnabled(Boolean(sc.enabled));
        const m = String(sc.mode || 'PERCENT').toUpperCase();
        setMode(m === 'AMOUNT' ? 'AMOUNT' : 'PERCENT');
        setValue(sc.value != null ? String(sc.value) : '10');
        const approvals = (s as any)?.security?.approvals || {};
        setRequireMgrDiscount(approvals.requireManagerPinForDiscount !== false);
        setRequireMgrVoid(approvals.requireManagerPinForVoid !== false);
        setIdleLockMins(idleLockMinutes(s));
        setRequireMgrServiceRemoval(
          approvals.requireManagerPinForServiceChargeRemoval !== false,
        );
        const acs = (s as any)?.preferences?.autoCloseShift || {};
        setCaptureClockInOut(
          (s as any)?.preferences?.captureClockInOut !== false,
        );
        setCashCountOut((s as any)?.preferences?.cashCountAtClockOut === true);
        const bsr = (s as any)?.preferences?.blockShiftReopen || {};
        setBlockShiftReopenEnabled(Boolean(bsr.enabled));
        const bh = Number(bsr.hours);
        setBlockShiftReopenHours(
          bh === 2 || bh === 4 || bh === 8 || bh === 24 ? bh : 12,
        );
        setAutoCloseShiftEnabled(Boolean(acs.enabled));
        const h = Number(acs.hours);
        setAutoCloseShiftHours(h === 24 ? 24 : 12);
        const ot = (s as any)?.preferences?.overdueTables || {};
        const oh = Number(ot.hours);
        setOverdueTablesHours(oh === 6 || oh === 24 || oh === 48 ? oh : 12);
        setOverdueTablesAction(ot.action === 'void' ? 'void' : 'remind');
        const rns = (s as any)?.preferences?.reservationAutoNoShow || {};
        setReservationNoShowEnabled(Boolean(rns.enabled));
        const noShowMin = Number(rns.minutes);
        // Stored value is clamped to a safe range on save, but be defensive here.
        setReservationNoShowMinutes(
          Number.isFinite(noShowMin) && noShowMin >= 5 && noShowMin <= 240
            ? Math.round(noShowMin)
            : 20,
        );
        loadedRef.current = true;
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <div>
      <SettingsHeader title={t('preferences.title')} />
      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : (
        <div className="space-y-3">
          <SettingsCard
            title={t('preferences.currency')}
            description={t('preferences.currencyHelp')}
          >
            <Select
              className="max-w-[180px]"
              value={currency}
              onChange={(e) => {
                const next = String(e.target.value || '').toUpperCase();
                setCurrency(next);
                persistImmediate({ currency: next });
              }}
            >
              <option value="EUR">EUR</option>
              <option value="QAR">QAR</option>
              <option value="USD">USD</option>
              <option value="GBP">GBP</option>
              <option value="AED">AED</option>
              <option value="ALL">ALL</option>
            </Select>
          </SettingsCard>

          <SettingsCard
            title={t('preferences.eurExchangeRate')}
            description={t('preferences.eurExchangeRateHelp')}
          >
            <Input
              className="max-w-[180px]"
              value={eurExchangeRate}
              onChange={(e) => {
                const next = e.target.value;
                setEurExchangeRate(next);
                persistDebounced({ eurExchangeRate: next });
              }}
              placeholder="100.5"
              inputMode="decimal"
            />
          </SettingsCard>

          <SettingsCard
            title={t('preferences.languages')}
            description={t(
              hasTables
                ? 'preferences.languagesHelp'
                : 'preferences.languagesHelpStore',
            )}
          >
            <Select
              className="max-w-xs"
              value={language}
              onChange={(e) => {
                const next = e.target.value === 'sq' ? 'sq' : 'en';
                setLanguage(next);
                persistImmediate({ language: next });
              }}
              aria-label={t('preferences.languages')}
            >
              <option value="en">{t('preferences.langEnglish')}</option>
              <option value="sq">{t('preferences.langAlbanian')}</option>
            </Select>
          </SettingsCard>

          <SettingsCard
            title={t('preferences.appearance')}
            description={t(
              hasTables
                ? 'preferences.appearanceHelp'
                : 'preferences.appearanceHelpStore',
            )}
          >
            <Segmented
              ariaLabel={t('preferences.appearance')}
              value={theme}
              onChange={(next) => {
                setTheme(next);
                applyPosUiTheme(next);
                persistImmediate({ theme: next });
              }}
              options={[
                { value: 'dark', label: t('preferences.themeDark') },
                { value: 'light', label: t('preferences.themeLight') },
              ]}
            />
          </SettingsCard>

          <SettingsCard
            title={t('preferences.idleLockTitle')}
            description={t('preferences.idleLockHelp')}
          >
            <Segmented
              block
              value={idleLockMins}
              onChange={(next) => {
                setIdleLockMins(next);
                persistImmediate({ idleLockMins: next });
              }}
              ariaLabel={t('preferences.idleLockTitle')}
              options={[
                { value: 0, label: t('preferences.idleLockOff') },
                { value: 2, label: t('preferences.minutesN', { n: 2 }) },
                { value: 5, label: t('preferences.minutesN', { n: 5 }) },
                { value: 10, label: t('preferences.minutesN', { n: 10 }) },
                { value: 15, label: t('preferences.minutesN', { n: 15 }) },
                { value: 30, label: t('preferences.minutesN', { n: 30 }) },
              ]}
            />
          </SettingsCard>

          <ApprovalsCard
            t={t}
            hasTables={hasTables}
            requireMgrDiscount={requireMgrDiscount}
            setRequireMgrDiscount={setRequireMgrDiscount}
            persistImmediate={persistImmediate}
            requireMgrVoid={requireMgrVoid}
            setRequireMgrVoid={setRequireMgrVoid}
            requireMgrServiceRemoval={requireMgrServiceRemoval}
            setRequireMgrServiceRemoval={setRequireMgrServiceRemoval}
          />

          <ClockCaptureCard
            t={t}
            hasTables={hasTables}
            captureClockInOut={captureClockInOut}
            setCaptureClockInOut={setCaptureClockInOut}
            setBlockShiftReopenEnabled={setBlockShiftReopenEnabled}
            persistImmediate={persistImmediate}
            cashCountOut={cashCountOut}
            setCashCountOut={setCashCountOut}
            blockShiftReopenEnabled={blockShiftReopenEnabled}
            blockShiftReopenHours={blockShiftReopenHours}
            setBlockShiftReopenHours={setBlockShiftReopenHours}
          />

          <AutoCloseCard
            t={t}
            hasTables={hasTables}
            autoCloseShiftEnabled={autoCloseShiftEnabled}
            setAutoCloseShiftEnabled={setAutoCloseShiftEnabled}
            persistImmediate={persistImmediate}
            autoCloseShiftHours={autoCloseShiftHours}
            setAutoCloseShiftHours={setAutoCloseShiftHours}
          />

          {hasTables ? (
            <SettingsCard
              title={t('preferences.overdueTitle')}
              description={t('preferences.overdueHelp')}
            >
              <OverdueCard
                overdueTablesHours={overdueTablesHours}
                setOverdueTablesHours={setOverdueTablesHours}
                persistImmediate={persistImmediate}
                t={t}
                overdueTablesAction={overdueTablesAction}
                setOverdueTablesAction={setOverdueTablesAction}
              />
            </SettingsCard>
          ) : null}

          {hasReservations ? (
            <SettingsCard
              title={t('preferences.autoNoShowTitle')}
              description={t('preferences.autoNoShowHelp')}
            >
              <AutoNoShowCard
                t={t}
                reservationNoShowEnabled={reservationNoShowEnabled}
                setReservationNoShowEnabled={setReservationNoShowEnabled}
                persistImmediate={persistImmediate}
                reservationNoShowMinutes={reservationNoShowMinutes}
                setReservationNoShowMinutes={setReservationNoShowMinutes}
                persistDebounced={persistDebounced}
              />
            </SettingsCard>
          ) : null}

          <ServiceChargeCard
            hasTables={hasTables}
            t={t}
            enabled={enabled}
            setEnabled={setEnabled}
            persistImmediate={persistImmediate}
            mode={mode}
            setMode={setMode}
            value={value}
            setValue={setValue}
            persistDebounced={persistDebounced}
          />
        </div>
      )}
    </div>
  );
}
