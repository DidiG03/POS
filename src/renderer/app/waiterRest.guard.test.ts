import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSplitSource } from '../testing/readSplitSource';

function read(rel: string): string {
  return readSplitSource(path.join(__dirname, rel));
}

/** A div, span, tr, or li with onClick and no keyboard path. */
function clickableNonButtons(src: string): string[] {
  const hits: string[] = [];
  const re = /<(div|span|tr|li)\b([^>]*)>/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(src))) {
    const attrs = match[2] ?? '';
    if (!/\bonClick\s*=/.test(attrs)) continue;
    if (/\brole\s*=/.test(attrs) || /\bonKeyDown\s*=/.test(attrs)) continue;
    hits.push(match[0].slice(0, 80));
  }
  return hits;
}

describe('remaining waiter screen fixes', () => {
  const order = read('pages/OrderPage.tsx');
  const tables = read('pages/TablesPage.tsx');
  const login = read('pages/LoginPage.tsx');
  const floor = read('components/FloorCanvas.tsx');
  const admin = read('AdminLayout.tsx');
  const css = readFileSync(path.join(__dirname, '../styles/index.css'), 'utf8');

  it('uses 44px controls unless the admin desktop asks for compact', () => {
    expect(css).toContain('--pos-control-h: 44px');
    expect(css).toContain("[data-density='compact']");
    expect(admin).toContain('data-density="compact"');
  });

  it('logs in from an on-screen pad and hides a stored pairing code', () => {
    expect(login).toContain('<PinPad');
    expect(login).toContain('!pairingCode.trim()');
    expect(login).toContain('STAFF_PIN_MAX_LENGTH');
  });

  it('keeps menu search out of the ticket render', () => {
    // The page component itself, not the parts it renders.
    const pageFile = readFileSync(
      path.join(__dirname, 'pages/OrderPage.tsx'),
      'utf8',
    );
    const page = pageFile.slice(
      pageFile.indexOf('export default function OrderPage'),
    );
    expect(page).not.toContain('const [query, setQuery]');
    expect(order).toContain('function OrderMenuBrowser');
  });

  it('opens the phone ticket, void, clear, and comments as sheets', () => {
    expect(order).toContain('ticketInSheet');
    expect(order).toContain('<TicketFrame');
    expect(order).toContain('clearConfirm && (\n        <Sheet');
    expect(order).toContain('voidTarget && selectedTable && (\n        <Sheet');
    expect(order).toContain('customCommentOpen && (\n        <Sheet');
  });

  it('shows a skeleton while the menu or floor has no cache', () => {
    expect(css).toContain('.pos-skeleton');
    expect(order).toContain('<Skeleton');
    expect(tables).toContain('<Skeleton');
  });

  it('does not put clicks on divs, spans, or rows', () => {
    expect(clickableNonButtons(order)).toEqual([]);
    expect(clickableNonButtons(tables)).toEqual([]);
    expect(clickableNonButtons(floor)).toEqual([]);
    expect(clickableNonButtons(login)).toEqual([]);
  });
});
