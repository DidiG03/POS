import { type KdsStation } from '@shared/kdsStations';

export type MenuItem = {
  id: number;
  name: string;
  sku: string;
  price: number;
  vatRate: number;
  active: boolean;
  categoryId: number;
  isKg?: boolean;
  station?: 'KITCHEN' | 'BAR' | 'DESSERT';
  stockLevel?: 'OK' | 'LOW' | 'OUT';
  stockRemaining?: number | null;
  costPrice?: number | null;
  costBreakdown?: { id: string; label: string; amount: number }[] | null;
};

export type MenuCategory = {
  id: number;
  name: string;
  sortOrder: number;
  active: boolean;
  color?: string | null;
  icon?: string | null;
  kdsStation?: KdsStation | null;
  items: MenuItem[];
};
