import { describe, expect, it } from 'vitest';
import { padForLength, padMessages } from './longLocale';

describe('long pseudo-locale', () => {
  it('pads a label by about 40 percent', () => {
    const source = 'Pjatë kryesore';
    const padded = padForLength(source);
    expect(padded.length).toBeGreaterThanOrEqual(
      Math.ceil(source.length * 1.4),
    );
  });

  it('pads nested translation trees and leaves counts alone', () => {
    const padded = padMessages({
      order: { send: 'Dërgo' },
      n: 2,
    }) as { order: { send: string }; n: number };
    expect(padded.order.send.length).toBeGreaterThan('Dërgo'.length);
    expect(padded.n).toBe(2);
  });
});
