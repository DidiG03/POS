import { describe, expect, it } from 'vitest';
import {
  clearTabSnapshots,
  peekTabSnapshot,
  putTabSnapshot,
} from './tabSnapshot';

describe('tabSnapshot', () => {
  it('keeps the last value per key until cleared', () => {
    expect(peekTabSnapshot('orders:1')).toBeUndefined();
    putTabSnapshot('orders:1', [1, 2]);
    putTabSnapshot('orders:2', [3]);
    expect(peekTabSnapshot<number[]>('orders:1')).toEqual([1, 2]);
    expect(peekTabSnapshot<number[]>('orders:2')).toEqual([3]);
    clearTabSnapshots();
    expect(peekTabSnapshot('orders:1')).toBeUndefined();
  });
});
