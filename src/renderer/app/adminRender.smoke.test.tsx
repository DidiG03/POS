/**
 * Render smoke test for the Admin and kitchen screens split up in the UI
 * review (L1/M1). Server rendering runs every component's render code in
 * Node without a browser: a missing prop, a bad import or a crash from
 * the split shows up here. Effects do not run, so nothing calls the till.
 */
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeAll, describe, expect, it } from 'vitest';
import type { ComponentType, ReactElement } from 'react';

function stubBrowser() {
  const store = new Map<string, string>();
  const g = globalThis as any;
  g.localStorage ??= {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  };
  g.sessionStorage ??= g.localStorage;
  g.window ??= g;
  g.window.api ??= new Proxy(
    {},
    {
      get: () =>
        new Proxy(() => Promise.resolve(null), {
          get: () => () => Promise.resolve(null),
        }),
    },
  );
  g.matchMedia ??= () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  });
  g.navigator ??= { userAgent: 'node' };
}

let i18n: any;
beforeAll(async () => {
  stubBrowser();
  const cfg = await import('../i18n/config');
  i18n = cfg.default;
  await cfg.ensureLocaleResources('sq');
  await i18n.changeLanguage('sq');
});

function render(el: ReactElement): string {
  return renderToString(<MemoryRouter>{el}</MemoryRouter>);
}

async function page(load: () => Promise<{ default: ComponentType }>) {
  const { default: Page } = await load();
  return render(<Page />);
}

describe('Admin pages render after the split', () => {
  it.each([
    ['AdminSettingsPage', () => import('./pages/AdminSettingsPage')],
    ['AdminMenuPage', () => import('./pages/AdminMenuPage')],
    ['AdminPage', () => import('./pages/AdminPage')],
    ['AdminReviewPage', () => import('./pages/AdminReviewPage')],
    ['AdminUserTicketsPage', () => import('./pages/AdminUserTicketsPage')],
    ['KdsPage', () => import('./pages/KdsPage')],
  ])('%s', async (_name, load) => {
    const html = await page(load as any);
    expect(html.length).toBeGreaterThan(0);
  });
});

describe('settings sections render', () => {
  it.each([
    'PrinterSettings',
    'AreasSettings',
    'KdsSettings',
    'PreferencesSettings',
    'FiscalSettings',
    'BackupsSettings',
    'SystemUpdatesSettings',
    'BillingSettings',
    'LanSettings',
    'DiskProtectionSettings',
    'AboutSettings',
  ])('%s', async (name) => {
    const mod: any = await import(`./pages/settings/${name}.tsx`);
    const Section = mod[name] as ComponentType;
    const html = render(<Section />);
    expect(html.length).toBeGreaterThan(0);
  });
});
