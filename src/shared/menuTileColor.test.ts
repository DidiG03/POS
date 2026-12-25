import { describe, expect, it } from 'vitest';
import {
  FALLBACK_MENU_TILE_BG,
  hexLuma,
  lightenMenuTile,
  menuTileFill,
  menuTileStyle,
  categoryAccent,
  categoryCardStyle,
  readableTextOnHex,
} from './menuTileColor';

describe('menuTileFill', () => {
  it('keeps the category colour in dark mode', () => {
    expect(menuTileFill('#7f1d1d', 'dark')).toBe('#7f1d1d');
    expect(menuTileFill(null, 'dark')).toBe(FALLBACK_MENU_TILE_BG);
  });

  it('lifts dark navy to a light pastel with dark type', () => {
    const fill = menuTileFill('#243044', 'light');
    expect(hexLuma(fill)).toBeGreaterThan(0.8);
    expect(readableTextOnHex(fill)).toBe('#0f172a');
  });

  it('keeps a red drinks category distinguishable after lightening', () => {
    const fill = lightenMenuTile('#7f1d1d');
    expect(hexLuma(fill)).toBeGreaterThan(0.8);
    const navy = lightenMenuTile('#243044');
    expect(fill.toLowerCase()).not.toBe(navy.toLowerCase());
  });

  it('still uses dark type on an already-bright colour', () => {
    const fill = menuTileFill('#facc15', 'light');
    expect(readableTextOnHex(fill)).toBe('#0f172a');
  });
});

describe('menuTileStyle', () => {
  it('puts the category colour on a thin left edge, not the whole tile', () => {
    const style = menuTileStyle('#2563eb', 'dark');
    expect(style.backgroundColor).not.toBe('#2563eb');
    expect(style.boxShadow).toContain(
      `inset 3px 0 0 0 ${categoryAccent('#2563eb', 'dark')}`,
    );
    expect(style.color).toBe('#ffffff');
    expect(style.borderRadius).toBe('0.4rem');
  });

  it('keeps a light body in light mode with the coloured edge', () => {
    const style = menuTileStyle('#7f1d1d', 'light');
    expect(hexLuma(style.backgroundColor)).toBeGreaterThan(0.8);
    expect(style.boxShadow).toContain(
      `inset 3px 0 0 0 ${categoryAccent('#7f1d1d', 'light')}`,
    );
  });

  it('draws no coloured edge for a category without a colour', () => {
    const style = menuTileStyle(null, 'dark');
    expect(style.boxShadow).not.toContain('inset 3px');
    expect(menuTileStyle('#374151', 'light').boxShadow).not.toContain(
      'inset 3px',
    );
    expect(style.boxShadow).toContain('inset 0 0 0 1px');
  });
});

describe('categoryCardStyle', () => {
  it('keeps every card on the same neutral tile', () => {
    const pink = categoryCardStyle('#db2777', 'dark');
    const green = categoryCardStyle('#22c55e', 'dark');
    expect(pink.backgroundColor).toBe(green.backgroundColor);
    expect(pink.color).toBe('#ffffff');
  });

  it('puts the colour on the icon, readable for the theme', () => {
    const dark = categoryAccent('#1d4ed8', 'dark');
    const light = categoryAccent('#1d4ed8', 'light');
    expect(hexLuma(dark)).toBeGreaterThan(hexLuma(light));
    expect(categoryCardStyle('#1d4ed8', 'dark')['--cat-accent']).toBe(dark);
  });

  it('gives grey or missing colours no accent', () => {
    expect(categoryAccent('#3d4d63', 'dark')).toBeNull();
    expect(categoryAccent('#374151', 'light')).toBeNull();
    expect(categoryAccent(null, 'dark')).toBeNull();
    expect(categoryCardStyle(null, 'light')['--cat-accent']).toBeUndefined();
  });
});
