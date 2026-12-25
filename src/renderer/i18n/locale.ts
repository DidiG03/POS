export const POS_UI_LANG_STORAGE_KEY = 'pos-ui-lang';

export function normalizeLng(v: unknown): 'en' | 'sq' {
  return String(v || '').toLowerCase() === 'sq' ? 'sq' : 'en';
}

/** Dev-only: `localStorage pos-ui-lang = qps` pads Albanian by ~40%. */
export function wantsLongLocale(): boolean {
  try {
    return localStorage.getItem(POS_UI_LANG_STORAGE_KEY) === 'qps';
  } catch {
    return false;
  }
}

export function readStoredPosUiLang(): 'en' | 'sq' {
  try {
    const raw = localStorage.getItem(POS_UI_LANG_STORAGE_KEY);
    if (raw == null || raw === '') return 'sq';
    return normalizeLng(raw);
  } catch {
    return 'sq';
  }
}

export function writeStoredPosUiLang(lng: 'en' | 'sq'): void {
  try {
    localStorage.setItem(POS_UI_LANG_STORAGE_KEY, lng);
  } catch {
    // private mode
  }
  try {
    document.documentElement.lang = lng;
  } catch {
    // ignore non-browser
  }
}
