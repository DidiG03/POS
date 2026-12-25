import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSplitSource } from '../testing/readSplitSource';

function read(rel: string): string {
  return readSplitSource(path.join(__dirname, rel));
}

describe('waiter order screen', () => {
  const order = read('pages/OrderPage.tsx');
  const pay = read('components/PaymentCheckout.tsx');
  const css = readFileSync(path.join(__dirname, '../styles/index.css'), 'utf8');

  it('keeps Send on the phone menu', () => {
    expect(order).toContain('pos-menu-sendbar');
    expect(order).toContain("t('order.menuSendBar'");
  });

  it('asks for guests in a bottom sheet, prefilled from the table', () => {
    expect(order).toContain('<Sheet');
    expect(order).toContain('peekLayout');
    expect(order).not.toContain("setCoversValue('1')");
  });

  it('puts cash received ahead of the tip', () => {
    const cash = pay.indexOf('<CashChangeCalculator');
    const tip = pay.indexOf('data-testid="tip-section"');
    expect(cash).toBeGreaterThan(0);
    expect(cash).toBeLessThan(tip);
  });

  it('gives the tablet ticket a floor width and stacks its footer', () => {
    expect(css).toContain('minmax(18rem, min(24rem, 40%))');
    expect(css).toContain(
      '.pos-order-layout .pos-ticket-actions > .pos-ticket-tool',
    );
  });
});
