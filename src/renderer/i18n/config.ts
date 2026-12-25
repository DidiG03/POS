import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import fallback from '../locales/fallback.json';
import { retryLazyImport } from '../utils/lazyRetry';
import { readStoredPosUiLang } from './locale';

const lng = typeof localStorage === 'undefined' ? 'sq' : readStoredPosUiLang();

/** Resolves after init, so a later changeLanguage cannot be overwritten by it. */
export const i18nReady: Promise<unknown> = i18n.use(initReactI18next).init({
  // Only the start and sign-in texts are bundled, for a download that fails.
  // Each device downloads the one language it shows (~110 KB) and main.tsx
  // waits for it before the first render. Both files have the same keys
  // (locale.test.ts), so no fallback language is needed.
  resources: {
    en: { translation: fallback.en },
    sq: { translation: fallback.sq },
  },
  partialBundledLanguages: true,
  lng,
  fallbackLng: false,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

if (typeof document !== 'undefined') {
  try {
    document.documentElement.lang = lng;
  } catch {
    // ignore
  }
}

const loaded = new Set<'en' | 'sq'>();

export async function ensureLocaleResources(next: 'en' | 'sq'): Promise<void> {
  await i18nReady;
  if (loaded.has(next)) return;
  const mod = await retryLazyImport<unknown>(() =>
    next === 'sq'
      ? import('../locales/sq/translation.json')
      : import('../locales/en/translation.json'),
  );
  const data = (mod as { default?: unknown }).default ?? mod;
  i18n.addResourceBundle(next, 'translation', data, true, true);
  loaded.add(next);
}

const RELOAD_LOCALE_MS = 3_000;

/**
 * The language file did not download: keep asking in the background, and
 * draw the screen again with the full texts once it is here.
 */
export function keepLoadingLocale(next: 'en' | 'sq'): void {
  window.setTimeout(() => {
    ensureLocaleResources(next).then(
      () => {
        if (i18n.language === next) void i18n.changeLanguage(next);
      },
      () => keepLoadingLocale(next),
    );
  }, RELOAD_LOCALE_MS);
}

export default i18n;
