import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KebabMenu,
  SettingsCard,
  SettingsHeader,
  SettingsStatus,
} from '../../components/SettingsChrome';
import { Badge } from '../../../components/ui/Badge';
import { useStatusToast } from './statusToast';
import { errorMessage } from '../../../utils/errorMessage';
import { formatDateTimeShort } from '@shared/dateText';

export function BillingSettings() {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<any>(null);
  const setErr = useStatusToast('error');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setErr(null);
    setLoading(true);
    try {
      const s = await (window.api.license?.getStatus?.() ??
        window.api.billing.getStatus());
      setStatus(s);
    } catch (e: any) {
      setErr(errorMessage(e, t('settingsBilling.loadFailed')));
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  const licensed = Boolean(status?.licensed) || status?.required === false;
  const st = String(
    status?.status || (licensed ? 'ACTIVE' : 'PAUSED'),
  ).toUpperCase();
  const periodEnd = formatDateTimeShort(status?.currentPeriodEnd) || null;
  const email = String(status?.email || '');
  const key = String(status?.key || '');

  async function openUrl(url?: string | null) {
    const u = String(url || '').trim();
    if (!u) return;
    await window.api.system
      ?.openExternal?.(u)
      .catch(() => window.open(u, '_blank', 'noopener,noreferrer'));
  }

  async function manageBilling() {
    setBusy(true);
    setErr(null);
    try {
      const r = await (window.api.license?.createPortalSession?.() ??
        window.api.billing.createPortalSession?.());
      if (r?.error) {
        setErr(String(r.error));
        return;
      }
      await openUrl(r?.url);
    } catch (e: any) {
      setErr(errorMessage(e, t('settingsBilling.portalFailed')));
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    if (!key) return;
    try {
      await navigator.clipboard.writeText(key);
    } catch {
      // ignore
    }
  }

  return (
    <div>
      <SettingsHeader
        title={t('settingsBilling.title')}
        description={t('settingsBilling.help')}
        actions={
          <KebabMenu
            label={t('common.moreActions')}
            items={[
              {
                label: t('settingsBilling.manage'),
                onSelect: () => void manageBilling(),
                disabled: busy || !key,
              },
              {
                label: t('settingsBilling.refresh'),
                onSelect: () => void refresh(),
              },
              {
                label: t('settingsBilling.copy'),
                onSelect: () => void copyKey(),
                hidden: !key,
              },
            ]}
          />
        }
      />

      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : (
        <SettingsCard>
          {!status?.required && !status?.billingConfigured ? (
            <div className="text-ui text-gray-400">
              {t('settingsBilling.notRequired')}
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    st === 'ACTIVE'
                      ? 'accent'
                      : st === 'PAST_DUE'
                        ? 'warn'
                        : 'danger'
                  }
                  dot
                >
                  {st === 'ACTIVE'
                    ? t('settingsBilling.active')
                    : st === 'PAST_DUE'
                      ? t('settingsBilling.paymentRequired')
                      : t('settingsBilling.paused')}
                </Badge>
                {periodEnd && (
                  <span className="text-xs text-gray-500">
                    {t('settingsBilling.periodEnds', { when: periodEnd })}
                  </span>
                )}
              </div>
              {email && (
                <div className="text-ui">
                  <span className="text-gray-500">
                    {t('settingsBilling.email')}
                  </span>
                  {email}
                </div>
              )}
              {key && (
                <div>
                  <div className="mb-1 text-xs text-gray-500">
                    {t('settingsBilling.licenseKey')}
                  </div>
                  <code className="block break-all rounded-md bg-black/30 px-2.5 py-2 text-xs">
                    {key}
                  </code>
                </div>
              )}
            </div>
          )}
        </SettingsCard>
      )}

      {status?.message ? (
        <div className="mt-2">
          <SettingsStatus>{String(status.message)}</SettingsStatus>
        </div>
      ) : null}
    </div>
  );
}
