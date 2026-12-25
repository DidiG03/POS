import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Colours and font sizes come from the tokens in styles/index.css
 * (`text-warning`, `bg-danger-soft`, `text-ui`, `text-2xs`, ...).
 *
 * Raw palette classes such as `text-amber-300` looked right in dark mode
 * and wrong in light mode until someone added an override rule; hand-picked
 * sizes such as `text-[13px]` drifted into 13 different values. Chart
 * series, floor shapes and category colours are data, set by hex in
 * `style`, and are not covered here.
 */
const RENDERER = path.join(__dirname, '..');

const STATUS_PALETTE =
  'red|orange|amber|yellow|green|emerald|sky|cyan|rose|blue|indigo|zinc|slate|neutral|stone';
const RAW_COLOUR = new RegExp(
  String.raw`(?<![\w\-\[.])(?:[a-z0-9-]+:)*(?:bg|text|border|ring|decoration|accent|outline|fill|stroke|divide|placeholder)-(?:${STATUS_PALETTE})-\d{2,3}(?:/\d+)?(?![\w-])`,
  'g',
);
const RAW_SIZE = /(?<![\w-])(?:[a-z0-9-]+:)*text-\[\d+(?:\.\d+)?(?:px|rem)\]/g;

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (/\.(tsx|ts)$/.test(name) && !/\.test\.ts$/.test(name))
      out.push(full);
  }
  return out;
}

function hits(re: RegExp): string[] {
  const found: string[] = [];
  for (const file of sourceFiles(RENDERER)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.match(re) ?? []) {
      found.push(`${path.relative(RENDERER, file)}: ${m}`);
    }
  }
  return found;
}

describe('renderer styles use tokens', () => {
  it('has no raw palette colour classes', () => {
    expect(hits(RAW_COLOUR)).toEqual([]);
  });

  it('has no raw palette colour classes in shared helpers either', () => {
    // src/shared hands class names to the renderer (table and ticket colours).
    const shared = path.join(RENDERER, '../shared');
    const found = sourceFiles(shared).flatMap((file) =>
      (readFileSync(file, 'utf8').match(RAW_COLOUR) ?? []).map(
        (m) => `${path.relative(shared, file)}: ${m}`,
      ),
    );
    expect(found).toEqual([]);
  });

  it('has no hand-picked font sizes', () => {
    expect(hits(RAW_SIZE)).toEqual([]);
  });

  it('sizes text in the stylesheet from the scale too', () => {
    const css = readFileSync(path.join(RENDERER, 'styles/index.css'), 'utf8');
    expect(css.match(/font-size:\s*[0-9.]+(?:px|rem)/g) ?? []).toEqual([]);
  });

  it('defines every status token for both themes', () => {
    const css = readFileSync(path.join(RENDERER, 'styles/index.css'), 'utf8');
    for (const tone of ['success', 'warning', 'danger', 'info', 'notice']) {
      for (const part of ['', '-strong', '-soft', '-line', '-on']) {
        const name = `--pos-${tone}${part}:`;
        // :root, light, and the KDS's own dark and light blocks.
        expect(css.split(name).length - 1, name).toBe(4);
      }
    }
  });

  it('keeps no light-mode overrides for status colours', () => {
    const css = readFileSync(path.join(RENDERER, 'styles/index.css'), 'utf8');
    expect(css).not.toMatch(
      /data-theme='light'\][^{]*\.(?:text|bg)-(?:emerald|amber|rose)-\d/,
    );
  });
});
