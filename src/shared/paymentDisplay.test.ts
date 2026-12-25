import { describe, it, expect } from 'vitest';
import {
  isLekCurrency,
  withCurrency,
  cashChangeDue,
  cashTenderSuggestions,
  convertPosAmount,
  dualTotalsFromSettings,
  eurTotalFromSettings,
  parseEurExchangeRate,
  splitEvenly,
  splitSharesText,
  formatMoney,
  toEurAtRate,
} from './paymentDisplay';

describe('parseEurExchangeRate', () => {
  it('accepts a positive fiscal rate', () => {
    expect(parseEurExchangeRate(100.5)).toBe(100.5);
    expect(parseEurExchangeRate('100.5')).toBe(100.5);
  });

  it('rejects missing or invalid rates', () => {
    expect(parseEurExchangeRate(null)).toBeNull();
    expect(parseEurExchangeRate(0)).toBeNull();
    expect(parseEurExchangeRate(-1)).toBeNull();
    expect(parseEurExchangeRate('abc')).toBeNull();
  });
});

describe('convertPosAmount', () => {
  it('converts ALL to EUR using Kursi EUR', () => {
    const r = convertPosAmount(4200, 'ALL', 100.5);
    expect(r.all).toBe(4200);
    expect(r.eur).toBe(41.79);
  });

  it('converts EUR to ALL using Kursi EUR', () => {
    const r = convertPosAmount(42, 'EUR', 100.5);
    expect(r.eur).toBe(42);
    expect(r.all).toBe(4221);
  });

  it('keeps EUR when the rate is missing', () => {
    expect(convertPosAmount(42, 'EUR', null)).toEqual({
      eur: 42,
      all: null,
    });
  });

  it('does not invent a rate for other currencies', () => {
    expect(convertPosAmount(100, 'USD', 100.5)).toEqual({
      eur: null,
      all: null,
    });
  });
});

describe('toEurAtRate', () => {
  it('quotes euros from a lek total', () => {
    expect(toEurAtRate(4200, 100.5)).toBe(41.79);
    expect(toEurAtRate(1400, 100.5)).toBe(13.93);
  });

  it('returns null without a rate', () => {
    expect(toEurAtRate(4200, null)).toBeNull();
  });
});

describe('eurTotalFromSettings', () => {
  it('converts ALL totals with Kursi EUR', () => {
    expect(
      eurTotalFromSettings(600, {
        currency: 'ALL',
        fiscal: { eurExchangeRate: 100.5 },
      }),
    ).toBe(5.97);
  });

  it('keeps EUR totals as euros', () => {
    expect(eurTotalFromSettings(42, { currency: 'EUR', fiscal: {} })).toBe(42);
  });
});

describe('dualTotalsFromSettings', () => {
  it('returns both LEK and EUR for an ALL total', () => {
    expect(
      dualTotalsFromSettings(600, {
        currency: 'ALL',
        fiscal: { eurExchangeRate: 100.5 },
      }),
    ).toEqual({ lek: 600, eur: 5.97 });
  });
});

describe('splitEvenly', () => {
  it('splits a round total equally', () => {
    expect(splitEvenly(4200, 3)).toEqual({
      guests: 3,
      perPerson: 1400,
      lastPerson: 1400,
    });
  });

  it('puts leftover cents on the last guest', () => {
    expect(splitEvenly(100, 3)).toEqual({
      guests: 3,
      perPerson: 33.33,
      lastPerson: 33.34,
    });
  });

  it('rejects invalid guest counts', () => {
    expect(splitEvenly(100, 0)).toBeNull();
    expect(splitEvenly(100, 1.9)).toEqual({
      guests: 1,
      perPerson: 100,
      lastPerson: 100,
    });
  });
});

describe('cashChangeDue', () => {
  it('returns remaining change', () => {
    expect(cashChangeDue(5000, 4200)).toBe(800);
    expect(cashChangeDue(4200, 4200)).toBe(0);
    expect(cashChangeDue(1000, 4200)).toBe(0);
  });
});

describe('cashTenderSuggestions', () => {
  it('offers lek bill amounts at or above due', () => {
    expect(cashTenderSuggestions(4200, 'ALL')).toEqual([4200, 4500, 5000]);
  });

  it('offers euro notes at or above due', () => {
    expect(cashTenderSuggestions(42, 'EUR')).toEqual([42, 45, 50, 60]);
  });
});

describe('withCurrency', () => {
  it('prefixes euro and other symbol currencies', () => {
    expect(withCurrency('12.50', 'EUR')).toBe('€12.50');
    expect(withCurrency('12', 'usd')).toBe('$12');
  });

  it('suffixes Lek and defaults an unset currency to euro', () => {
    expect(withCurrency('1,200', 'ALL')).toBe('1,200 L');
    expect(withCurrency('1,200', 'LEK')).toBe('1,200 L');
    expect(withCurrency('9', '')).toBe('€9');
    expect(withCurrency('9', null)).toBe('€9');
  });

  it('falls back to the ISO code for unknown currencies', () => {
    expect(withCurrency('9', 'SEK')).toBe('9 SEK');
  });
});

describe('isLekCurrency', () => {
  it('matches ALL and LEK only', () => {
    expect(isLekCurrency('all')).toBe(true);
    expect(isLekCurrency('LEK')).toBe(true);
    expect(isLekCurrency('EUR')).toBe(false);
    expect(isLekCurrency('')).toBe(false);
  });
});

describe('splitSharesText', () => {
  const eur = (n: number) => `€${n.toFixed(2)}`;
  it('shows shares that add up to the bill', () => {
    expect(splitSharesText(splitEvenly(14.25, 2)!, eur)).toBe('€7.13 + €7.12');
    expect(splitSharesText(splitEvenly(19.99, 4)!, eur)).toBe(
      '3 × €5.00 + €4.99',
    );
  });
  it('keeps the short form when the split is even', () => {
    expect(splitSharesText(splitEvenly(14, 2)!, eur)).toBe('2 × €7.00');
  });
});

describe('formatMoney (QA round 3)', () => {
  it('shows whole lek without cents and keeps euro decimals', () => {
    expect(formatMoney(18, 'EUR')).toBe('€18.00');
    expect(formatMoney(0, 'EUR')).toBe('€0.00');
    expect(formatMoney(31.5, 'EUR')).toBe('€31.50');
    expect(formatMoney(1200, 'ALL')).toBe('1,200 L');
    expect(formatMoney(1200.5, 'ALL')).toBe('1,200.50 L');
    expect(formatMoney(500, 'LEK')).toBe('500 L');
  });
});
