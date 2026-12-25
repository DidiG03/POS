import { describe, expect, it } from 'vitest';
import { TABLE_STATE_LOOK } from '@shared/tableState';
import {
  RESERVATION_TABLE_FREE_CLASS,
  RESERVATION_TABLE_OCCUPIED_CLASS,
} from '../../../utils/reservationFloorColor';
import { pickGroupColorClass } from './floorLayout';

describe('pickGroupColorClass', () => {
  it('shows a merged table as occupied, not as the grey fallback', () => {
    expect(
      pickGroupColorClass(
        ['T1', 'T2'],
        { T1: RESERVATION_TABLE_OCCUPIED_CLASS },
        RESERVATION_TABLE_FREE_CLASS,
      ),
    ).toBe(RESERVATION_TABLE_OCCUPIED_CLASS);
  });

  it('shows the most urgent state of the group', () => {
    const order = [
      'free',
      'paid',
      'seated',
      'served',
      'ordered',
      'billRequested',
    ] as const;
    for (let i = 1; i < order.length; i++) {
      const low = TABLE_STATE_LOOK[order[i - 1]].cls;
      const high = TABLE_STATE_LOOK[order[i]].cls;
      expect(pickGroupColorClass(['A', 'B'], { A: low, B: high })).toBe(high);
      expect(pickGroupColorClass(['A', 'B'], { A: high, B: low })).toBe(high);
    }
  });
});
