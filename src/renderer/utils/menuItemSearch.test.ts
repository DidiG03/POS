import { describe, expect, it } from 'vitest';
import { menuItemMatchesQuery, type MenuSearchFields } from './menuItemSearch';

const salad: MenuSearchFields = {
  name: 'Sallatë cezar',
  sku: '5901234123457',
  price: 600,
  vatRate: 0.2,
  costPrice: 180,
  stockRemaining: 8,
  categoryName: 'Sallata',
};

describe('menuItemMatchesQuery', () => {
  it('matches everything when the query is empty', () => {
    expect(menuItemMatchesQuery(salad, '  ')).toBe(true);
  });

  it('matches a name, ignoring case and accents', () => {
    expect(menuItemMatchesQuery(salad, 'cezar')).toBe(true);
    expect(menuItemMatchesQuery(salad, 'SALLATE')).toBe(true);
  });

  it('matches a barcode with or without spaces and dashes', () => {
    expect(menuItemMatchesQuery(salad, '5901234123457')).toBe(true);
    expect(menuItemMatchesQuery(salad, '5901-2341-2345-7')).toBe(true);
    expect(menuItemMatchesQuery(salad, '234123')).toBe(true);
  });

  it('matches the price shown on the row', () => {
    expect(menuItemMatchesQuery(salad, '600')).toBe(true);
    expect(menuItemMatchesQuery(salad, '60')).toBe(true);
    expect(menuItemMatchesQuery({ ...salad, price: 1500 }, '1,500')).toBe(true);
    expect(menuItemMatchesQuery({ ...salad, price: 1500 }, '1.500')).toBe(
      false,
    );
  });

  it('matches the cost, an exact VAT percent, and the quantity left', () => {
    expect(menuItemMatchesQuery(salad, '180')).toBe(true);
    expect(menuItemMatchesQuery(salad, '20%')).toBe(true);
    expect(menuItemMatchesQuery(salad, '8')).toBe(true);
    expect(
      menuItemMatchesQuery(
        {
          ...salad,
          sku: '590',
          price: 300,
          costPrice: 100,
          stockRemaining: 4,
        },
        '2',
      ),
    ).toBe(false);
  });

  it('matches the category name and items sold by kg', () => {
    expect(menuItemMatchesQuery(salad, 'sallata')).toBe(true);
    expect(
      menuItemMatchesQuery({ ...salad, name: 'Mish', isKg: true }, 'kg'),
    ).toBe(true);
  });

  it('rejects a query that matches nothing', () => {
    expect(menuItemMatchesQuery(salad, 'pizza')).toBe(false);
  });
});
