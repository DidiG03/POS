import { describe, expect, it } from 'vitest';
import { printOutcome } from './printOutcome';

describe('printOutcome', () => {
  it('counts a slip as sent until the till says otherwise', () => {
    // The till window prints in the background and answers `true`.
    expect(printOutcome(true)).toBe('sent');
    expect(printOutcome(undefined)).toBe('sent');
    expect(printOutcome({ ok: true, printed: true, queued: false })).toBe(
      'sent',
    );
    expect(printOutcome({ ok: true, printPending: true })).toBe('sent');
  });

  it('tells a slip that waits for the printer from one nothing will print', () => {
    expect(printOutcome({ ok: true, printed: false, queued: true })).toBe(
      'later',
    );
    expect(printOutcome({ ok: true, printed: false, queued: false })).toBe(
      'never',
    );
  });

  it('trusts an older till, which retries but does not say so', () => {
    expect(printOutcome({ ok: true, printed: false })).toBe('later');
  });
});
