import { describe, expect, it } from 'vitest';
import { floorTableA11yName } from './floorTableA11y';

describe('floorTableA11yName', () => {
  it('names a free table', () => {
    expect(floorTableA11yName({ label: 'T7', status: 'FREE' })).toBe(
      'T7, FREE',
    );
  });

  it('includes the state and a badge or seats', () => {
    expect(
      floorTableA11yName({ label: 'T7', status: 'OPEN', detail: 'D' }),
    ).toBe('T7, OPEN, D');
    expect(
      floorTableA11yName({ label: 'T1', status: 'FREE', detail: ' • seats 4' }),
    ).toBe('T1, FREE, seats 4');
  });
});
