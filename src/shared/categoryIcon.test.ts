import { describe, expect, it } from 'vitest';
import { resolveCategoryIcon } from './categoryIcon';

describe('resolveCategoryIcon', () => {
  it('keeps an icon the admin picked', () => {
    expect(resolveCategoryIcon('pizza', 'Sallata')).toBe('pizza');
  });

  it('guesses from Albanian and English names when nothing is saved', () => {
    expect(resolveCategoryIcon(null, 'Sallata')).toBe('salad');
    expect(resolveCategoryIcon(null, 'Pije të ngrohta')).toBe('coffee');
    expect(resolveCategoryIcon(null, 'Pije Freskuese')).toBe('cup-soda');
    expect(resolveCategoryIcon(null, 'Birra')).toBe('beer');
    expect(resolveCategoryIcon(null, 'Ëmbëlsira')).toBe('cake');
    expect(resolveCategoryIcon(null, 'Prodhime Deti')).toBe('fish');
    expect(resolveCategoryIcon(null, 'Salads')).toBe('salad');
  });

  it('ignores an unknown stored id', () => {
    expect(resolveCategoryIcon('not-an-icon', 'Pica')).toBe('pizza');
  });
});
