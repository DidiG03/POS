import { useEffect } from 'react';

import { toast } from '../../../../stores/toasts';

import {
  MenuItemDTO,
  MenuCategoryDTO,
  menuItemUnavailable,
  setOrderMenuQuery,
} from '../orderMenu';

import type { TFunction } from 'i18next';

export type useBarcodeScannerInput = {
  hasTables: boolean;
  showPayment: boolean;
  showCovers: boolean;
  showTransfer: boolean;
  weightModal: {
    sku: string;
    name: string;
    unitPrice: number;
    vatRate: number;
  } | null;
  customCommentOpen: boolean;
  ticketSyncing: false;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  categories: MenuCategoryDTO[];
  t: TFunction<'translation', undefined>;
  addMenuItemToSale: (item: MenuItemDTO) => void;
};

export function useBarcodeScanner({
  hasTables,
  showPayment,
  showCovers,
  showTransfer,
  weightModal,
  customCommentOpen,
  ticketSyncing,
  busyAction,
  categories,
  t,
  addMenuItemToSale,
}: useBarcodeScannerInput) {
  return useEffect(() => {
    if (hasTables) return;
    let cancelled = false;
    let onKeyDown: ((e: KeyboardEvent) => void) | undefined;
    void import('@shared/barcodeScan').then(
      ({ createHidBarcodeBuffer, findItemByProductCode }) => {
        if (cancelled) return;
        const buffer = createHidBarcodeBuffer();
        onKeyDown = (e: KeyboardEvent) => {
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          if (
            showPayment ||
            showCovers ||
            showTransfer ||
            weightModal ||
            customCommentOpen
          ) {
            return;
          }
          if (ticketSyncing || busyAction != null) return;
          const target = e.target as HTMLElement | null;
          const tag = String(target?.tagName || '').toUpperCase();
          if (tag === 'TEXTAREA' || target?.isContentEditable) return;

          const result = buffer.push(e.key, performance.now());
          if (result.swallow) {
            e.preventDefault();
            e.stopPropagation();
          }
          if (!result.commit) return;
          setOrderMenuQuery('');
          const items = categories.flatMap((c) => c.items || []);
          const item = findItemByProductCode(items, result.commit);
          if (!item) {
            toast.error(t('order.barcodeUnknown'));
            return;
          }
          if (menuItemUnavailable(item)) {
            toast.error(t('order.barcodeUnavailable', { name: item.name }));
            return;
          }
          addMenuItemToSale(item);
        };
        window.addEventListener('keydown', onKeyDown, true);
        if (cancelled) {
          window.removeEventListener('keydown', onKeyDown, true);
        }
      },
    );
    return () => {
      cancelled = true;
      if (onKeyDown) window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [
    addMenuItemToSale,
    busyAction,
    categories,
    customCommentOpen,
    hasTables,
    showCovers,
    showPayment,
    showTransfer,
    t,
    ticketSyncing,
    weightModal,
  ]);
}
