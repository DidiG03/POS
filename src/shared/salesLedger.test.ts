import { describe, expect, it } from 'vitest';
import {
  cashChangeDue,
  isPaymentPayload,
  ledgerLinesFromPayload,
  normalizePaymentMethod,
  orderTypeFromArea,
  parsePaidAt,
  saleFiguresFromPayload,
  settledFigures,
  settledTotal,
} from './salesLedger';

const pizza = {
  name: 'Pizza',
  sku: 'P1',
  qty: 2,
  unitPrice: 600,
  vatRate: 0.2,
};

describe('isPaymentPayload', () => {
  it('accepts PAYMENT kind', () => {
    expect(isPaymentPayload({ meta: { kind: 'PAYMENT' } })).toBe(true);
    expect(isPaymentPayload({ meta: { kind: 'payment' } })).toBe(true);
  });

  it('rejects kitchen slips', () => {
    expect(isPaymentPayload({ meta: { kind: 'ORDER' } })).toBe(false);
    expect(isPaymentPayload({})).toBe(false);
  });
});

describe('normalizePaymentMethod', () => {
  it('keeps cash and card', () => {
    expect(normalizePaymentMethod('cash')).toBe('CASH');
    expect(normalizePaymentMethod('CARD')).toBe('CARD');
  });

  it('maps unknown methods to MIXED', () => {
    expect(normalizePaymentMethod('GIFT_CARD')).toBe('MIXED');
    expect(normalizePaymentMethod('')).toBe('MIXED');
  });
});

describe('orderTypeFromArea', () => {
  it('treats the store counter as takeaway', () => {
    expect(orderTypeFromArea('Store')).toBe('TAKEAWAY');
    expect(orderTypeFromArea('Sallon')).toBe('DINE_IN');
  });
});

describe('settledTotal', () => {
  const items = [{ name: 'Pizza', qty: 1, unitPrice: 1200, vatRate: 0.2 }];

  it('prefers the stored total over line math', () => {
    expect(settledTotal({ total: 1140, discountAmount: 60 }, items)).toBe(1140);
  });

  it('is the dishes when the row stored no total', () => {
    expect(settledTotal({ total: null }, items)).toBe(1200);
    expect(
      settledTotal({ serviceChargeAmount: 120, discountAmount: 20 }, items),
    ).toBe(1300);
  });

  it('is nothing for a bill on the house', () => {
    expect(settledTotal({ total: 0, discountAmount: 1200 }, items)).toBe(0);
  });
});

describe('settledFigures', () => {
  const items = [{ name: 'Pizza', qty: 1, unitPrice: 1200, vatRate: 0.2 }];
  const on = { vatEnabled: true, defaultVatRate: 0.2 };

  it('keeps the split stored with the sale', () => {
    expect(
      settledFigures({ subtotal: 900, vatAmount: 180, total: 1080 }, items, on),
    ).toEqual({ net: 900, vat: 180, total: 1080 });
  });

  it('works out the VAT of what was paid, not of the full price', () => {
    expect(
      settledFigures({ total: 1080, discountAmount: 120 }, items, on),
    ).toEqual({ net: 900, vat: 180, total: 1080 });
  });

  it('has no VAT on a bill on the house, or with VAT off', () => {
    expect(
      settledFigures({ total: 0, discountAmount: 1200 }, items, on),
    ).toEqual({ net: 0, vat: 0, total: 0 });
    expect(
      settledFigures({ subtotal: 900, vatAmount: 180, total: 1080 }, items, {
        vatEnabled: false,
      }),
    ).toEqual({ net: 1080, vat: 0, total: 1080 });
  });
});

describe('saleFiguresFromPayload', () => {
  it('uses host totalAfter when present', () => {
    const figs = saleFiguresFromPayload(
      {
        items: [pizza],
        meta: {
          kind: 'PAYMENT',
          method: 'CASH',
          totalAfter: 1140,
          discountAmount: 60,
          serviceChargeAmount: 0,
        },
      },
      { fiscal: { enabled: true }, defaultVatRate: 0.2 },
    );
    expect(figs.method).toBe('CASH');
    expect(figs.total).toBe(1140);
    expect(figs.discountAmount).toBe(60);
    expect(figs.vatEnabled).toBe(true);
    // VAT on the 1140 charged, as the fiscal invoice files it.
    expect(figs.subtotal).toBe(950);
    expect(figs.vat).toBe(190);
  });

  it('adds service charge VAT to the bands it was shared across', () => {
    const figs = saleFiguresFromPayload(
      {
        items: [
          { name: 'Wine', qty: 1, unitPrice: 120, vatRate: 0.2 },
          { name: 'Room', qty: 1, unitPrice: 106, vatRate: 0.06 },
        ],
        meta: { kind: 'PAYMENT', totalAfter: 248.6, serviceChargeAmount: 22.6 },
      },
      { fiscal: { enabled: true }, defaultVatRate: 0.2 },
    );
    expect(figs.vat).toBe(28.6);
    expect(figs.subtotal).toBe(220);
    expect(figs.subtotal + figs.vat).toBeCloseTo(figs.total, 2);
  });

  it('turns VAT off when fiskalizimi is disabled even if meta says otherwise', () => {
    const figs = saleFiguresFromPayload(
      {
        items: [pizza],
        meta: { kind: 'PAYMENT', vatEnabled: true },
      },
      { fiscal: { enabled: false } },
    );
    expect(figs.vatEnabled).toBe(false);
    expect(figs.total).toBe(1200);
    expect(figs.vat).toBe(0);
    expect(figs.subtotal).toBe(1200);
  });

  it('falls back to line math when totalAfter is missing', () => {
    const figs = saleFiguresFromPayload(
      {
        items: [pizza],
        meta: { kind: 'PAYMENT' },
      },
      { fiscal: { enabled: false } },
    );
    expect(figs.total).toBe(1200);
    expect(figs.vat).toBe(0);
    expect(figs.subtotal).toBe(1200);
  });
});

describe('ledgerLinesFromPayload', () => {
  it('drops voided and empty qty lines', () => {
    const lines = ledgerLinesFromPayload({
      items: [
        pizza,
        { ...pizza, voided: true },
        { name: 'Skip', qty: 0, unitPrice: 1 },
      ],
    });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.name).toBe('Pizza');
  });
});

describe('parsePaidAt / cashChangeDue', () => {
  it('parses ISO paidAt', () => {
    const d = parsePaidAt('2026-09-05T20:00:00.000Z');
    expect(d.toISOString()).toBe('2026-09-05T20:00:00.000Z');
  });

  it('computes cash change', () => {
    expect(cashChangeDue(2000, 1140)).toBe(860);
    expect(cashChangeDue(500, 1140)).toBe(0);
  });
});

describe('ledger net + VAT', () => {
  it('always adds up to the total charged', async () => {
    const { saleFiguresFromPayload } = await import('./salesLedger');
    // Example from the cross-check: rounding net and VAT apart was 2953.18.
    const items = [
      { unitPrice: 494, qty: 1.907, vatRate: 0.2 },
      { unitPrice: 1959, qty: 0.941, vatRate: 0.06 },
    ];
    for (const totalAfter of [0.15, 2953.17, 2684.7, 1111.5]) {
      const f = saleFiguresFromPayload(
        { items, meta: { kind: 'PAYMENT', totalAfter, vatEnabled: true } },
        { defaultVatRate: 0.2, fiscal: { enabled: true } },
      );
      expect(Math.round((f.subtotal + f.vat) * 100)).toBe(
        Math.round(totalAfter * 100),
      );
    }
  });
});
