import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/** Waiter screens that M1 moves onto Modal, Sheet, and Button. */
const FILES = [
  'components/PaymentCheckout.tsx',
  'pages/OrderPage.tsx',
  'pages/TablesPage.tsx',
  'components/FloorCanvas.tsx',
];

const PALETTE =
  'slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black';

function buttonOpenTags(src: string): string[] {
  return src.match(/<button\b[\s\S]*?>/g) ?? [];
}

describe('waiter screens use the shared kit', () => {
  for (const rel of FILES) {
    const src = readFileSync(path.join(__dirname, rel), 'utf8');

    it(`${rel} builds overlays with Modal or Sheet`, () => {
      expect(src).not.toMatch(/fixed inset-0/);
      expect(src).not.toMatch(/className="pos-overlay"/);
    });

    it(`${rel} buttons do not paint raw palette backgrounds`, () => {
      const bad = buttonOpenTags(src).filter((tag) =>
        new RegExp(
          `(?:^|[\\s"'\`])(?:[\\w-]+:)*bg-(?:${PALETTE})(?:-\\d+)?(?:/\\d+)?`,
        ).test(tag),
      );
      expect(bad).toEqual([]);
    });
  }
});
