import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function channel(hex: string, shift: number): number {
  const n = parseInt(hex.slice(1), 16);
  const c = (n >> shift) & 255;
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function contrast(a: string, b: string): number {
  const lum = (hex: string) =>
    0.2126 * channel(hex, 16) +
    0.7152 * channel(hex, 8) +
    0.0722 * channel(hex, 0);
  const hi = Math.max(lum(a), lum(b));
  const lo = Math.min(lum(a), lum(b));
  return (hi + 0.05) / (lo + 0.05);
}

function block(css: string, start: string, end: string): string {
  const from = css.indexOf(start);
  const to = css.indexOf(end, from + start.length);
  return css.slice(from, to);
}

function token(css: string, name: string): string {
  const m = css.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!m) throw new Error(`missing ${name}`);
  return m[1];
}

describe('muted text contrast', () => {
  const css = readFileSync(path.join(__dirname, 'index.css'), 'utf8');
  const dark = block(css, ':root {', "html[data-theme='light']");
  const light = block(css, "html[data-theme='light'] {", '[data-kds-page]');

  it('keeps secondary greys at 4.5:1 in both themes', () => {
    expect(
      contrast(token(dark, '--gray-500'), token(dark, '--pos-surface')),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(token(dark, '--pos-fg-muted'), token(dark, '--pos-surface')),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(token(light, '--gray-600'), '#ffffff'),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(token(light, '--gray-500'), '#ffffff'),
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      contrast(token(light, '--pos-fg-muted'), '#ffffff'),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('lets category tiles size themselves instead of five fixed columns', () => {
    // 6.5rem keeps 3 columns on a 375px phone with the 16px page edge.
    expect(css).toContain('repeat(auto-fill, minmax(6.5rem, 1fr))');
    expect(css).not.toContain('repeat(5, minmax(0, 1fr))');
  });
});
