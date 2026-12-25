import { describe, expect, it, vi } from 'vitest';

vi.mock('../i18n/config', () => ({ default: { t: (key: string) => key } }));

import { errorMessage } from './errorMessage';

const show = (error: unknown) => errorMessage(error, 'Could not save');
const named = (name: string, message: string) =>
  Object.assign(new Error(message), { name });

describe('an error in words for the person at the screen', () => {
  it('says the till cannot be reached, not how the browser puts it', () => {
    for (const error of [
      new TypeError('Failed to fetch'),
      new TypeError('Load failed'),
      new Error('till_unreachable'),
    ]) {
      expect(show(error)).toBe('common.tillUnreachable');
    }
  });

  it('says to check first when the till may still be busy with it', () => {
    for (const error of [
      named('AbortError', 'signal is aborted without reason'),
      new Error('till_timeout'),
    ]) {
      expect(show(error)).toBe('common.tillTimeout');
    }
  });

  it("keeps the till's own words, without Electron's wrapping", () => {
    expect(show(new Error('Table is closed'))).toBe('Table is closed');
    expect(
      show(
        new Error(
          "Error invoking remote method 'reservations:create': Error: Table 4 is taken",
        ),
      ),
    ).toBe('Table 4 is taken');
  });

  it('falls back when there are no words at all', () => {
    for (const error of [null, undefined, {}, new Error('')]) {
      expect(show(error)).toBe('Could not save');
    }
  });
});
