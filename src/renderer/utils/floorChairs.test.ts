import { describe, expect, it } from 'vitest';
import { chairSpots, defaultChairCount, MAX_DRAWN_CHAIRS } from './floorChairs';

describe('chairSpots', () => {
  it('puts one chair per seat around a round table, outside its edge', () => {
    const spots = chairSpots('circle', 64, 64, 4);
    expect(spots).toHaveLength(4);
    for (const s of spots) {
      const d = Math.hypot(s.x - 32, s.y - 32);
      expect(d).toBeGreaterThan(32);
    }
    // First chair at the top.
    expect(spots[0].y).toBeLessThan(0);
  });

  it('seats a long table along its long sides', () => {
    const spots = chairSpots('rect', 100, 56, 6);
    expect(spots).toHaveLength(6);
    expect(spots.filter((s) => s.y < 0)).toHaveLength(3);
    expect(spots.filter((s) => s.y > 56)).toHaveLength(3);
  });

  it('goes round all four sides of a square table', () => {
    const spots = chairSpots('square', 64, 64, 4);
    expect(spots.filter((s) => s.x < 0)).toHaveLength(1);
    expect(spots.filter((s) => s.x > 64)).toHaveLength(1);
  });

  it('draws nothing for no seats or more than it can show', () => {
    expect(chairSpots('circle', 64, 64, 0)).toEqual([]);
    expect(chairSpots('circle', 64, 64, MAX_DRAWN_CHAIRS + 1)).toEqual([]);
  });

  it('has a sensible default per shape', () => {
    expect(defaultChairCount('circle')).toBe(4);
    expect(defaultChairCount('rect')).toBe(6);
  });
});
