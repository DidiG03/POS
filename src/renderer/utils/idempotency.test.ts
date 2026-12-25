import { describe, expect, it } from 'vitest';
import { keyPerIntent } from './idempotency';

describe('a key per intent', () => {
  it('is kept while the same thing is asked again', () => {
    const keys = keyPerIntent();
    const first = keys.keyFor('deposit:500');
    expect(keys.keyFor('deposit:500')).toBe(first);
  });

  it('is new for another amount, and once the first one is done', () => {
    const keys = keyPerIntent();
    const first = keys.keyFor('deposit:500');
    expect(keys.keyFor('withdraw:500')).not.toBe(first);
    // Coming back to it later is a new intent.
    const second = keys.keyFor('deposit:500');
    expect(second).not.toBe(first);
    keys.done();
    expect(keys.keyFor('deposit:500')).not.toBe(second);
  });
});
