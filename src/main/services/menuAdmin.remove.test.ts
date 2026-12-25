import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  categories: new Map<number, boolean>(),
  items: new Map<number, { categoryId: number; active: boolean }>(),
  itemsLocked: false,
}));
vi.mock('./license', () => ({ storePlanBlocksTables: () => false }));
vi.mock('@db/client', () => {
  const db = {
    category: {
      updateMany: async ({ where, data }: any) => {
        if (h.categories.has(where.id)) h.categories.set(where.id, data.active);
      },
    },
    menuItem: {
      updateMany: async ({ where, data }: any) => {
        if (h.itemsLocked) throw new Error('database is locked');
        for (const [id, item] of h.items) {
          if (id === where.id || item.categoryId === where.categoryId) {
            item.active = data.active;
          }
        }
      },
    },
    $transaction: async (fn: any) => {
      const before = new Map(h.categories);
      try {
        return await fn(db);
      } catch (e) {
        h.categories = before;
        throw e;
      }
    },
  };
  return { prisma: db };
});

import { removeMenuCategory, removeMenuItem } from './menuAdmin';

beforeEach(() => {
  h.itemsLocked = false;
  h.categories = new Map([
    [1, true],
    [2, true],
  ]);
  h.items = new Map([
    [10, { categoryId: 1, active: true }],
    [11, { categoryId: 1, active: true }],
    [20, { categoryId: 2, active: true }],
  ]);
});

const onSale = () => [...h.items].filter(([, i]) => i.active).map(([id]) => id);

describe('taking things off the menu', () => {
  it('removes one item, or a category with its items', async () => {
    await removeMenuItem(10);
    expect(onSale()).toEqual([11, 20]);
    await removeMenuCategory(1);
    expect(onSale()).toEqual([20]);
    expect(h.categories.get(1)).toBe(false);
    expect(h.categories.get(2)).toBe(true);
  });

  it('does not mind one that is already gone', async () => {
    await expect(removeMenuItem(999)).resolves.toBeUndefined();
    await expect(removeMenuCategory(999)).resolves.toBeUndefined();
  });

  it('says so when the ledger could not be written, and removes nothing', async () => {
    h.itemsLocked = true;
    await expect(removeMenuItem(10)).rejects.toThrow('database is locked');
    await expect(removeMenuCategory(1)).rejects.toThrow('database is locked');
    expect(h.categories.get(1)).toBe(true);
    expect(onSale()).toEqual([10, 11, 20]);
  });
});
