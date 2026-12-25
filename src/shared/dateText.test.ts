import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  formatDateShort,
  formatDateTimeShort,
  formatTimeShort,
} from './dateText';

describe('formatDateTimeShort', () => {
  it('writes day first, 24-hour, no seconds', () => {
    expect(formatDateTimeShort(new Date(2026, 11, 15, 2, 19, 23))).toBe(
      '15.12.2026, 02:19',
    );
    expect(formatDateTimeShort(new Date(2026, 0, 5, 14, 7))).toBe(
      '05.01.2026, 14:07',
    );
  });

  it("reads the till's own text and timestamps", () => {
    const at = new Date(2026, 11, 15, 23, 5);
    expect(formatDateTimeShort(at.toISOString())).toBe('15.12.2026, 23:05');
    expect(formatDateTimeShort(at.getTime())).toBe('15.12.2026, 23:05');
  });

  it('gives nothing for a missing or invalid date', () => {
    for (const value of [new Date('nope'), 'nope', '', null, undefined]) {
      expect(formatDateTimeShort(value)).toBe('');
      expect(formatDateShort(value)).toBe('');
      expect(formatTimeShort(value)).toBe('');
    }
  });
});

it('formatDateShort writes the day alone', () => {
  expect(formatDateShort(new Date(2026, 0, 5, 23, 59))).toBe('05.01.2026');
});

it('formatTimeShort writes the 24-hour time', () => {
  expect(formatTimeShort(new Date(2026, 0, 5, 0, 7))).toBe('00:07');
  expect(formatTimeShort(new Date(2026, 0, 5, 18, 30))).toBe('18:30');
});

/** The browser's format follows the computer, not the language on screen. */
it("no screen and no notice uses the computer's own date format", () => {
  const offenders: string[] = [];
  const root = join(__dirname, '..');
  for (const folder of ['renderer', 'main', 'shared']) {
    for (const file of readdirSync(join(root, folder), {
      recursive: true,
      encoding: 'utf8',
    })) {
      if (!/\.tsx?$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
      const source = readFileSync(join(root, folder, file), 'utf8');
      if (/toLocale(Date|Time)String\(|toLocaleString\(\)/.test(source)) {
        offenders.push(join(folder, file));
      }
    }
  }
  expect(offenders).toEqual([]);
});
