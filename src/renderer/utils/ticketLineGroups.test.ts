import { describe, expect, it } from 'vitest';
import type { TicketLine } from '../stores/ticket';
import { groupTicketLines } from './ticketLineGroups';

const line = (id: string, over: Partial<TicketLine> = {}): TicketLine => ({
  id,
  sku: 'FOK',
  name: 'Fokace',
  unitPrice: 200,
  vatRate: 0.2,
  qty: 1,
  ...over,
});

describe('groupTicketLines', () => {
  it('folds the same sent dish into one row where it first appeared', () => {
    const out = groupTicketLines([
      line('a', { sku: 'MAR', name: 'Margarita', unitPrice: 500 }),
      line('b'),
      line('c'),
      line('d'),
    ]);
    expect(out.map((e) => e.kind)).toEqual(['line', 'group']);
    const g = out[1];
    expect(g.kind === 'group' && g.lines.map((l) => l.id)).toEqual([
      'b',
      'c',
      'd',
    ]);
  });

  it('keeps unsent, noted, voided, paid, queued and other-seat lines apart', () => {
    const out = groupTicketLines([
      line('a'),
      line('b', { staged: true }),
      line('c', { note: 'pa djathë' }),
      line('d', { voided: true }),
      line('e', { paid: true }),
      line('f', { pending: true }),
      line('g', { seatId: 's2' }),
      line('h', { unitPrice: 250 }),
    ]);
    expect(out.every((e) => e.kind === 'line')).toBe(true);
    expect(out).toHaveLength(8);
  });

  it('leaves a lone line as it is', () => {
    expect(groupTicketLines([line('a')])).toEqual([
      { kind: 'line', line: line('a') },
    ]);
  });
});
