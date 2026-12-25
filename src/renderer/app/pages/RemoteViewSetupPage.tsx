/**
 * Admin → Remote view: pair this device while on the venue Wi-Fi, see and
 * remove paired devices, switch remote view off. The view itself is
 * `RemoteViewPage` (works away from the venue).
 */
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RemoteViewStatusDTO } from '@shared/ipc';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  PageHeader,
  Switch,
} from '../../components/ui';
import {
  defaultDeviceName,
  pairingForVenue,
  savePairing,
} from '../../utils/remoteViewClient';
import { errorMessage } from '../../utils/errorMessage';
import { formatDateTimeShort } from '@shared/dateText';

type RemoteApi = {
  getRemoteView?: () => Promise<RemoteViewStatusDTO>;
  setRemoteViewEnabled?: (enabled: boolean) => Promise<RemoteViewStatusDTO>;
  pairRemoteView?: (input: {
    deviceName: string;
  }) => Promise<
    | { ok: true; pairing: import('@shared/remoteView').RemotePairing }
    | { ok: false; error: string }
  >;
  revokeRemoteView?: (deviceId: string) => Promise<RemoteViewStatusDTO>;
};

function remoteApi(): RemoteApi {
  return ((window as any).api?.admin ?? {}) as RemoteApi;
}

export default function RemoteViewSetupPage() {
  const { t } = useTranslation();
  const api = remoteApi();
  const supported = Boolean(api.getRemoteView && api.pairRemoteView);
  const [status, setStatus] = useState<RemoteViewStatusDTO | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deviceName, setDeviceName] = useState(defaultDeviceName);

  const load = useCallback(async () => {
    if (!api.getRemoteView) return;
    try {
      setStatus(await api.getRemoteView());
    } catch (e: any) {
      setError(errorMessage(e, t('common.actionFailed')));
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const mine = pairingForVenue(status?.venueId ?? null);
  const mineListed = Boolean(
    mine && status?.devices.some((d) => d.id === mine.deviceId),
  );

  const pair = async () => {
    if (!api.pairRemoteView) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.pairRemoteView({ deviceName });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      savePairing(r.pairing);
      await load();
    } catch (e: any) {
      setError(errorMessage(e, t('common.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    if (!api.revokeRemoteView) return;
    setBusy(true);
    try {
      setStatus(await api.revokeRemoteView(id));
    } catch (e: any) {
      setError(errorMessage(e, t('common.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (next: boolean) => {
    if (!api.setRemoteViewEnabled) return;
    setBusy(true);
    try {
      setStatus(await api.setRemoteViewEnabled(next));
    } catch (e: any) {
      setError(errorMessage(e, t('common.actionFailed')));
    } finally {
      setBusy(false);
    }
  };

  const openRemote = () => {
    window.location.hash = '#/remote';
    window.location.reload();
  };

  if (!supported) {
    return (
      <div className="p-4">
        <PageHeader title={t('remoteView.setupTitle')} />
        <Card className="mt-4">
          <EmptyState
            title={t('remoteView.useAdminAppTitle')}
            description={t('remoteView.useAdminAppHelp')}
          />
        </Card>
      </div>
    );
  }

  const blocked = status && (!status.configured || !status.licensed);

  return (
    <div className="flex flex-col gap-4 p-4">
      <PageHeader
        title={t('remoteView.setupTitle')}
        description={t('remoteView.setupHelp')}
        actions={
          mineListed ? (
            <Button variant="primary" onClick={openRemote}>
              {t('remoteView.open')}
            </Button>
          ) : null
        }
      />

      {error ? (
        <Card>
          <div className="text-sm text-danger">{error}</div>
        </Card>
      ) : null}

      {blocked ? (
        <Card>
          <EmptyState
            title={
              !status.configured
                ? t('remoteView.notConfiguredTitle')
                : t('remoteView.needsLicenceTitle')
            }
            description={
              !status.configured
                ? t('remoteView.notConfiguredHelp')
                : t('remoteView.needsLicenceHelp')
            }
          />
        </Card>
      ) : null}

      {status && !blocked ? (
        <>
          <Card>
            <CardHeader
              title={t('remoteView.thisDevice')}
              description={
                mineListed
                  ? t('remoteView.thisDevicePaired')
                  : t('remoteView.thisDeviceHelp')
              }
            />
            {!mineListed ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <input
                  className="pos-input min-w-0 flex-1"
                  value={deviceName}
                  maxLength={60}
                  onChange={(e) => setDeviceName(e.target.value)}
                  aria-label={t('remoteView.deviceName')}
                />
                <Button variant="primary" loading={busy} onClick={pair}>
                  {t('remoteView.pair')}
                </Button>
              </div>
            ) : null}
          </Card>

          <Card>
            <CardHeader
              title={t('remoteView.sending')}
              description={
                status.lastPushAt
                  ? t('remoteView.lastSent', {
                      time: formatDateTimeShort(status.lastPushAt),
                    })
                  : t('remoteView.notSentYet')
              }
              actions={
                <Switch
                  checked={status.enabled}
                  disabled={busy}
                  onChange={(v) => void toggle(v)}
                  label={t('remoteView.enabled')}
                />
              }
            />
            {status.lastError ? (
              <div className="mt-2 text-xs text-warning">
                {t('remoteView.sendProblem', { error: status.lastError })}
              </div>
            ) : null}
          </Card>

          <Card padded={false}>
            <CardHeader title={t('remoteView.devices')} divided />
            {status.devices.length === 0 ? (
              <EmptyState compact title={t('remoteView.noDevices')} />
            ) : (
              <ul className="divide-y divide-white/5">
                {status.devices.map((d) => (
                  <li
                    key={d.id}
                    className="flex items-center justify-between gap-3 px-4 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-gray-100">
                        <span className="truncate">{d.name}</span>
                        {mine?.deviceId === d.id ? (
                          <Badge tone="accent">{t('remoteView.thisOne')}</Badge>
                        ) : null}
                      </div>
                      <div className="text-xs text-gray-500">
                        {[formatDateTimeShort(d.pairedAt), d.pairedBy]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="danger-quiet"
                      disabled={busy}
                      onClick={() => void revoke(d.id)}
                    >
                      {t('remoteView.remove')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <div className="text-xs text-gray-500">
            {t('remoteView.privacyNote')}
          </div>
        </>
      ) : null}
    </div>
  );
}
