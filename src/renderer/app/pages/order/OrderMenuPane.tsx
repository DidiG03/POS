import type { FavouritesState } from '../../../stores/favourites';
import { type TicketLine } from '../../../stores/ticket';

import { IconChevronLeft, IconChevronRight } from '../../../components/icons';

import { categoryAccent, menuTileStyle } from '@shared/menuTileColor';
import { CategoryGlyph } from '../../../components/CategoryGlyph';
import { resolveCategoryIcon } from '@shared/categoryIcon';

import {
  MenuItemDTO,
  MenuCategoryDTO,
  FALLBACK_TILE_BG,
  FAVOURITES_CAT_ID,
  COMMENTS_CAT_ID,
  COMMENT_TILE_BG,
  COMMENT_CUSTOM_BTN_BG,
  FAVOURITES_TILE_BG,
  MenuItemTile,
  OrderMenuBrowser,
  MenuLayout,
  catGridPadCount,
  writeMenuLayout,
} from './orderMenu';

import type { TFunction } from 'i18next';
import type { SelectedTable } from '../../../../shared/stores/orderContext';
import type { JSX } from 'react';
import type { PosUiTheme } from '../../../../shared/uiTheme';
import type { UserDTO } from '../../../../shared/ipc';

export type OrderMenuPaneProps = {
  showMenuPane: boolean;
  ticketLoaded: boolean;
  categories: MenuCategoryDTO[];
  t: TFunction<'translation', undefined>;
  hasTables: boolean;
  selectedTable: SelectedTable | null;
  columnMenu: boolean;
  menuLayout: MenuLayout;
  setMenuLayout: React.Dispatch<React.SetStateAction<MenuLayout>>;
  menuLevel: 'categories' | 'items';
  setSelectedCatId: React.Dispatch<React.SetStateAction<number | null>>;
  setMenuLevel: React.Dispatch<React.SetStateAction<'categories' | 'items'>>;
  selectedCatId: number | null;
  selected: any;
  commentPresets: string[];
  customCommentButtons: string[];
  catGridWide: boolean;
  itemGridMid: boolean;
  renderCategoryCard: (card: {
    key: number;
    active: boolean;
    color: string;
    icon:
      | 'utensils'
      | 'utensils-crossed'
      | 'chef-hat'
      | 'cooking-pot'
      | 'hand-platter'
      | 'coffee'
      | 'cup-soda'
      | 'glass-water'
      | 'wine'
      | 'beer'
      | 'martini'
      | 'bottle-wine'
      | 'milk'
      | 'soup'
      | 'salad'
      | 'leafy-green'
      | 'pizza'
      | 'sandwich'
      | 'hamburger'
      | 'beef'
      | 'drumstick'
      | 'fish'
      | 'shrimp'
      | 'egg-fried'
      | 'egg'
      | 'croissant'
      | 'wheat'
      | 'cake'
      | 'cake-slice'
      | 'cookie'
      | 'donut'
      | 'ice-cream-cone'
      | 'ice-cream-bowl'
      | 'candy'
      | 'lollipop'
      | 'popsicle'
      | 'popcorn'
      | 'apple'
      | 'banana'
      | 'cherry'
      | 'citrus'
      | 'grape'
      | 'carrot'
      | 'nut'
      | 'flame'
      | 'shopping-bag'
      | 'shopping-basket'
      | 'store'
      | 'package'
      | 'baby'
      | 'flower-2'
      | 'heart'
      | 'message-square';
    name: string;
    count: number;
    onClick: () => void;
  }) => JSX.Element;
  favouriteCount: number;
  uiTheme: PosUiTheme;
  ticketSyncing: false;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  appendOrderComment: (phrase: string) => void;
  setCustomCommentInput: React.Dispatch<React.SetStateAction<string>>;
  setCustomCommentOpen: React.Dispatch<React.SetStateAction<boolean>>;
  fav: FavouritesState;
  user: UserDTO | null;
  categoryColorById: Map<number, string | null>;
  qtyBySku: Map<string, number>;
  removeOneOfSku: (sku: string) => void;
  twoPane: boolean;
  menuTileLabels: {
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
  addMenuItemToSale: (item: MenuItemDTO) => void;
  toggleFavSku: (sku: string) => void;
  formatMoney: (n: number) => string;
  activeLines: TicketLine[];
  menuBarPulse: number;
  setMobilePane: React.Dispatch<React.SetStateAction<'menu' | 'ticket'>>;
  totals: { subtotal: number; vat: number; total: number };
  /** Unsent items this waiter may send: not a store cart, not a colleague's table. */
  canSendHere: boolean;
  connectionOk: true;
  billUnknown: boolean;
  sendTicket: () => Promise<void>;
};

export function OrderMenuPane({
  showMenuPane,
  ticketLoaded,
  categories,
  t,
  hasTables,
  selectedTable,
  columnMenu,
  menuLayout,
  setMenuLayout,
  menuLevel,
  setSelectedCatId,
  setMenuLevel,
  selectedCatId,
  selected,
  commentPresets,
  customCommentButtons,
  catGridWide,
  itemGridMid,
  renderCategoryCard,
  favouriteCount,
  uiTheme,
  ticketSyncing,
  busyAction,
  appendOrderComment,
  setCustomCommentInput,
  setCustomCommentOpen,
  fav,
  user,
  categoryColorById,
  qtyBySku,
  removeOneOfSku,
  twoPane,
  menuTileLabels,
  addMenuItemToSale,
  toggleFavSku,
  formatMoney,
  activeLines,
  menuBarPulse,
  setMobilePane,
  totals,
  canSendHere,
  connectionOk,
  billUnknown,
  sendTicket,
}: OrderMenuPaneProps) {
  return (
    <>
      {showMenuPane ? (
        <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          {!ticketLoaded && categories.length > 0 ? (
            <p
              className="mb-2 shrink-0 text-xs text-[color:var(--pos-fg-muted)]"
              aria-live="polite"
            >
              {t('order.loadingTicket')}
            </p>
          ) : null}
          <OrderMenuBrowser
            placeholder={
              hasTables
                ? selectedTable?.label
                  ? t('order.searchMenu', { label: selectedTable.label })
                  : t('order.searchMenuPlain')
                : t('order.searchProductsScan')
            }
            columnMenu={columnMenu}
            onToggleLayout={() => {
              const next = menuLayout === 'grid' ? 'column' : 'grid';
              writeMenuLayout(next);
              setMenuLayout(next);
            }}
          >
            {(query, setQuery) => {
              const searching = query.trim().length > 0;
              const showItemPane = searching || menuLevel === 'items';
              const openCategory = (id: number) => {
                setQuery('');
                setSelectedCatId(id);
                setMenuLevel('items');
              };
              const leaveItems = () => {
                if (query.trim()) {
                  setQuery('');
                  return;
                }
                setMenuLevel('categories');
              };
              const showingComments =
                !query.trim() && hasTables && selectedCatId === COMMENTS_CAT_ID;
              const filteredItems = searching
                ? categories
                    .flatMap((c) => c.items)
                    .filter(
                      (i) =>
                        i.name
                          .toLowerCase()
                          .includes(query.trim().toLowerCase()) ||
                        i.sku
                          .toLowerCase()
                          .includes(query.trim().toLowerCase()),
                    )
                : selected
                  ? selected.items
                  : categories.flatMap((c) => c.items);
              const itemTileCount = showingComments
                ? commentPresets.length + customCommentButtons.length + 1
                : filteredItems.length;
              const itemCols = columnMenu
                ? catGridWide
                  ? 3
                  : itemGridMid
                    ? 2
                    : 1
                : catGridWide
                  ? 3
                  : 2;
              const itemPad = catGridPadCount(itemTileCount, itemCols);
              return (
                <>
                  {showItemPane ? (
                    <>
                      <div className="mb-3 flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          className="pos-ticket-iconbtn"
                          onClick={leaveItems}
                          aria-label={
                            searching
                              ? t('order.clearSearch')
                              : t('order.backToCategories')
                          }
                          title={
                            searching
                              ? t('order.clearSearch')
                              : t('order.backToCategories')
                          }
                        >
                          <IconChevronLeft />
                        </button>
                        {catGridWide && !searching ? (
                          // Tablet: switch category in place instead of
                          // going back to the grid for every change.
                          <div
                            className="pos-menu-chiprow"
                            role="tablist"
                            aria-label={t('order.categories')}
                          >
                            {[
                              {
                                id: FAVOURITES_CAT_ID,
                                name: t('order.favourites'),
                                icon: 'heart' as const,
                                color: FAVOURITES_TILE_BG,
                              },
                              ...(hasTables
                                ? [
                                    {
                                      id: COMMENTS_CAT_ID,
                                      name: t('order.comments'),
                                      icon: 'message-square' as const,
                                      color: COMMENT_TILE_BG,
                                    },
                                  ]
                                : []),
                              ...categories.map((c) => ({
                                id: c.id,
                                name: c.name,
                                icon: resolveCategoryIcon(c.icon, c.name),
                                color: c.color || FALLBACK_TILE_BG,
                              })),
                            ].map((chip) => {
                              const active = selectedCatId === chip.id;
                              const accent = categoryAccent(
                                chip.color,
                                uiTheme,
                              );
                              return (
                                <button
                                  key={chip.id}
                                  type="button"
                                  role="tab"
                                  aria-selected={active}
                                  className={`pos-menu-chip ${active ? 'pos-menu-chip--active' : ''}`}
                                  style={
                                    accent
                                      ? ({
                                          '--cat-accent': accent,
                                        } as React.CSSProperties)
                                      : undefined
                                  }
                                  ref={(el) => {
                                    if (active && el) {
                                      el.scrollIntoView({
                                        block: 'nearest',
                                        inline: 'nearest',
                                      });
                                    }
                                  }}
                                  onClick={() => openCategory(chip.id)}
                                >
                                  <CategoryGlyph
                                    id={chip.icon}
                                    className="pos-menu-chip-icon"
                                  />
                                  <span className="truncate">{chip.name}</span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="min-w-0 flex-1 truncate text-md font-semibold leading-tight">
                            {searching
                              ? t('order.searchResults')
                              : String(selected?.name || '')}
                          </div>
                        )}
                      </div>
                      {searching &&
                      !showingComments &&
                      filteredItems.length === 0 ? (
                        <p className="mb-2 shrink-0 text-sm text-[color:var(--pos-fg-muted)]">
                          {t('order.searchEmpty')}
                        </p>
                      ) : null}
                    </>
                  ) : null}
                  <div
                    className={
                      showItemPane
                        ? columnMenu
                          ? 'grid min-h-0 min-w-0 flex-1 grid-cols-1 content-start gap-2 overflow-x-hidden overflow-y-auto overscroll-x-none overscroll-y-contain touch-pan-y auto-rows-[5.5rem] min-[380px]:grid-cols-2 sm:grid-cols-3'
                          : 'grid min-h-0 min-w-0 flex-1 grid-cols-2 content-start gap-2 overflow-x-hidden overflow-y-auto overscroll-y-contain auto-rows-[5.5rem] sm:grid-cols-3'
                        : columnMenu
                          ? 'pos-menu-cat-list'
                          : 'pos-menu-cats-grid pos-menu-cats-grid--fill'
                    }
                  >
                    {showItemPane ? null : (
                      <>
                        {renderCategoryCard({
                          key: FAVOURITES_CAT_ID,
                          active: false,
                          color: FAVOURITES_TILE_BG,
                          icon: 'heart',
                          name: t('order.favourites'),
                          count: favouriteCount,
                          onClick: () => openCategory(FAVOURITES_CAT_ID),
                        })}
                        {hasTables
                          ? renderCategoryCard({
                              key: COMMENTS_CAT_ID,
                              active: false,
                              color: COMMENT_TILE_BG,
                              icon: 'message-square',
                              name: t('order.comments'),
                              count:
                                commentPresets.length +
                                customCommentButtons.length,
                              onClick: () => openCategory(COMMENTS_CAT_ID),
                            })
                          : null}
                        {categories.map((c) =>
                          renderCategoryCard({
                            key: c.id,
                            active: false,
                            color: c.color || FALLBACK_TILE_BG,
                            icon: resolveCategoryIcon(c.icon, c.name),
                            name: c.name,
                            count: c.items.length,
                            onClick: () => openCategory(c.id),
                          }),
                        )}
                      </>
                    )}
                    {showItemPane ? (
                      <>
                        {!query.trim() &&
                        hasTables &&
                        selectedCatId === COMMENTS_CAT_ID ? (
                          <>
                            {[...commentPresets, ...customCommentButtons].map(
                              (phrase) => (
                                <button
                                  key={phrase}
                                  type="button"
                                  className="pos-menu-tile cursor-pointer"
                                  style={menuTileStyle(null, uiTheme)}
                                  disabled={ticketSyncing || busyAction != null}
                                  onClick={() => appendOrderComment(phrase)}
                                >
                                  <div className="font-medium leading-snug">
                                    {phrase}
                                  </div>
                                </button>
                              ),
                            )}
                            <button
                              type="button"
                              className="pos-menu-tile cursor-pointer font-medium leading-snug"
                              style={{
                                backgroundColor: COMMENT_CUSTOM_BTN_BG,
                                color: '#ffffff',
                              }}
                              disabled={ticketSyncing || busyAction != null}
                              onClick={() => {
                                setCustomCommentInput('');
                                setCustomCommentOpen(true);
                              }}
                            >
                              {t('order.writeComment')}
                            </button>
                          </>
                        ) : null}
                        {(!query.trim() && selectedCatId === COMMENTS_CAT_ID
                          ? []
                          : filteredItems
                        ).map((i: MenuItemDTO) => (
                          <MenuItemTile
                            key={i.id}
                            item={i}
                            isFav={fav.isFav(user?.id || null, i.sku)}
                            locked={ticketSyncing || busyAction != null}
                            uiTheme={uiTheme}
                            categoryColor={categoryColorById.get(
                              Number(i.categoryId),
                            )}
                            qty={qtyBySku.get(i.sku) || 0}
                            showQtyBubble={!twoPane}
                            labels={menuTileLabels}
                            onAdd={addMenuItemToSale}
                            onToggleFav={toggleFavSku}
                            onRemoveOne={removeOneOfSku}
                            formatPrice={formatMoney}
                          />
                        ))}
                        {Array.from({ length: itemPad }, (_, i) => (
                          <div
                            key={`item-pad-${i}`}
                            className="pos-menu-tile pos-menu-tile--pad"
                            aria-hidden
                          />
                        ))}
                      </>
                    ) : null}
                  </div>
                </>
              );
            }}
          </OrderMenuBrowser>
          {!twoPane && activeLines.length > 0 ? (
            <div
              key={menuBarPulse}
              className={`pos-menu-sendbar${
                menuBarPulse ? ' pos-menu-sendbar--pulse' : ''
              }`}
            >
              {/* The way to the ticket, so it reads as a button: count,
                  whose ticket, total and an arrow. Filled when there is
                  nothing to send, since it is then the only action. */}
              <button
                type="button"
                className={`pos-menu-sendbar-summary${
                  canSendHere ? '' : ' pos-menu-sendbar-summary--solo'
                }`}
                onClick={() => setMobilePane('ticket')}
                aria-label={t('order.menuSendBar', {
                  count: activeLines.length,
                  total: formatMoney(Number(totals.total || 0)),
                })}
              >
                <span className="pos-menu-sendbar-count" aria-hidden>
                  {activeLines.length > 99 ? '99+' : activeLines.length}
                </span>
                {/* Beside Send there is room for the count and total only. */}
                <span
                  className={`min-w-0 flex-1 truncate ${
                    canSendHere ? 'max-[479px]:hidden' : ''
                  }`}
                  aria-hidden
                >
                  {hasTables
                    ? selectedTable?.label
                      ? `${t('order.ticket')} · ${selectedTable.label}`
                      : t('order.ticket')
                    : t('order.cart')}
                </span>
                <span className="ml-auto shrink-0 tabular-nums" aria-hidden>
                  {formatMoney(Number(totals.total || 0))}
                </span>
                <IconChevronRight className="size-4 shrink-0 opacity-70" />
              </button>
              {canSendHere ? (
                <button
                  type="button"
                  data-haptic="medium"
                  className="pos-menu-sendbar-send"
                  disabled={
                    busyAction != null ||
                    !connectionOk ||
                    ticketSyncing ||
                    billUnknown
                  }
                  onClick={() => void sendTicket()}
                >
                  {busyAction === 'send'
                    ? t('order.sendingOrder')
                    : t('order.sendOrder')}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
