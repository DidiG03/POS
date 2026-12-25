import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const sitting = vi.hoisted(() => ({ current: null as any }));
vi.mock('./tableSession', () => ({
  findLatestTicketLogForCurrentSession: async () => sitting.current,
}));
vi.mock('@db/client', () => ({ prisma: {} }));
const venue = vi.hoisted(() => ({ settings: {} as any }));
vi.mock('./core', () => ({
  coreServices: { readSettings: async () => venue.settings },
}));

import { receiptFigures } from '@shared/receiptFigures';
import {
  billSlipLines,
  billSlipMeta,
  checkBillSlip,
  slipKindOf,
} from './billSlip';

const bill = [
  { lineId: 'a', name: 'Espresso', qty: 2, unitPrice: 1.5, seatId: 's1' },
  { lineId: 'b', name: 'Water', qty: 1, unitPrice: 2, seatId: 's2' },
  { lineId: 'c', name: 'Cake', qty: 1, unitPrice: 4, voided: true },
  { lineId: 'd', name: 'Tea', qty: 1, unitPrice: 3, paid: true },
];

describe('slipKindOf', () => {
  it('treats no kind as a bill', () => {
    expect(slipKindOf(undefined)).toBe('TICKET');
    expect(slipKindOf({ kind: 'order' })).toBe('ORDER');
  });
});

describe('billSlipLines', () => {
  it('prints the unpaid bill, never what the device sent', () => {
    const out = billSlipLines(
      bill as any,
      [{ name: 'Lobster', qty: 1, unitPrice: 0.01 }],
      null,
    );
    expect(out.map((l) => l.name)).toEqual(['Espresso', 'Water']);
  });

  it('prints one seat when asked', () => {
    expect(billSlipLines(bill as any, [], 's2').map((l) => l.name)).toEqual([
      'Water',
    ]);
  });

  it('prints the lines the device named, as the till has them', () => {
    const out = billSlipLines(
      bill as any,
      [{ lineId: 'a', name: 'Espresso', qty: 9, unitPrice: 0.1 }],
      null,
    );
    expect(out).toEqual([bill[0]]);
    // Naming a line the bill does not have falls back to the whole bill.
    expect(
      billSlipLines(bill as any, [{ lineId: 'zz', name: 'X' }], null),
    ).toHaveLength(2);
  });
});

describe('billSlipMeta', () => {
  const lines = billSlipLines(bill as any, [], null);
  const printed = (meta: unknown) =>
    receiptFigures(lines, meta as any, { vatEnabled: true, defaultVatRate: 0 });

  it('takes no amount from the device', () => {
    for (const asked of [
      // The floor's "Print bill" sends a total of 0, and 0 was printed.
      { kind: 'RECEIPT', total: 0, totalAfter: 0, totalBefore: 0 },
      { totalAfter: 900, discountType: 'AMOUNT', discountAmount: 3 },
      { serviceChargeAmount: 50, serviceChargeMode: 'AMOUNT' },
      { hidePrices: true, fiscalNivf: 'made up', method: 'CASH' },
      null,
    ]) {
      const meta = billSlipMeta(asked, lines);
      expect(meta).toEqual({ kind: 'TICKET', totalAfter: 5 });
      expect(printed(meta)).toMatchObject({
        total: 5,
        service: 0,
        discount: 0,
      });
    }
  });

  it('keeps who asked and whose seat it is', () => {
    expect(
      billSlipMeta({ userId: 7, seatLabel: 'Seat 2' }, lines),
    ).toMatchObject({ userId: 7, seatLabel: 'Seat 2' });
  });

  it('shows the service charge the payment will add', () => {
    const percent = billSlipMeta(null, lines, {
      enabled: true,
      mode: 'PERCENT',
      value: 10,
    });
    expect(percent).toMatchObject({
      serviceChargeAmount: 0.5,
      serviceChargeMode: 'PERCENT',
      serviceChargeValue: 10,
      totalAfter: 5.5,
    });
    expect(printed(percent)).toMatchObject({ service: 0.5, total: 5.5 });
    expect(
      billSlipMeta(null, lines, { enabled: true, mode: 'AMOUNT', value: 2 }),
    ).toMatchObject({ serviceChargeAmount: 2, totalAfter: 7 });
    expect(
      billSlipMeta(null, lines, { enabled: false, mode: 'AMOUNT', value: 2 }),
    ).toEqual({ kind: 'TICKET', totalAfter: 5 });
  });
});

