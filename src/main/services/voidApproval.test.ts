import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  users: new Map<number, { role: string; active: boolean }>(),
  settings: {} as any,
  settingsFail: false,
  usersFail: false,
}));
vi.mock('@db/client', () => ({
  prisma: {
    user: {
      findUnique: async ({ where }: any) => {
        if (h.usersFail) throw new Error('database is locked');
        return h.users.get(where.id) ?? null;
      },
    },
  },
}));
vi.mock('./core', () => ({
  coreServices: {
    readSettings: async () => {
      if (h.settingsFail) throw new Error('unreadable');
      return h.settings;
    },
  },
}));

import { isAdminUser, voidIsApproved } from './voidApproval';

const ADMIN_ID = 1;
const WAITER_ID = 2;
const LEFT_ADMIN_ID = 3;

beforeEach(() => {
  h.users = new Map([
    [ADMIN_ID, { role: 'ADMIN', active: true }],
    [WAITER_ID, { role: 'WAITER', active: true }],
    [LEFT_ADMIN_ID, { role: 'ADMIN', active: false }],
  ]);
  h.settings = {};
  h.settingsFail = false;
  h.usersFail = false;
});

describe('isAdminUser', () => {
  it('reads the role from the staff table', async () => {
    expect(await isAdminUser(ADMIN_ID)).toBe(true);
    expect(await isAdminUser(WAITER_ID)).toBe(false);
    expect(await isAdminUser(99)).toBe(false);
    expect(await isAdminUser('abc')).toBe(false);
  });

  it('is false when the account cannot be read', async () => {
    h.usersFail = true;
    expect(await isAdminUser(ADMIN_ID)).toBe(false);
  });

  it('can ask for an active account', async () => {
    expect(await isAdminUser(LEFT_ADMIN_ID)).toBe(true);
    expect(await isAdminUser(LEFT_ADMIN_ID, { mustBeActive: true })).toBe(
      false,
    );
  });
});

describe('voidIsApproved', () => {
  const waiter = (over: Partial<Parameters<typeof voidIsApproved>[0]> = {}) =>
    voidIsApproved({
      actorIsAdmin: false,
      approvedByAdminId: null,
      approvalValid: false,
      ...over,
    });

  it('needs an approval by default', async () => {
    expect(await waiter()).toBe(false);
    expect(await waiter({ approvedByAdminId: ADMIN_ID })).toBe(false);
    expect(
      await waiter({ approvedByAdminId: ADMIN_ID, approvalValid: true }),
    ).toBe(true);
  });

  it('refuses an approval by someone who is not an active admin', async () => {
    for (const id of [WAITER_ID, LEFT_ADMIN_ID, 99, null]) {
      expect(await waiter({ approvedByAdminId: id, approvalValid: true })).toBe(
        false,
      );
    }
  });

  it('asks for none from an admin, or when the venue switched it off', async () => {
    expect(await waiter({ actorIsAdmin: true })).toBe(true);
    h.settings = {
      security: { approvals: { requireManagerPinForVoid: false } },
    };
    expect(await waiter()).toBe(true);
  });

  it('keeps asking when the settings cannot be read', async () => {
    h.settings = {
      security: { approvals: { requireManagerPinForVoid: false } },
    };
    h.settingsFail = true;
    expect(await waiter()).toBe(false);
  });
});
