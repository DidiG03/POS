import { describe, expect, it, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeLng,
  readStoredPosUiLang,
  writeStoredPosUiLang,
} from './locale';

const mem = new Map<string, string>();

beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage: Storage }).localStorage = {
    getItem: (key: string) => (mem.has(key) ? mem.get(key)! : null),
    setItem: (key: string, value: string) => {
      mem.set(key, String(value));
    },
    removeItem: (key: string) => {
      mem.delete(key);
    },
    clear: () => mem.clear(),
    key: () => null,
    get length() {
      return mem.size;
    },
  };
  (
    globalThis as { document?: { documentElement: { lang: string } } }
  ).document = {
    documentElement: { lang: 'en' },
  };
});

describe('locale storage', () => {
  it('treats anything but sq as English', () => {
    expect(normalizeLng('sq')).toBe('sq');
    expect(normalizeLng('SQ')).toBe('sq');
    expect(normalizeLng('en')).toBe('en');
    expect(normalizeLng('')).toBe('en');
  });

  it('round-trips the waiter language', () => {
    expect(readStoredPosUiLang()).toBe('sq');
    writeStoredPosUiLang('en');
    expect(readStoredPosUiLang()).toBe('en');
    writeStoredPosUiLang('sq');
    expect(readStoredPosUiLang()).toBe('sq');
    expect(
      (globalThis as { document: { documentElement: { lang: string } } })
        .document.documentElement.lang,
    ).toBe('sq');
  });

  it('loads Albanian strings only when that language is needed', () => {
    const src = fs.readFileSync(path.join(__dirname, 'config.ts'), 'utf8');
    expect(src).not.toMatch(/import sq from/);
    expect(src).toContain("import('../locales/sq/translation.json')");
  });

  it('bundles the sign-in texts exactly as the full files have them', () => {
    // Shown when the language file fails to download. After changing one of
    // these sections, copy it into locales/fallback.json as well.
    const read = (file: string) =>
      JSON.parse(
        fs.readFileSync(path.join(__dirname, '../locales', file), 'utf8'),
      );
    const fallback = read('fallback.json');
    for (const lang of ['en', 'sq']) {
      const full = read(`${lang}/translation.json`);
      for (const section of ['brand', 'common', 'boot', 'login']) {
        expect(fallback[lang][section]).toEqual(full[section]);
      }
    }
  });

  it('has the same keys in English and Albanian', () => {
    // Neither file is a fallback for the other any more, so a key missing
    // from one would show as its raw name.
    const flat = (o: Record<string, unknown>, p = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === 'object'
          ? flat(v as Record<string, unknown>, `${p}${k}.`)
          : [`${p}${k}`],
      );
    const read = (lang: string) =>
      JSON.parse(
        fs.readFileSync(
          path.join(__dirname, `../locales/${lang}/translation.json`),
          'utf8',
        ),
      );
    const en = new Set(flat(read('en')));
    const sq = new Set(flat(read('sq')));
    expect([...en].filter((k) => !sq.has(k))).toEqual([]);
    expect([...sq].filter((k) => !en.has(k))).toEqual([]);
  });
});
