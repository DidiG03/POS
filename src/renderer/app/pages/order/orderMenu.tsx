import { memo, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconAlert,
  IconGrid,
  IconHeart,
  IconList,
  IconMinus,
  IconPlus,
  IconSearch,
} from '../../../components/icons';
import { FALLBACK_MENU_TILE_BG, menuTileStyle } from '@shared/menuTileColor';
import type { PosUiTheme } from '@shared/uiTheme';

export type MenuItemDTO = {
  id: number;
  name: string;
  sku: string;
  price: number;
  vatRate: number;
  active: boolean;
  categoryId: number;
  station?: 'KITCHEN' | 'BAR' | 'DESSERT';
  isKg?: boolean;
  stockLevel?: 'OK' | 'LOW' | 'OUT';
  stockRemaining?: number | null;
};

export type MenuCategoryDTO = {
  id: number;
  name: string;
  sortOrder: number;
  active: boolean;
  // Hex string set in Admin → Menu, e.g. "#10b981". Falls back to a
  // neutral slate background when the admin hasn't picked one yet.
  color?: string | null;
  icon?: string | null;
  items: MenuItemDTO[];
};

export const FALLBACK_TILE_BG = FALLBACK_MENU_TILE_BG;

export const FAVOURITES_CAT_ID = -1;

export const COMMENTS_CAT_ID = -2;

export const COMMENT_TILE_BG = '#3d4d63';

export const COMMENT_CUSTOM_BTN_BG = '#2563eb';

export const FAVOURITES_TILE_BG = '#db2777';

export function mergeNoteFragment(existing: string, fragment: string): string {
  const base = String(existing || '').trim();
  const text = String(fragment || '').trim();
  if (!text) return base;
  if (!base) return text;
  const parts = base.split(/[,;]\s*/).map((p) => p.trim().toLowerCase());
  if (parts.includes(text.toLowerCase())) return base;
  return `${base}, ${text}`;
}

export function lineAcceptsComment(
  line: { voided?: boolean; staged?: boolean },
  ticketOpen: boolean,
  requestOnly: boolean,
): boolean {
  if (line.voided) return false;
  const dimmed = ticketOpen && !line.staged;
  if (dimmed && !(requestOnly && line.staged)) return false;
  return true;
}

export function menuItemUnavailable(item: MenuItemDTO): boolean {
  if (!item.active) return true;
  if (item.stockLevel === 'OUT') return true;
  if (
    item.stockLevel === 'LOW' &&
    item.stockRemaining != null &&
    item.stockRemaining <= 0
  )
    return true;
  return false;
}

export function menuItemLowStock(item: MenuItemDTO): boolean {
  if (!item.active || item.stockLevel !== 'LOW') return false;
  if (item.stockRemaining != null && item.stockRemaining <= 0) return false;
  return true;
}

export const MenuItemTile = memo(function MenuItemTile({
  item,
  isFav,
  locked,
  uiTheme,
  categoryColor,
  qty = 0,
  showQtyBubble = false,
  labels,
  onAdd,
  onToggleFav,
  onRemoveOne,
  formatPrice,
}: {
  item: MenuItemDTO;
  /** The page's money formatter: two decimals and the venue currency. */
  formatPrice: (n: number) => string;
  isFav: boolean;
  locked: boolean;
  uiTheme: PosUiTheme;
  categoryColor: string | null | undefined;
  qty?: number;
  showQtyBubble?: boolean;
  labels: {
    inactive: string;
    out: string;
    soldOutBadge: string;
    inactiveBadge: string;
    unavailable: string;
    lowTitle: string;
    lowAria: string;
    remaining: (count: number) => string;
    favAdd: string;
    favRemove: string;
    removeOne: string;
  };
  onAdd: (item: MenuItemDTO) => void;
  onToggleFav: (sku: string) => void;
  /** One fewer of this item on the unsent ticket. */
  onRemoveOne?: (sku: string) => void;
}) {
  const isDisabled = menuItemUnavailable(item);
  const isLow = menuItemLowStock(item);
  const stockRem =
    item.stockRemaining != null && Number.isFinite(Number(item.stockRemaining))
      ? Math.max(0, Math.floor(Number(item.stockRemaining)))
      : null;
  const tileStyle = menuTileStyle(categoryColor || null, uiTheme);
  const unavailableTitle = !item.active
    ? labels.inactive
    : item.stockLevel === 'OUT'
      ? labels.out
      : undefined;
  const qtyShown =
    showQtyBubble && qty > 0 ? (qty > 99 ? '99+' : String(qty)) : null;
  return (
    <div className="relative min-h-0 h-full">
      {qtyShown ? (
        <span key={qtyShown} className="pos-menu-qty" aria-hidden>
          {qtyShown}
        </span>
      ) : null}
      {qtyShown && onRemoveOne ? (
        // Beside the count: take one back without opening the ticket.
        <button
          type="button"
          className="pos-menu-minus !min-h-0 !min-w-0 !h-[1.45rem] !w-[1.45rem]"
          data-haptic="light"
          disabled={locked}
          aria-label={`${labels.removeOne} ${item.name}`}
          title={labels.removeOne}
          onClick={(e) => {
            e.stopPropagation();
            if (!locked) onRemoveOne(item.sku);
          }}
        >
          <IconMinus className="size-3.5" />
        </button>
      ) : null}
      <button
        type="button"
        className={`pos-menu-tile ${
          isDisabled ? 'pos-menu-tile--disabled' : 'cursor-pointer'
        }`}
        style={isDisabled ? undefined : tileStyle}
        // Out-of-stock tiles stay tappable so the tap can say why nothing
        // was added; `onAdd` refuses them.
        disabled={locked}
        aria-disabled={isDisabled || undefined}
        title={
          isDisabled
            ? unavailableTitle
            : isLow
              ? stockRem != null
                ? `${labels.lowTitle} (${labels.remaining(stockRem)})`
                : labels.lowTitle
              : item.name
        }
        aria-label={
          isDisabled
            ? `${item.name}, ${unavailableTitle ?? labels.unavailable}`
            : [
                item.name,
                qtyShown ? `×${qtyShown}` : null,
                isLow
                  ? stockRem != null
                    ? `${labels.lowAria}, ${labels.remaining(stockRem)}`
                    : labels.lowAria
                  : null,
              ]
                .filter(Boolean)
                .join(', ')
        }
        onClick={() => {
          if (locked) return;
          onAdd(item);
        }}
      >
        {/* shrink-0: line-clamp's overflow lets a flex child collapse to
            nothing, which hid the name on short low-stock tiles. */}
        <div
          className={`shrink-0 line-clamp-2 font-medium pr-7 leading-snug ${
            isDisabled ? 'line-through' : ''
          }`}
        >
          {item.name}
        </div>
        <div className="mt-auto flex min-w-0 items-baseline justify-between gap-1.5 pt-1">
          <div className="shrink-0 text-sm font-semibold tabular-nums">
            {formatPrice(Number(item.price))}
          </div>
          {isDisabled ? (
            // Spelled out: a dimmed, struck-through tile alone did not say
            // why it could not be ordered.
            <span className="truncate rounded bg-danger-soft px-1.5 text-2xs font-semibold uppercase tracking-wide text-danger">
              {item.active ? labels.soldOutBadge : labels.inactiveBadge}
            </span>
          ) : isLow ? (
            <div
              className={`flex min-w-0 items-center gap-1 truncate text-2xs font-semibold tabular-nums ${'text-warning'}`}
            >
              <IconAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
              {stockRem != null ? (
                <span className="truncate">{labels.remaining(stockRem)}</span>
              ) : null}
            </div>
          ) : !qtyShown ? (
            // Says "tap to add"; the quantity bubble takes its place once
            // the item is on the ticket.
            <span className="pos-menu-add" aria-hidden>
              <IconPlus className="size-3.5" />
            </span>
          ) : null}
        </div>
      </button>
      <button
        type="button"
        className={`pos-menu-fav absolute top-1.5 right-1.5 z-10 ${
          isFav ? 'pos-menu-fav--on' : ''
        }`}
        onClick={(e) => {
          e.stopPropagation();
          onToggleFav(item.sku);
        }}
        title={isFav ? labels.favRemove : labels.favAdd}
        aria-label={isFav ? labels.favRemove : labels.favAdd}
        aria-pressed={isFav}
      >
        <IconHeart className={`size-3.5 ${isFav ? 'fill-current' : ''}`} />
      </button>
    </div>
  );
});