describe('checkBillSlip', () => {
  it('refuses a kind the till does not know', async () => {
    const r = await checkBillSlip({
      area: 'A',
      tableLabel: '1',
      meta: { kind: 'INVOICE' },
      items: [],
    });
    expect(r).toMatchObject({ kind: 'refuse', code: 'UNKNOWN_SLIP_KIND' });
  });

  it('leaves kitchen slips and payments to their own checks', async () => {
    for (const kind of ['ORDER', 'PAYMENT']) {
      expect(
        await checkBillSlip({
          area: 'A',
          tableLabel: '1',
          meta: { kind },
          items: [],
        }),
      ).toEqual({ kind: 'not-bill' });
    }
  });

  it('builds an open-table RECEIPT from the bill, like any bill', async () => {
    sitting.current = {
      id: 1,
      itemsJson: [{ name: 'Beer', qty: 2, unitPrice: 3 }],
    } as any;
    const r = await checkBillSlip({
      area: 'A',
      tableLabel: '1',
      meta: { kind: 'RECEIPT' },
      items: [{ name: 'Lobster', qty: 1, unitPrice: 0.01 }],
    });
    expect(r).toMatchObject({ kind: 'print', amount: 6 });
  });

  it('prints every bill as a bill, so none can pass for a receipt', async () => {
    // The floor and Reports ask for `RECEIPT`, a seat's bill for no kind.
    // Printed under those, it lacked "BILL - NOT A FISCAL RECEIPT".
    sitting.current = { id: 1, itemsJson: bill } as any;
    for (const meta of [{ kind: 'RECEIPT' }, { seatLabel: 'Seat 2' }, null]) {
      const r = await checkBillSlip({
        area: 'A',
        tableLabel: '1',
        meta,
        items: [],
      });
      expect(r).toMatchObject({ kind: 'print', meta: { kind: 'TICKET' } });
    }
    // Both ways in (the till's window and phones) print what was checked.
    for (const file of ['../index.ts', '../api.ts']) {
      const source = readFileSync(join(__dirname, file), 'utf8');
      expect(source, file).toMatch(/meta(: | = )bill\.meta/);
    }
  });

  it('refuses a bill for a table with nothing on it', async () => {
    sitting.current = null;
    const r = await checkBillSlip({
      area: 'A',
      tableLabel: '1',
      meta: {},
      items: [{ name: 'Lobster', qty: 1, unitPrice: 100 }],
    });
    expect(r).toMatchObject({ kind: 'refuse', code: 'NOTHING_TO_BILL' });
  });

  it('builds the bill from the till', async () => {
    sitting.current = { id: 5, itemsJson: bill };
    const r = await checkBillSlip({
      area: 'A',
      tableLabel: '1',
      meta: {},
      items: [{ name: 'Lobster', qty: 1, unitPrice: 100 }],
    });
    expect(r.kind).toBe('print');
    if (r.kind === 'print') {
      expect(r.items.map((l) => l.name)).toEqual(['Espresso', 'Water']);
      expect(r.amount).toBe(5);
    }
  });

  it('charges on paper what the venue will charge', async () => {
    sitting.current = { id: 5, itemsJson: bill };
    venue.settings = {
      preferences: {
        serviceCharge: { enabled: true, mode: 'PERCENT', value: 10 },
      },
    };
    const r = await checkBillSlip({
      area: 'A',
      tableLabel: '1',
      meta: { totalAfter: 1 },
      items: [],
    });
    venue.settings = {};
    expect(r).toMatchObject({ amount: 5.5, meta: { totalAfter: 5.5 } });
  });
});
