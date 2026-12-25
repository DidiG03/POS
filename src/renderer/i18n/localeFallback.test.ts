import { afterEach, describe, expect, it, vi } from 'vitest';

describe('language file that does not download', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('shows the sign-in texts, then the full ones once it loads', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    let online = false;
    vi.doMock('../utils/lazyRetry', () => ({
      retryLazyImport: async (load: () => Promise<unknown>) => {
        if (!online) throw new Error('Failed to fetch');
        return load();
      },
    }));
    const m = await import('./config');
    await expect(m.ensureLocaleResources('sq')).rejects.toThrow();
    const i18n = m.default;
    expect(i18n.t('login.loginSubmit')).not.toBe('login.loginSubmit');
    expect(i18n.t('order.sendOrder')).toBe('order.sendOrder');

    m.keepLoadingLocale('sq');
    await vi.advanceTimersByTimeAsync(3_000);
    online = true;
    await vi.advanceTimersByTimeAsync(3_000);
    vi.useRealTimers();
    await vi.waitFor(() =>
      expect(i18n.t('order.sendOrder')).not.toBe('order.sendOrder'),
    );
  });
});