/** Persists waiter-created quick comment buttons across page reloads. */
export const CUSTOM_COMMENT_BUTTONS_KEY = 'pos_custom_comment_buttons_v1';

export function loadCustomCommentButtons(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(CUSTOM_COMMENT_BUTTONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string[]> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (Array.isArray(value)) {
        const phrases = value.filter(
          (v): v is string => typeof v === 'string' && v.trim() !== '',
        );
        if (phrases.length) out[key] = phrases;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export const MENU_LAYOUT_KEY = 'pos.order.menuLayout';

export const MENU_CAT_GRID_WIDE = '(min-width: 640px)';

export const MENU_ITEM_GRID_MID = '(min-width: 380px)';

/** Guest count starts at the table's seats when the floor layout knows them. */
export let clearOrderMenuQuery: ((q: string) => void) | null = null;

export function setOrderMenuQuery(q: string) {
  clearOrderMenuQuery?.(q);
}

export function OrderMenuBrowser({
  placeholder,
  columnMenu,
  onToggleLayout,
  children,
}: {
  placeholder: string;
  columnMenu: boolean;
  onToggleLayout: () => void;
  children: (query: string, setQuery: (q: string) => void) => ReactNode;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  useEffect(() => {
    clearOrderMenuQuery = setQuery;
    return () => {
      if (clearOrderMenuQuery === setQuery) clearOrderMenuQuery = null;
    };
  }, []);
  return (
    <>
      <div className="relative mb-3 w-full shrink-0">
        <span className="pointer-events-none absolute left-3 top-1/2 z-[1] -translate-y-1/2 text-[color:var(--pos-fg-muted)]">
          <IconSearch />
        </span>
        <input
          placeholder={placeholder}
          className="pos-input pos-menu-search w-full"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          type="button"
          className="pos-menu-search-layout"
          onClick={onToggleLayout}
          title={
            columnMenu ? t('order.menuViewGrid') : t('order.menuViewColumn')
          }
          aria-label={
            columnMenu ? t('order.menuViewGrid') : t('order.menuViewColumn')
          }
          aria-pressed={columnMenu}
        >
          {columnMenu ? <IconGrid /> : <IconList />}
        </button>
      </div>
      {children(query, setQuery)}
    </>
  );
}

export type MenuLayout = 'grid' | 'column';

export function catGridPadCount(tileCount: number, cols: number): number {
  if (cols < 2 || tileCount < 1) return 0;
  const rem = tileCount % cols;
  return rem === 0 ? 0 : cols - rem;
}

export function readMenuLayout(): MenuLayout {
  try {
    return localStorage.getItem(MENU_LAYOUT_KEY) === 'column'
      ? 'column'
      : 'grid';
  } catch {
    return 'grid';
  }
}

export function writeMenuLayout(layout: MenuLayout) {
  try {
    localStorage.setItem(MENU_LAYOUT_KEY, layout);
  } catch {
    // ignore quota / private-mode failures
  }
}
