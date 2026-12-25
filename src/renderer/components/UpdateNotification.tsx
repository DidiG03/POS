import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UpdateStatusDTO } from '@shared/ipc';
import i18n from '../i18n/config';
import { confirm } from './ui/confirm';
import { SpinnerGlyph } from './SpinnerGlyph';
import {
  downloadFleetUpdates,
  installFleetUpdates,
  isAdminCompanion,
} from '../utils/fleetUpdate';
import { errorMessage } from '../utils/errorMessage';

interface UpdateEvent {
  event: string;
  data?: any;
}

const CHECK_POLL_MS = 10_000;
const CHECK_GIVE_UP_MS = 2 * 60_000;

// The card is a solid green or blue, so what sits on it is white or
// outlined: in the card's own colour a button has no edge.
const MAIN_BUTTON = 'rounded bg-white font-medium hover:bg-white/90';
const LATER_BUTTON = 'rounded border border-white/70 hover:bg-black/15';
const ERROR_BOX = 'mt-2 rounded bg-white p-2 text-xs text-danger-strong';

export function UpdateNotification() {
  const { t } = useTranslation();
  const [status, setStatus] = useState<UpdateStatusDTO | null>(null);
  const [downloadProgress, setDownloadProgress] = useState<number | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Kiosk auto-install countdown (KDS only). `installAtMs` is the wall-clock
  // deadline; `secondsLeft` ticks down for display.
  const [autoInstall, setAutoInstall] = useState<{
    version?: string;
    installAtMs: number;
  } | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  useEffect(() => {
    // Load initial status
    loadStatus();

    // Listen for updater events
    const handleEvent = (e: CustomEvent<UpdateEvent>) => {
      const { event, data } = e.detail;
      switch (event) {
        case 'checking':
          setIsChecking(true);
          setError(null);
          break;
        case 'update-available':
          setIsChecking(false);
          setError(null);
          loadStatus();
          break;
        case 'update-not-available':
        case 'check-finished':
          setIsChecking(false);
          loadStatus();
          break;
        case 'download-progress':
          setDownloadProgress(data?.percent || null);
          break;
        case 'update-downloaded':
          setDownloadProgress(null);
          loadStatus();
          break;
        case 'auto-install-scheduled':
          setDownloadProgress(null);
          setAutoInstall({
            version: data?.version,
            installAtMs:
              Number(data?.installAtMs) ||
              Date.now() + (Number(data?.delayMs) || 60000),
          });
          loadStatus();
          break;
        case 'auto-install-deferred':
          setAutoInstall(null);
          break;
        case 'error':
          setIsChecking(false);
          setError(data?.message || i18n.t('updater.error'));
          break;
      }
    };

    window.addEventListener('updater:event', handleEvent as EventListener);
    return () =>
      window.removeEventListener('updater:event', handleEvent as EventListener);
  }, []);

  // While "checking", ask the updater now and then: a check never runs for
  // minutes, and after CHECK_GIVE_UP_MS the spinner goes whatever it says.
  useEffect(() => {
    if (!isChecking) return;
    const started = Date.now();
    const id = window.setInterval(() => {
      if (Date.now() - started >= CHECK_GIVE_UP_MS) {
        setIsChecking(false);
        return;
      }
      void loadStatus();
    }, CHECK_POLL_MS);
    return () => window.clearInterval(id);
  }, [isChecking]);

  // Tick the kiosk countdown once per second while an auto-install is pending.
  useEffect(() => {
    if (!autoInstall) {
      setSecondsLeft(0);
      return;
    }
    const tick = () =>
      setSecondsLeft(
        Math.max(0, Math.ceil((autoInstall.installAtMs - Date.now()) / 1000)),
      );
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [autoInstall]);

  const handleDeferAutoInstall = async () => {
    setAutoInstall(null);
    try {
      await window.api.updater.deferInstall?.();
    } catch {
      // Best-effort: hiding the banner is enough; install-on-quit still applies.
    }
  };

  const loadStatus = async () => {
    try {
      const s = await window.api.updater.getUpdateStatus();
      setStatus(s);
      // The updater says whether a check is running; an event missed or
      // never sent no longer leaves the spinner up (QA v0.2.104, #13).
      if (s && typeof (s as any).checking === 'boolean') {
        setIsChecking((s as any).checking);
      }
    } catch {
      // Ignore errors (updater might not be available)
    }
  };

  const handleDownload = async () => {
    setError(null);
    try {
      const result = isAdminCompanion()
        ? await downloadFleetUpdates()
        : await window.api.updater.downloadUpdate();
      if (result.error) {
        setError(result.error);
      }
    } catch (e: any) {
      setError(errorMessage(e, t('updater.downloadFailed')));
    }
  };

  const handleInstall = async () => {
    if (
      !(await confirm({
        title: t('updater.restartConfirm'),
        confirmLabel: t('updater.install'),
      }))
    ) {
      return;
    }
    try {
      if (isAdminCompanion()) {
        const result = await installFleetUpdates();
        if (result.tillOnly) setError(i18n.t('settingsUpdates.installOnTill'));
        else if (result.error) setError(result.error);
        return;
      }
      // A refusal (no download, this Mac user cannot replace the app) comes
      // back as `{ error }`, not a throw; ignoring it left Install doing
      // nothing visible.
      const result: any = await window.api.updater.installUpdate();
      if (result?.error) setError(String(result.error));
    } catch (e: any) {
      setError(errorMessage(e, t('updater.installFailed')));
    }
  };

  // Kiosk auto-install countdown takes precedence: the update is already
  // downloaded and will install itself unless staff postpone it.
  if (autoInstall) {
    return (
      <div className="pos-toast-anchor fixed right-4 bg-success-strong text-white rounded-lg shadow-lg p-4 max-w-[min(28rem,calc(100vw-1.5rem))] z-50">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <h3 className="font-semibold mb-1">{t('updater.autoTitle')}</h3>
            <p className="text-sm text-success-on mb-3">
              {autoInstall.version
                ? t('updater.autoBodyVersion', {
                    version: autoInstall.version,
                    seconds: secondsLeft,
                  })
                : t('updater.autoBody', { seconds: secondsLeft })}
            </p>
            <div className="flex gap-2">
              <button
                onClick={handleInstall}
                className={`${MAIN_BUTTON} px-4 py-2 text-success-strong`}
              >
                {t('updater.installNow')}
              </button>
              <button
                onClick={handleDeferAutoInstall}
                className={`${LATER_BUTTON} px-4 py-2`}
              >
                {t('updater.later')}
              </button>
            </div>
          </div>
        </div>
        {error && <div className={ERROR_BOX}>{error}</div>}
      </div>
    );
  }

  // Don't show anything if no update and not checking
  if (!status && !isChecking) {
    return null;
  }

  // Show update available notification
  if (status?.hasUpdate && !status.downloaded) {
    return (
      <div className="pos-toast-anchor fixed right-4 bg-accent-strong text-white rounded-lg shadow-lg p-4 max-w-[min(28rem,calc(100vw-1.5rem))] z-50">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <h3 className="font-semibold mb-1">{t('updater.available')}</h3>
            <p className="text-sm text-accent-on mb-2">
              {t('updater.versionAvailable', {
                version: status.updateInfo?.version,
              })}
            </p>
            {status.updateInfo?.releaseNotes && (
              <details className="text-xs text-accent-on mb-2">
                <summary className="cursor-pointer hover:text-white">
                  {t('updater.releaseNotes')}
                </summary>
                <div className="mt-2 whitespace-pre-wrap">
                  {status.updateInfo.releaseNotes}
                </div>
              </details>
            )}
            <div className="flex gap-2">
              <button
                onClick={handleDownload}
                className={`${MAIN_BUTTON} px-3 py-1.5 text-sm text-accent-strong`}
              >
                {t('updater.download')}
              </button>
              <button
                onClick={() => setStatus(null)}
                className={`${LATER_BUTTON} px-3 py-1.5 text-sm`}
              >
                {t('updater.later')}
              </button>
            </div>
          </div>
        </div>
        {error && <div className={ERROR_BOX}>{error}</div>}
      </div>
    );
  }

  // Show download progress
  if (downloadProgress !== null) {
    return (
      <div className="pos-toast-anchor fixed right-4 bg-accent-strong text-white rounded-lg shadow-lg p-4 max-w-[min(28rem,calc(100vw-1.5rem))] z-50">
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <h3 className="font-semibold mb-1">{t('updater.downloading')}</h3>
            <div className="w-full bg-black/25 rounded-full h-2 mb-2">
              <div
                className="bg-white h-2 rounded-full transition-all duration-300"
                style={{ width: `${downloadProgress}%` }}
              />
            </div>
            <p className="text-xs text-accent-on">
              {Math.round(downloadProgress)}%
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Show update downloaded notification
  if (status?.downloaded) {
    return (
      <div className="pos-toast-anchor fixed right-4 bg-success-strong text-white rounded-lg shadow-lg p-4 max-w-[min(28rem,calc(100vw-1.5rem))] z-50">
        <div className="flex items-start justify-between gap-4">
          <div className="flex-1">
            <h3 className="font-semibold mb-1">{t('updater.ready')}</h3>
            <p className="text-sm text-success-on mb-3">
              {t('updater.readyBody', { version: status.updateInfo?.version })}
            </p>
            <div className="flex gap-2">
              <button
                onClick={handleInstall}
                className={`${MAIN_BUTTON} px-4 py-2 text-success-strong`}
              >
                {t('updater.install')}
              </button>
              <button
                onClick={() => setStatus(null)}
                className={`${LATER_BUTTON} px-4 py-2`}
              >
                {t('updater.later')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Show checking indicator (optional, can be hidden)
  if (isChecking) {
    return (
      <div className="pos-toast-anchor fixed right-4 bg-gray-700 text-white rounded-lg shadow-lg p-3 max-w-[min(24rem,calc(100vw-1.5rem))] z-50">
        <div className="flex items-center gap-2">
          <SpinnerGlyph className="size-4 text-white" />
          <span className="text-sm">{t('updater.checking')}</span>
        </div>
      </div>
    );
  }

  return null;
}
