import { useCallback } from 'react';

import { toast } from '../../../../stores/toasts';

import { menuItemSoldByKg } from '@shared/menuItemKg';

import { haptic } from '../../../../utils/haptics';

import { MenuItemDTO, menuItemUnavailable } from '../orderMenu';

import type { TFunction } from 'i18next';

export type useAddMenuItemToSaleInput = {
  ticketSyncing: false;
  busyAction: 'send' | 'pay' | 'void' | 'request' | null;
  t: TFunction<'translation', undefined>;
  stockFitsOneMore: (sku: string) => boolean;
  setWeightModal: React.Dispatch<
    React.SetStateAction<{
      sku: string;
      name: string;
      unitPrice: number;
      vatRate: number;
    } | null>
  >;
  categoryNameById: Map<number, string>;
  setWeightInput: React.Dispatch<React.SetStateAction<string>>;
  setWeightUnit: React.Dispatch<React.SetStateAction<'kg' | 'g'>>;
  addItem: (input: {
    sku: string;
    name: string;
    unitPrice: number;
    vatRate?: number | undefined;
    qty?: number | undefined;
    station?: 'KITCHEN' | 'BAR' | 'DESSERT' | undefined;
    categoryId?: number | undefined;
    categoryName?: string | undefined;
    courseId?: string | null | undefined;
    seatId?: string | null | undefined;
  }) => void;
  addMode: 'default' | 'course' | 'seat';
  activeCourseId: string | null;
  activeSeatId: string | null;
  setMenuBarPulse: React.Dispatch<React.SetStateAction<number>>;
};

export function useAddMenuItemToSale({
  ticketSyncing,
  busyAction,
  t,
  stockFitsOneMore,
  setWeightModal,
  categoryNameById,
  setWeightInput,
  setWeightUnit,
  addItem,
  addMode,
  activeCourseId,
  activeSeatId,
  setMenuBarPulse,
}: useAddMenuItemToSaleInput) {
  return useCallback(
    (item: MenuItemDTO) => {
      if (ticketSyncing || busyAction != null) return;
      if (menuItemUnavailable(item)) {
        toast.warn(
          item.active
            ? t('order.outOfStockToast', { name: item.name })
            : t('order.unavailableToast', { name: item.name }),
        );
        return;
      }
      if (!menuItemSoldByKg(item) && !stockFitsOneMore(item.sku)) return;
      if (menuItemSoldByKg(item)) {
        setWeightModal({
          sku: item.sku,
          name: item.name,
          unitPrice: item.price,
          vatRate: item.vatRate,
          station: item.station,
          categoryId: item.categoryId,
          categoryName:
            categoryNameById.get(Number(item.categoryId)) || undefined,
        } as any);
        setWeightInput('');
        setWeightUnit('kg');
        return;
      }
      addItem({
        sku: item.sku,
        name: item.name,
        unitPrice: item.price,
        vatRate: item.vatRate,
        station: item.station,
        categoryId: item.categoryId,
        categoryName:
          categoryNameById.get(Number(item.categoryId)) || undefined,
        courseId:
          addMode === 'course' && item.station !== 'BAR'
            ? activeCourseId
            : null,
        seatId: addMode === 'seat' ? activeSeatId : null,
      } as any);
      haptic('light');
      setMenuBarPulse((n) => n + 1);
    },
    [
      addItem,
      addMode,
      activeCourseId,
      activeSeatId,
      busyAction,
      categoryNameById,
      stockFitsOneMore,
      t,
      ticketSyncing,
    ],
  );
}
