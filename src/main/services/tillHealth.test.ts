import { describe, expect, it } from 'vitest';
import en from '../../renderer/locales/en/translation.json';
import sq from '../../renderer/locales/sq/translation.json';
import { healthWarningsToNotify, tillHealthWarnings } from './tillHealth';

const now = Date.parse('2026-11-14T12:00:00Z');
const daysAgo = (n: number) => new Date(now - n * 86_400_000).toISOString();
const GB = 1024 ** 3;

describe('tillHealthWarnings', () => {
  it('says nothing when all is well', () => {
    expect(
      tillHealthWarnings({
        nowMs: now,
        freeBytes: 50 * GB,
        savedElsewhereAt: daysAgo(1),
        clockOffsetMs: 5_000,
      }),
    ).toEqual([]);
  });

  it('warns about a nearly full disk, more loudly when very full', () => {
    const w = tillHealthWarnings({
      nowMs: now,
      freeBytes: 1.5 * GB,
      savedElsewhereAt: daysAgo(1),
      clockOffsetMs: null,
    });
    expect(w).toMatchObject([{ kind: 'disk', level: 'warn' }]);
    expect(
      tillHealthWarnings({
        nowMs: now,
        freeBytes: 0.2 * GB,
        savedElsewhereAt: daysAgo(1),
        clockOffsetMs: null,
      })[0],
    ).toMatchObject({ kind: 'disk', level: 'danger' });
  });

  it('warns when no backup has left the till for a week, or ever', () => {
    expect(
      tillHealthWarnings({
        nowMs: now,
        freeBytes: null,
        savedElsewhereAt: daysAgo(9),
        clockOffsetMs: null,
      })[0].message,
    ).toContain('for 9 days');
    expect(
      tillHealthWarnings({
        nowMs: now,
        freeBytes: null,
        savedElsewhereAt: null,
        installedAt: daysAgo(30),
        clockOffsetMs: null,
      })[0].message,
    ).toContain('ever');
    // A till set up this week is not nagged yet.
    expect(
      tillHealthWarnings({
        nowMs: now,
        freeBytes: null,
        savedElsewhereAt: null,
        installedAt: daysAgo(2),
        clockOffsetMs: null,
      }),
    ).toEqual([]);
  });

  it('warns about a wrong clock', () => {
    expect(
      tillHealthWarnings({
        nowMs: now,
        freeBytes: null,
        savedElsewhereAt: daysAgo(1),
        clockOffsetMs: -5 * 60_000,
      })[0].message,
    ).toContain('5 minutes slow');
  });
});

it('can be shown in every language, with nothing left to fill in', () => {
  const warnings = [0.2, 1.5].flatMap((free, i) =>
    tillHealthWarnings({
      nowMs: now,
      freeBytes: free * GB,
      savedElsewhereAt: i ? daysAgo(9) : null,
      clockOffsetMs: (i ? -5 : 5) * 60_000,
      fiscalReviews: i + 1,
      olderClients: [{ version: '0.2.113', devices: i + 1 }],
    }),
  );
  expect(warnings).toHaveLength(10);
  for (const w of warnings) {
    const count = Number(w.messageParams?.count);
    const name = String(w.messageKey).replace('tillHealth.', '');
    for (const texts of [en.tillHealth, sq.tillHealth] as Array<
      Record<string, string>
    >) {
      const text =
        texts[name] ?? texts[`${name}_${count === 1 ? 'one' : 'other'}`];
      const filled = String(text).replace(/\{\{(\w+)\}\}/g, (_, param) =>
        String(w.messageParams?.[param]),
      );
      expect(filled).not.toMatch(/undefined/);
    }
  }
});

describe('healthWarningsToNotify', () => {
  it('sends each kind at most once a day', () => {
    const w = [
      { kind: 'disk' as const, level: 'warn' as const, message: 'x' },
      { kind: 'clock' as const, level: 'warn' as const, message: 'y' },
    ];
    expect(
      healthWarningsToNotify(
        w,
        { disk: new Date(now - 3_600_000).toISOString() },
        now,
      ).map((x) => x.kind),
    ).toEqual(['clock']);
  });
});

describe('fiscal reviews on the till-health banner', () => {
  it('warns while invoices wait for review, and not otherwise', () => {
    const base = {
      nowMs: Date.now(),
      freeBytes: null,
      savedElsewhereAt: new Date().toISOString(),
      clockOffsetMs: null,
    };
    expect(tillHealthWarnings({ ...base, fiscalReviews: 0 })).toEqual([]);
    const [w] = tillHealthWarnings({ ...base, fiscalReviews: 1 });
    expect(w).toMatchObject({ kind: 'fiscal', level: 'danger' });
    expect(w.message).toMatch(/1 sale has no tax invoice/);
  });
});
