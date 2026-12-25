import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { clockOutForceAllowed, withShiftLock } from './shiftClock';

describe('withShiftLock', () => {
  it('runs one clock action per person at a time', async () => {
    const open: number[] = [];
    const clockIn = () =>
      withShiftLock(7, async () => {
        // Check-then-create, the way the handlers do it.
        const already = open.length > 0;
        await new Promise((r) => setTimeout(r, 5));
        if (!already) open.push(7);
      });
    await Promise.all([clockIn(), clockIn(), clockIn()]);
    expect(open).toEqual([7]);
  });

  it('is awaited by the routes, so a failure still gets an answer', () => {
    // `return withLock(…)` leaves the route's `catch` before the lock fails:
    // the phone waited for a reply that never came.
    const api = fs.readFileSync(path.join(__dirname, '../api.ts'), 'utf8');
    expect(api).toMatch(/return await withShiftLock\(/);
    expect(api.match(/return with\w*Lock\(/g)).toBeNull();
  });
});

describe('clockOutForceAllowed', () => {
  it('lets only a manager skip the open-tables check', () => {
    expect(clockOutForceAllowed(true, 'ADMIN')).toBe(true);
    expect(clockOutForceAllowed(true, 'WAITER')).toBe(false);
    expect(clockOutForceAllowed(true, undefined)).toBe(false);
    expect(clockOutForceAllowed('true', 'ADMIN')).toBe(false);
    expect(clockOutForceAllowed(false, 'ADMIN')).toBe(false);
  });
});
