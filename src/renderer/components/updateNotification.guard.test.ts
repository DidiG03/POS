import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The update card is a solid green or blue. Two shades became one token
 * there, and Install, Download and the error text took the card's colour.
 */
describe('update window colours', () => {
  const lines = readFileSync(
    join(__dirname, 'UpdateNotification.tsx'),
    'utf8',
  ).split('\n');
  const onCard = lines.filter((l) => !l.includes('pos-toast-anchor'));

  it('gives nothing on a card a status or brand fill', () => {
    expect(
      onCard.filter((l) => /\bbg-(?:success|accent|danger)\b/.test(l)),
    ).toEqual([]);
  });
});
