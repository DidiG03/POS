import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '../../../stores/toasts';
import {
  KebabMenu,
  SettingsCard,
  SettingsHeader,
  SettingsStatus,
  SettingsToggleRow,
} from '../../components/SettingsChrome';
import { IconButton } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Field';
import { IconCopy } from '../../../components/icons';
import { useLicenseCapabilities } from '../../../stores/licenseCapabilities';
import { errorMessage } from '../../../utils/errorMessage';

export function LanSettings() {
  const { t } = useTranslation();
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const lan = (key: string) =>
    t(hasTables ? `adminLan.${key}` : `adminLan.${key}Store`);
  const [loading, setLoading] = useState(true);
  const [requirePairingCode, setRequirePairingCode] = useState(true);
  const [pairingCode, setPairingCode] = useState<string>('');
  const [openAtLogin, setOpenAtLogin] = useState(true);
  const [ips, setIps] = useState<string[]>([]);
  const draftRef = useRef({
    requirePairingCode: true,
    pairingCode: '',
    openAtLogin: true,
  });
  // Every save sends the whole block; before it is loaded that block says
  // phones are off (a failed read, then one toggle, cut every waiter off).
  const lanLoadedRef = useRef(false);

  useEffect(() => {
    (async () => {
      try {
        const [s, ipList] = await Promise.all([
          window.api.settings.get(),
          window.api.network.getIps().catch(() => [] as string[]),
        ]);
        const next = {
          requirePairingCode: Boolean(
            (s as any)?.security?.requirePairingCode ?? true,
          ),
          pairingCode: String((s as any)?.security?.pairingCode || ''),
          openAtLogin: (s as any)?.host?.openAtLogin !== false,
        };
        draftRef.current = next;
        lanLoadedRef.current = true;
        setRequirePairingCode(next.requirePairingCode);
        setPairingCode(next.pairingCode);
        setOpenAtLogin(next.openAtLogin);
        setIps(ipList || []);
      } catch {
        toast.error(t('adminLan.loadFailed'));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  function pickBestLanIp(list: string[]): string {
    const rank = (ip: string) => {
      if (ip.startsWith('192.168.')) return 0; // most common Wi‑Fi LAN
      if (ip.startsWith('10.')) return 1;
      if (
        ip.startsWith('172.16.') ||
        ip.startsWith('172.17.') ||
        ip.startsWith('172.18.') ||
        ip.startsWith('172.19.')
      )
        return 3;
      if (ip.startsWith('172.2') || ip.startsWith('172.3')) return 3; // 172.20-31 (rough)
      if (ip.startsWith('172.')) return 4;
      return 9;
    };
    return (
      (list || [])
        .filter(Boolean)
        .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))[0] || ''
    );
  }

  const primaryIp = pickBestLanIp(ips);
  // What staff type into the OneTap app when Scan does not find the till.
  const tillAddress = primaryIp ? `${primaryIp}:3333` : '';

  async function persist(patch: {
    requirePairingCode?: boolean;
    pairingCode?: string;
    openAtLogin?: boolean;
  }) {
    if (!lanLoadedRef.current) {
      toast.error(t('adminLan.loadFailed'));
      return;
    }
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    if (patch.requirePairingCode != null)
      setRequirePairingCode(next.requirePairingCode);
    if (patch.pairingCode != null) setPairingCode(next.pairingCode);
    if (patch.openAtLogin != null) setOpenAtLogin(next.openAtLogin);
    try {
      const updated = await window.api.settings.update({
        security: {
          requirePairingCode: next.requirePairingCode,
          ...(patch.pairingCode != null
            ? { pairingCode: next.pairingCode }
            : {}),
        },
        host: { openAtLogin: next.openAtLogin },
      } as any);
      const saved = {
        requirePairingCode: Boolean(
          (updated as any)?.security?.requirePairingCode ?? true,
        ),
        pairingCode: String(
          (updated as any)?.security?.pairingCode || next.pairingCode || '',
        ),
        openAtLogin: (updated as any)?.host?.openAtLogin !== false,
      };
      draftRef.current = saved;
      setRequirePairingCode(saved.requirePairingCode);
      setPairingCode(saved.pairingCode);
      setOpenAtLogin(saved.openAtLogin);
    } catch (e: any) {
      toast.error(errorMessage(e, t('adminLan.saveFailed')));
    }
  }

  async function copySetupUrl() {
    if (!tillAddress) return;
    try {
      await navigator.clipboard.writeText(tillAddress);
      toast.success(t('adminLan.copied'));
    } catch {
      toast.error(t('adminLan.copyFailed'));
    }
  }

  return (
    <div>
      <SettingsHeader title={lan('title')} />

      {loading ? (
        <SettingsStatus>{t('common.loading')}</SettingsStatus>
      ) : (
        <div className="space-y-3">
          <SettingsCard>
            <div className="space-y-4">
              <SettingsToggleRow
                title={t('adminLan.openAtLogin')}
                description={lan('openAtLoginHint')}
                checked={openAtLogin}
                onChange={(next) => void persist({ openAtLogin: next })}
                label={t('adminLan.openAtLogin')}
              />
              <SettingsToggleRow
                title={t('adminLan.requirePairing')}
                description={t('adminLan.requirePairingHelp')}
                checked={requirePairingCode}
                onChange={(next) => void persist({ requirePairingCode: next })}
                label={t('adminLan.requirePairing')}
              />
            </div>
          </SettingsCard>

          <SettingsCard
            title={t('adminLan.pairingCode')}
            description={lan('pairingHint')}
            actions={
              <KebabMenu
                label={t('common.moreActions')}
                items={[
                  {
                    label: t('adminLan.regenerate'),
                    onSelect: () => {
                      const n = new Uint32Array(1);
                      crypto.getRandomValues(n);
                      const code = String(100000 + (n[0] % 900000));
                      void persist({ pairingCode: code });
                    },
                  },
                ]}
              />
            }
          >
            <Input value={pairingCode || t('adminLan.notGenerated')} readOnly />
          </SettingsCard>

          <SettingsCard
            title={t('adminLan.setupLink')}
            description={tillAddress ? lan('setupHint') : t('adminLan.noWifi')}
          >
            {tillAddress ? (
              <div className="flex items-center gap-2">
                <Input
                  className="min-w-0 flex-1 text-xs"
                  value={tillAddress}
                  readOnly
                />
                <IconButton
                  label={t('adminLan.copy')}
                  icon={<IconCopy />}
                  onClick={() => void copySetupUrl()}
                />
              </div>
            ) : null}
          </SettingsCard>
        </div>
      )}
    </div>
  );
}
