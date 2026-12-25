import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles/index.css';
import { initMobileShell } from './utils/mobileShell';
import i18n, { ensureLocaleResources, keepLoadingLocale } from './i18n/config';
import {
  readStoredPosUiLang,
  wantsLongLocale,
  writeStoredPosUiLang,
} from './i18n/locale';
import { bootPosUiTheme } from './theme';
import { BootRoot } from './app/BootRoot';
import { installPosReadCache } from './utils/posReadCache';
import { installWakeUiRecovery } from './utils/wakeUiRecovery';
import { installUnhandledErrorToasts } from './utils/reportAppError';
import { initRendererSentry } from './utils/sentryBrowser';
import { bootTrace } from '@shared/bootTrace';
import { bootAdminMobileShell } from './utils/adminMobileBoot';
// PWA registration disabled for desktop build

void initMobileShell();
if (!(window as any).__KDS_APP__) bootPosUiTheme();

function scheduleIdle(fn: () => void, timeout = 2000) {
  const ric = (
    window as Window & {
      requestIdleCallback?: (
        cb: () => void,
        opts?: { timeout: number },
      ) => number;
    }
  ).requestIdleCallback;
  if (typeof ric === 'function') ric(fn, { timeout });
  else setTimeout(fn, 1);
}

function installCompanionUpdaterBridge() {
  const companionUpdater =
    ((window as any).__KDS_APP__ && (window as any).kdsApp?.updater) ||
    ((window as any).__ADMIN_APP__ && (window as any).adminApp?.updater);
  if (companionUpdater) {
    (window as any).api = {
      ...((window as any).api || {}),
      updater: companionUpdater,
    };
  }
}

async function startRenderer() {
  // Capacitor Admin must set `__ADMIN_APP__` and `#/admin` / `#/admin-setup`
  // before BootRoot mounts the hash router. Waiter / Electron skip this.
  // Static import (not dynamic) so a missing chunk cannot leave the HTML
  // "OneTap POS" shell up forever. Use a static `import.meta.env.VITE_*`
  // member so Vite `define` replaces it in build and dev.
  try {
    if (import.meta.env.VITE_ADMIN_MOBILE_TARGET) {
      await bootAdminMobileShell();
    }
  } catch (e) {
    bootTrace('renderer:admin-boot-failed');
    console.error(e);
  }

  // Electron preload already defines window.api. Tablets download the LAN
  // HTTP shim only when that bridge is missing so the PIN screen stays small.
  try {
    if (!(window as any).api) {
      const { installBrowserLanApi } = await import('./browserLanApi');
      installBrowserLanApi();
    }

    const lng = readStoredPosUiLang();
    // A language file that does not download must not stop the rest of the
    // start: the unsent order still has to come back.
    try {
      await ensureLocaleResources(lng);
    } catch (e) {
      bootTrace('renderer:locale-failed');
      console.error(e);
      keepLoadingLocale(lng);
    }
    if (wantsLongLocale()) {
      await ensureLocaleResources('sq');
      const { padMessages } = await import('./i18n/longLocale');
      const bundle = i18n.getResourceBundle('sq', 'translation');
      i18n.addResourceBundle(
        'qps',
        'translation',
        padMessages(bundle),
        true,
        true,
      );
      await i18n.changeLanguage('qps');
      document.documentElement.lang = 'sq';
    } else {
      if (i18n.language !== lng) await i18n.changeLanguage(lng);
      writeStoredPosUiLang(lng);
    }

    installPosReadCache();
    installCompanionUpdaterBridge();

    // Waiter phone: bring back the sign-in and unsent order if Android
    // killed the app in the background (`durableNativeState.ts`).
    {
      const durable = await import('./utils/durableNativeState');
      await durable.restoreDurableNativeState();
      void durable.installDurableNativeState();
    }

    if (typeof window !== 'undefined') {
      bootTrace('renderer:modules');
      installWakeUiRecovery();
      installUnhandledErrorToasts();
      // Previously only wired up once an authenticated layout mounted
      // (AppLayout/AdminLayout/ReservationsLayout/KdsPage), so anything
      // reported from the PIN/login screen via `captureRendererException`
      // sat in its pre-init queue and was dropped if the user never got
      // past login. Off the critical path (same as the imports below) so
      // the PIN screen still paints first.
      scheduleIdle(() => {
        initRendererSentry();
        void import('./utils/remoteAppUpdate').then((m) =>
          m.installRemoteAppUpdateListener(),
        );
        void import('./utils/adminFleetMenu').then((m) =>
          m.installAdminFleetMenuListener(),
        );
      });
    }
  } catch (e) {
    bootTrace('renderer:modules-failed');
    console.error(e);
  }

  bootTrace('renderer:mount');
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <BootRoot />
    </React.StrictMode>,
  );
}

void startRenderer();
