import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  KebabMenu,
  SettingsCard,
  SettingsHeader,
  SettingsToggleRow,
} from '../../components/SettingsChrome';
import { Button } from '../../../components/ui/Button';
import { useStatusToast } from './statusToast';
import { ZReports } from './ZReports';
import { CashDeclarations } from './CashDeclarations';
import { FiscalReviewPanel } from './FiscalReviewPanel';
import { errorMessage } from '../../../utils/errorMessage';

/** The easyPos test service, by exact host (not a substring of the URL). */
export function isEasyPosDevUrl(raw: string): boolean {
  try {
    const url = new URL(String(raw || '').trim());
    return (
      url.protocol === 'https:' &&
      url.hostname.toLowerCase() === 'api.dev.easypos.al'
    );
  } catch {
    return false;
  }
}

export function FiscalSettings() {
  const [loading, setLoading] = useState(true);
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<'easypos'>('easypos');
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:8080');
  const [authToken, setAuthToken] = useState('');
  // Which easyPos service a newly entered token is for (QA v0.2.103, #8).
  const [tokenEnvironment, setTokenEnvironment] = useState<'' | 'dev' | 'prod'>(
    '',
  );
  const [authTokenConfigured, setAuthTokenConfigured] = useState(false);
  const [integrationApp, setIntegrationApp] = useState('');
  const [defaultOperatorId, setDefaultOperatorId] = useState('');
  // Each staff member's own operator code (QA round 6); blank = default.
  const [operatorCodes, setOperatorCodes] = useState<Record<string, string>>(
    {},
  );
  const [operatorStaff, setOperatorStaff] = useState<
    Array<{ id: number; displayName: string }>
  >([]);
  const [nipt, setNipt] = useState('');
  const [defaultSoldIn, setDefaultSoldIn] = useState('XPP');
  const [cloudFallbackArticleId, setCloudFallbackArticleId] = useState('');
  const [openingFloat, setOpeningFloat] = useState('');
  const [nonVatBusiness, setNonVatBusiness] = useState(false);
  const [storedVat, setStoredVat] = useState<Record<string, unknown>>({});
  const [posCurrency, setPosCurrency] = useState('');
  // Save and both tests write the whole fiscal block. Before the stored one
  // is loaded that block is defaults: fiscalization off, NIPT blank, the
  // VAT band setup gone.
  const fiscalLoadedRef = useRef(false);
  const setStatus = useStatusToast();
  const [testing, setTesting] = useState(false);
  const [testingMinimal, setTestingMinimal] = useState(false);
  const [tokenHint, setTokenHint] = useState<{
    configured: boolean;
    suffix?: string;
    tokenId?: string;
    deviceTail?: string;
  } | null>(null);
  const { t } = useTranslation();

  async function refreshTokenHint() {
    const hint = await window.api.settings
      .getFiscalTokenHint?.()
      .catch(() => null);
    if (hint) setTokenHint(hint);
  }

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const s: any = await window.api.settings.get().catch(() => null);
        if (!s) {
          setStatus(t('fiscal.loadFailed'), 'error');
          return;
        }
        const fiscal = (s as any)?.fiscal || {};
        setEnabled(Boolean(fiscal.enabled));
        setProvider(fiscal.provider === 'easypos' ? 'easypos' : 'easypos');
        setBaseUrl(String(fiscal.baseUrl || 'http://127.0.0.1:8080').trim());
        setAuthTokenConfigured(Boolean(fiscal.authTokenConfigured));
        setAuthToken('');
        setDefaultOperatorId(String(fiscal.defaultOperatorId || '').trim());
        setOperatorCodes(
          fiscal.operatorCodes && typeof fiscal.operatorCodes === 'object'
            ? (fiscal.operatorCodes as Record<string, string>)
            : {},
        );
        void window.api.auth
          .listUsers()
          .then((users: any[]) =>
            setOperatorStaff(
              (Array.isArray(users) ? users : [])
                .filter((u) => u?.active !== false)
                .map((u) => ({
                  id: Number(u.id),
                  displayName: String(u.displayName || ''),
                })),
            ),
          )
          .catch(() => undefined);
        setNipt(String(fiscal.nipt || '').trim());
        setIntegrationApp(String(fiscal.integrationApp || '').trim());
        setDefaultSoldIn(String(fiscal.defaultSoldIn || 'XPP').trim() || 'XPP');
        setCloudFallbackArticleId(
          String(fiscal.cloudFallbackArticleId || '').trim(),
        );
        setOpeningFloat(
          fiscal.openingFloat != null &&
            Number.isFinite(Number(fiscal.openingFloat))
            ? String(fiscal.openingFloat)
            : '',
        );
        const vat =
          fiscal.vat && typeof fiscal.vat === 'object' ? fiscal.vat : {};
        setStoredVat(vat);
        setNonVatBusiness(vat.nonVatBusiness === true);
        setPosCurrency(String((s as any)?.currency || '').toUpperCase());
        fiscalLoadedRef.current = true;
      } finally {
        setLoading(false);
      }
      await refreshTokenHint();
    })();
  }, []);

  /**
   * The fiscal settings block, assembled in one place.
   *
   * Saving, the connection test and the minimal-invoice test each write the
   * whole block, and they had four separate copies of it. A field added to
   * some but not all of them is silently dropped the next time one of the
   * others runs, which is a setting that un-sets itself when someone
   * presses Test.
   */
  function fiscalPayload(options: { enabled: boolean; withToken?: boolean }) {
    const url = String(baseUrl || '')
      .trim()
      .replace(/\/+$/g, '');
    const float = String(openingFloat || '').trim();
    return {
      enabled: options.enabled,
      provider,
      baseUrl: url || 'http://127.0.0.1:8080',
      ...(options.withToken !== false && authToken.trim()
        ? {
            authToken: authToken.trim(),
            ...(tokenEnvironment ? { tokenEnvironment } : {}),
          }
        : {}),
      integrationApp: String(integrationApp || '').trim() || undefined,
      defaultOperatorId: String(defaultOperatorId || '').trim() || undefined,
      operatorCodes: Object.fromEntries(
        Object.entries(operatorCodes)
          .map(([id, code]) => [id, String(code || '').trim()])
          .filter(([, code]) => code),
      ),
      nipt: String(nipt || '').trim() || undefined,
      defaultSoldIn: String(defaultSoldIn || '').trim() || 'XPP',
      cloudFallbackArticleId:
        String(cloudFallbackArticleId || '').trim() || undefined,
      // Blank means no float, not "leave whatever was there" — an empty box
      // has to be able to set the drawer back to zero.
      openingFloat: float ? Number(float.replace(',', '.')) : 0,
      // A seller outside the VAT scheme files every line at band A, and a
      // 0% line means A for them rather than C (exempt supply).
      vat: {
        ...storedVat,
        nonVatBusiness,
        zeroRateCode: nonVatBusiness
          ? 'A'
          : storedVat.zeroRateCode === 'A'
            ? 'A'
            : 'C',
      },
    };
  }

  /** False (and says so) while the stored fiscal block is not on screen. */
  function fiscalReady(): boolean {
    if (fiscalLoadedRef.current) return true;
    setStatus(t('fiscal.loadFailed'), 'error');
    return false;
  }

  async function save() {
    if (!fiscalReady()) return;
    const url = String(baseUrl || '')
      .trim()
      .replace(/\/+$/g, '');
    const cloud = /api\.(dev\.)?easypos\.al/i.test(url);
    if (enabled && !url) {
      setStatus(t('fiscal.baseUrlRequired'), 'warn');
      return;
    }
    if (enabled && !authToken && !authTokenConfigured) {
      setStatus(t('fiscal.authTokenRequired'), 'warn');
      return;
    }
    if (enabled && cloud && !String(integrationApp || '').trim()) {
      setStatus(t('fiscal.integrationAppRequired'), 'warn');
      return;
    }
    if (enabled && cloud && !String(defaultOperatorId || '').trim()) {
      setStatus(t('fiscal.operatorIdRequired'), 'warn');
      return;
    }
    const op = String(defaultOperatorId || '').trim();
    if (enabled && cloud && op === 'gh537ez200') {
      setStatus(t('fiscal.operatorIdTypo'), 'warn');
      return;
    }
    await window.api.settings.update({
      fiscal: fiscalPayload({ enabled }),
    } as any);
    const latest: any = await window.api.settings.get().catch(() => null);
    setAuthTokenConfigured(Boolean(latest?.fiscal?.authTokenConfigured));
    setAuthToken('');
    setStatus(t('fiscal.saved'));
    try {
      window.dispatchEvent(new CustomEvent('pos:settingsChanged'));
    } catch {
      // ignore
    }
    await refreshTokenHint();
  }

  async function testMinimalInvoice() {
    if (!fiscalReady()) return;
    setTestingMinimal(true);
    try {
      if (!window.api.settings.testFiscalMinimalInvoice) {
        setStatus(t('fiscal.testMinimalUnavailable'), 'warn');
        return;
      }
      if (authToken.trim()) {
        await window.api.settings.update({
          fiscal: fiscalPayload({ enabled: true }),
        } as any);
        setAuthTokenConfigured(true);
        setAuthToken('');
        setEnabled(true);
        await refreshTokenHint();
      }
      const r = await window.api.settings.testFiscalMinimalInvoice?.();
      if (r?.ok) {
        setStatus(r.message || t('fiscal.testMinimalOk'));
      } else {
        setStatus(r?.message || t('fiscal.testMinimalFailed'), 'error');
      }
    } catch (e: any) {
      setStatus(errorMessage(e, t('fiscal.testMinimalFailed')), 'error');
    } finally {
      setTestingMinimal(false);
    }
  }

  async function testConnection() {
    if (!fiscalReady()) return;
    setTesting(true);
    try {
      if (authToken.trim()) {
        await window.api.settings.update({
          fiscal: fiscalPayload({ enabled: true }),
        } as any);
        setAuthTokenConfigured(true);
        setAuthToken('');
        setEnabled(true);
      } else if (!enabled) {
        await window.api.settings.update({
          fiscal: fiscalPayload({ enabled: true, withToken: false }),
        } as any);
        setEnabled(true);
      }
      const r = await window.api.settings.testFiscalConnection?.();
      if (r?.ok) {
        const key = r.messageKey ? `fiscal.${r.messageKey}` : null;
        setStatus(
          key && key.startsWith('fiscal.')
            ? t(key as any)
            : r.message || t('fiscal.testOk'),
        );
      } else {
        setStatus(r?.message || t('fiscal.testFailed'), 'error');
      }
    } catch (e: any) {
      setStatus(errorMessage(e, t('fiscal.testFailed')), 'error');
    } finally {
      setTesting(false);
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('fiscal.title')}
        actions={
          <>
            <Button variant="primary" onClick={() => void save()}>
              {t('fiscal.save')}
            </Button>
            <KebabMenu
              label={t('common.moreActions')}
              items={[
                {
                  label: testing
                    ? t('fiscal.testing')
                    : t('fiscal.testConnection'),
                  onSelect: () => void testConnection(),
                  disabled: !enabled || testing || testingMinimal,
                },
                {
                  label: testingMinimal
                    ? t('fiscal.testingMinimal')
                    : t('fiscal.testMinimalInvoice'),
                  onSelect: () => void testMinimalInvoice(),
                  // It files a real sale; only the test service may get one.
                  disabled:
                    !enabled ||
                    testing ||
                    testingMinimal ||
                    !isEasyPosDevUrl(baseUrl),
                },
              ]}
            />
          </>
        }
      />
      {/* Unresolved sales come first — they are money waiting on a decision. */}
      <div id="fiscal-review">
        <FiscalReviewPanel />
      </div>
      <SettingsCard
        title={t('fiscal.salesTitle')}
        description={t('fiscal.salesMovedToTickets')}
        actions={
          <Link to="/admin/tickets" className="pos-btn px-2.5 text-xs">
            {t('adminLayout.tickets')}
          </Link>
        }
      />
      {loading ? (
        <div className="opacity-70">{t('common.loading')}</div>
      ) : (
        <div className="space-y-4">
          <SettingsCard
            title={t('fiscal.enableTitle')}
            description={t('fiscal.enableHelp')}
          >
            <SettingsToggleRow
              title={t('fiscal.enableLabel')}
              checked={enabled}
              onChange={setEnabled}
              label={t('fiscal.enableLabel')}
            />
          </SettingsCard>

          {enabled && posCurrency && posCurrency !== 'ALL' ? (
            <div className="rounded-lg border border-warning-line bg-warning-soft p-3 text-sm">
              {t('fiscal.currencyWarning', { currency: posCurrency })}
            </div>
          ) : null}

          <SettingsCard
            title={t('fiscal.nonVatTitle')}
            description={t('fiscal.nonVatHelp')}
          >
            <SettingsToggleRow
              title={t('fiscal.nonVatLabel')}
              checked={nonVatBusiness}
              onChange={setNonVatBusiness}
              label={t('fiscal.nonVatLabel')}
            />
          </SettingsCard>

          <SettingsCard
            title={t('fiscal.middlewareTitle')}
            description={t('fiscal.middlewareHelp')}
          >
            <div className="space-y-3">
              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.provider')}</div>
                <select
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={provider}
                  onChange={(e) =>
                    setProvider(
                      e.target.value === 'easypos' ? 'easypos' : 'easypos',
                    )
                  }
                  disabled={!enabled}
                >
                  <option value="easypos">easyPos</option>
                </select>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.baseUrl')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://api.dev.easypos.al/fiscalisation-service/v1"
                  disabled={!enabled}
                />
                <div className="text-2xs opacity-60 mt-1">
                  {t('fiscal.baseUrlHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.authToken')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full"
                  type="password"
                  value={authToken}
                  onChange={(e) => setAuthToken(e.target.value)}
                  placeholder={
                    authTokenConfigured
                      ? t('fiscal.authTokenConfigured')
                      : t('fiscal.authTokenPlaceholder')
                  }
                  disabled={!enabled}
                />
                {authTokenConfigured && !authToken.trim() ? (
                  <div className="text-xs text-success mt-1">
                    {t('fiscal.authTokenStored')}
                  </div>
                ) : null}
                {authToken.trim() && /easypos\.al/i.test(baseUrl) ? (
                  <div className="mt-2">
                    <div className="text-xs mb-1">
                      {t('fiscal.tokenEnvironment')}
                    </div>
                    <select
                      className="bg-gray-700 rounded px-3 py-2 w-full"
                      value={tokenEnvironment}
                      onChange={(e) =>
                        setTokenEnvironment(e.target.value as 'dev' | 'prod')
                      }
                      disabled={!enabled}
                    >
                      <option value="" disabled>
                        {t('fiscal.tokenEnvironmentChoose')}
                      </option>
                      <option value="dev">
                        {t('fiscal.tokenEnvironmentDemo')}
                      </option>
                      <option value="prod">
                        {t('fiscal.tokenEnvironmentProd')}
                      </option>
                    </select>
                    <div className="text-2xs opacity-60 mt-1">
                      {t('fiscal.tokenEnvironmentHelp')}
                    </div>
                  </div>
                ) : null}
                {tokenHint?.configured ? (
                  <div className="text-xs opacity-70 mt-1">
                    {t('fiscal.tokenHint', {
                      suffix: tokenHint.suffix || '—',
                      tokenId: tokenHint.tokenId || '—',
                      deviceTail: tokenHint.deviceTail || '—',
                    })}
                  </div>
                ) : null}
                <div className="text-2xs opacity-60 mt-1">
                  {t('fiscal.tokenResyncHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.integrationApp')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full"
                  value={integrationApp}
                  onChange={(e) => setIntegrationApp(e.target.value)}
                  placeholder={t('fiscal.integrationAppPlaceholder')}
                  disabled={!enabled}
                />
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.operatorId')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={defaultOperatorId}
                  onChange={(e) => setDefaultOperatorId(e.target.value)}
                  placeholder={t('fiscal.operatorIdPlaceholder')}
                  disabled={!enabled}
                />
                <div className="text-2xs opacity-60 mt-1">
                  {t('fiscal.operatorIdHelp')}
                </div>
              </label>

              {operatorStaff.length > 0 ? (
                <div className="block">
                  <div className="text-sm mb-1">
                    {t('fiscal.staffOperatorCodes')}
                  </div>
                  <div className="text-2xs opacity-60 mb-2">
                    {t('fiscal.staffOperatorCodesHelp')}
                  </div>
                  <div className="space-y-1.5">
                    {operatorStaff.map((u) => (
                      <label
                        key={u.id}
                        className="flex items-center gap-3 text-sm"
                      >
                        <span className="w-40 truncate">{u.displayName}</span>
                        <input
                          className="bg-gray-700 rounded px-3 py-1.5 w-full max-w-[12rem]"
                          value={operatorCodes[String(u.id)] || ''}
                          onChange={(e) =>
                            setOperatorCodes((prev) => ({
                              ...prev,
                              [String(u.id)]: e.target.value.trim(),
                            }))
                          }
                          placeholder={defaultOperatorId || 'ab123cd456'}
                          disabled={!enabled}
                          aria-label={`${t('fiscal.staffOperatorCodes')}: ${u.displayName}`}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ) : null}

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.nipt')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={nipt}
                  onChange={(e) => setNipt(e.target.value)}
                  placeholder={t('fiscal.niptPlaceholder')}
                  disabled={!enabled}
                />
                <div className="text-2xs opacity-60 mt-1">
                  {t('fiscal.niptHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.defaultSoldIn')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={defaultSoldIn}
                  onChange={(e) => setDefaultSoldIn(e.target.value)}
                  placeholder="XPP"
                  disabled={!enabled}
                />
                <div className="text-2xs opacity-60 mt-1">
                  {t('fiscal.defaultSoldInHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">
                  {t('fiscal.cloudFallbackArticleId')}
                </div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={cloudFallbackArticleId}
                  onChange={(e) => setCloudFallbackArticleId(e.target.value)}
                  placeholder="PROD001"
                  disabled={!enabled}
                />
                <div className="text-2xs opacity-60 mt-1">
                  {t('fiscal.cloudFallbackArticleIdHelp')}
                </div>
              </label>

              <label className="block">
                <div className="text-sm mb-1">{t('fiscal.openingFloat')}</div>
                <input
                  className="bg-gray-700 rounded px-3 py-2 w-full max-w-xs"
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  placeholder="0"
                  disabled={!enabled}
                />
                <div className="text-2xs opacity-60 mt-1">
                  {t('fiscal.openingFloatHelp')}
                </div>
              </label>

              {enabled ? <CashDeclarations /> : null}
              <ZReports />
            </div>
          </SettingsCard>
        </div>
      )}
    </div>
  );
}
