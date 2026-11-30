import { normalizeProductCode } from '@shared/barcodeScan';
import { menuMoneyInput } from './menuNumberInput';

/** Fields a menu search can match. Prices are the amounts shown on the row. */
export type MenuSearchFields = {
  name: string;
  sku?: string | null;
  price?: number | null;
  vatRate?: number | null;
  costPrice?: number | null;
  stockRemaining?: number | null;
  isKg?: boolean;
  categoryName?: string | null;
};

function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** VAT as the percent printed on the row ("20"), or null when it is unset. */
function shownVat(rate: unknown): string | null {
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0) return null;
  return String(n > 1 ? Math.round(n) : Math.round(n * 100));
}

function shownAmount(amount: number): string {
  return String(Math.round(Number(amount) || 0));
}

/** The same thousands separator the menu row prints (1500 → "1,500"). */
function groupedAmount(amount: number): string {
  return shownAmount(amount).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * A typed amount compared with the number on the row.
 * "60" matches 600, "1,500" matches 1500, and "1,50" matches 2 — a dot is a
 * decimal point, the same way the price field reads it.
 */
function amountMatches(amount: number, query: string): boolean {
  const compact = query.replace(/\s|%/g, '');
  if (!compact || !/^[\d.,]+$/.test(compact)) return false;
  const shown = shownAmount(amount);
  if (/^\d+$/.test(compact) && shown.includes(compact)) return true;
  if (groupedAmount(amount).includes(compact)) return true;
  return shown === shownAmount(menuMoneyInput(compact));
}

function exactAmount(query: string): string | null {
  const compact = query.replace(/\s|%/g, '');
  if (!compact || !/^[\d.,]+$/.test(compact)) return null;
  if (/^\d+$/.test(compact)) return compact;
  return shownAmount(menuMoneyInput(compact));
}

/** True when `rawQuery` matches this item's name, barcode, price, or related fields. */
export function menuItemMatchesQuery(
  item: MenuSearchFields,
  rawQuery: string,
): boolean {
  const query = fold(rawQuery.trim());
  if (!query) return true;

  const text = [item.name, item.categoryName || '', item.sku || '']
    .map((part) => fold(String(part)))
    .join('\n');
  if (text.includes(query)) return true;

  const codeQuery = normalizeProductCode(rawQuery);
  const code = normalizeProductCode(String(item.sku || ''));
  if (codeQuery && code.includes(codeQuery)) return true;

  if (amountMatches(Number(item.price), query)) return true;
  if (item.costPrice != null && amountMatches(Number(item.costPrice), query)) {
    return true;
  }
  const exact = exactAmount(query);
  if (exact) {
    const vat = shownVat(item.vatRate);
    if (vat && exact === vat) return true;
    if (item.stockRemaining != null) {
      const left = String(Math.max(0, Math.floor(Number(item.stockRemaining))));
      if (exact === left) return true;
    }
  }

  if (item.isKg && (query === 'kg' || query === 'kilo')) return true;
  return false;
}
