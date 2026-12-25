/**
 * Whether a void has the manager approval the venue asks for. One rule for
 * the till (`index.ts`) and the phones (`api.ts`), which each kept their
 * own copy of it.
 *
 * An admin's id on its own proves nothing: every active admin is on the
 * login screen. The caller checks the approval token that a manager's PIN
 * issued and passes the answer in `approvalValid`; without it a waiter
 * could void their own items and name a manager who never saw the bill.
 */
import { prisma } from '@db/client';
import { coreServices } from './core';

/**
 * True when the staff table says this user is an admin. An account that
 * cannot be read is not one, so its voids need an approval.
 */
export async function isAdminUser(
  userId: unknown,
  opts: { mustBeActive?: boolean } = {},
): Promise<boolean> {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) return false;
  const user = await prisma.user
    .findUnique({ where: { id }, select: { role: true, active: true } })
    .catch(() => null);
  if (!user || (opts.mustBeActive && user.active === false)) return false;
  return String(user.role || '').toUpperCase() === 'ADMIN';
}

export async function voidIsApproved(input: {
  actorIsAdmin: boolean;
  approvedByAdminId: unknown;
  approvalValid: boolean;
}): Promise<boolean> {
  if (input.actorIsAdmin) return true;
  // Settings that cannot be read leave the approval on.
  const settings: any = await coreServices.readSettings().catch(() => null);
  if (settings?.security?.approvals?.requireManagerPinForVoid === false) {
    return true;
  }
  if (!input.approvalValid) return false;
  return isAdminUser(input.approvedByAdminId, { mustBeActive: true });
}
