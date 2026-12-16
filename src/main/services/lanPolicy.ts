/**
 * Authorization policy for the LAN HTTP API.
 *
 * This is the counterpart to `ipcPolicy.ts`, for the surface that tablets,
 * phones and kitchen displays actually use. The API already authenticates —
 * there is a global bearer-token gate with a public allow-list — but until now
 * it only *authorised* on the routes that happened to remember to check
 * `auth.role`. Four privileged routes had no check at all, so any logged-in
 * waiter on a tablet could read business-wide revenue through
 * `/admin/sales-trends` or rewrite printer and fiscal configuration through
 * `/settings/update`.
 *
 * Every route is listed here as `METHOD path`. `lanPolicy.test.ts` extracts the
 * routes from `api.ts` and fails if the two disagree in either direction, so a
 * new route cannot ship without an access decision.
 *
 * The existing role checks inside individual handlers are left in place. They
 * are finer-grained than this table can be — most are "you may only read your
 * own tickets unless you are an admin" — and this gate runs before them.
 */

import { isFirstAdminLanBootstrap } from './createUserAuth';

/** Reachable without a token. Kept in step with `publicPaths` in `api.ts`. */
export type LanAccess = 'public' | 'session' | readonly string[];

export interface LanRoutePolicy {
  allow: LanAccess;
  /** Why a route is public, when that isn't self-evident. */
  note?: string;
  /**
   * Only from the till's own machine, whatever the session. For the few
   * actions that replace or remove the whole ledger, or the app itself:
   * someone has to be at the till to do them.
   */
  tillOnly?: true;
}

export { TILL_ONLY, TILL_ONLY_MESSAGE } from '@shared/tillOnly';

import { KDS_STAFF_ROLES } from './kdsPermissions';

const ADMIN = ['ADMIN'] as const;
const POS = ['ADMIN', 'CASHIER', 'WAITER'] as const;
const POS_AND_HOST = ['ADMIN', 'CASHIER', 'WAITER', 'HOST'] as const;
const HOST = ['ADMIN', 'HOST'] as const;

export const LAN_ROUTE_POLICIES: Readonly<Record<string, LanRoutePolicy>> = {
  // ------------------------------------------------------- pre-auth surface
  // These are handled before the token gate; listed so the table describes the
  // whole API rather than just the part this check governs.
  'POST /pairing/verify': {
    allow: 'public',
    note: 'the pairing gate itself',
  },
  'POST /auth/login': { allow: 'public', note: 'issues the token' },
  'GET /auth/users': {
    allow: 'public',
    note: 'staff picker; needs a paired device, a session or the till (lanPreAuth.ts)',
  },
  'POST /auth/user-fiscal': {
    allow: 'public',
    note: 'per-waiter fiskalizimi switch (hold your name in the POS header); needs a paired device, a session or the till, plus that waiter PIN (waiterFiscal.ts)',
  },
  'GET /events': {
    allow: 'session',
    note: 'SSE stream; verifies its own token',
  },
  'GET /events/login': {
    allow: 'public',
    note: 'staff-picker live updates; needs a paired device, a session or the till',
  },

  // -------------------------------------------------------- boot-time reads
  'GET /settings': {
    allow: 'public',
    note: 'without a session only the sign-in subset (lanPreAuth.ts); credentials always redacted',
  },
  'GET /offline/status': { allow: 'public' },
  'GET /billing/status': {
    allow: 'public',
    note: 'AppLayout polls this after login; payload has no credentials',
  },
  'GET /shifts/open': {
    allow: 'public',
    note: 'login screen marks who is already clocked in',
  },
  'GET /menu/categories': {
    allow: 'public',
    note: 'kitchen displays render item names without logging in',
  },
  'POST /menu/create-category': { allow: ADMIN },
  'POST /menu/update-category': { allow: ADMIN },
  'POST /menu/delete-category': { allow: ADMIN },
  'POST /menu/create-item': { allow: ADMIN },
  'POST /menu/update-item': { allow: ADMIN },
  'POST /menu/delete-item': { allow: ADMIN },

  // ------------------------------------------------------------------- kds
  // Kitchen displays have no PIN screen. They pair once with the till's
  // pairing code (`POST /kds/pair`) and send the device token it returns;
  // the api.ts token gate turns that into the `KDS` role. Kitchen staff
  // signed in on a phone use their own session.
  'POST /kds/pair': {
    allow: 'public',
    note: 'the kitchen pairing gate itself',
  },
  'GET /kds/tickets': { allow: 'session' },
  'GET /kds/ticket-detail': { allow: 'session' },
  'GET /kds/cooker-mode': { allow: 'session' },
  'GET /kds/enabled-stations': { allow: 'session' },
  'GET /kds/debug': {
    allow: 'public',
    note: 'till discovery probe: app id and name only; counts need a session or paired display',
  },
  // Kitchen and bar staff or a paired display; not waiters (QA round 6,
  // #8). Clear Done also needs a manager (`kdsPermissions.ts`).
  'POST /kds/bump': { allow: KDS_STAFF_ROLES },
  'POST /kds/bump-item': { allow: KDS_STAFF_ROLES },
  'POST /kds/recall': { allow: KDS_STAFF_ROLES },
  'POST /kds/clear-done': { allow: KDS_STAFF_ROLES },
  'GET /kds/action-log': { allow: ADMIN },
  'POST /kds/cooker-mode': { allow: ['ADMIN', 'KDS'] },
  'GET /kds/floor-orders': { allow: POS },

  // ------------------------------------------------------------------ auth
  'POST /auth/verify-manager-pin': { allow: 'session' },
  // ADMIN after the first user exists. An empty database is special-cased in
  // `authorizeLanRoute` / the HTTP token gate so OneTap Admin can create the
  // bootstrap admin without a token — same rule as IPC `auth:createUser`.
  'POST /auth/create-user': { allow: ADMIN },
  'POST /auth/update-user': { allow: ADMIN },
  'POST /auth/delete-user': { allow: ADMIN },

  // -------------------------------------------------------- notifications
  'GET /notifications': { allow: 'session' },
  'POST /notifications/mark-all-read': { allow: 'session' },

  // ----------------------------------------------------------------- admin
  'GET /admin/bill-events': { allow: ADMIN },
  'GET /admin/till-log': { allow: ADMIN },
  'GET /admin/till-health': { allow: ADMIN },
  'GET /admin/remote-view': { allow: ADMIN },
  'POST /admin/remote-view/enabled': { allow: ADMIN },
  'POST /admin/remote-view/pair': {
    allow: ADMIN,
    note: 'hands the device its remote-view secret and key; LAN only, over the pinned TLS',
  },
  'POST /admin/remote-view/revoke': { allow: ADMIN },
  'GET /admin/overview': { allow: ADMIN },
  'GET /admin/sales-trends': { allow: ADMIN },
  'GET /admin/users': { allow: ADMIN },
  'GET /admin/shifts': { allow: ADMIN },
  'GET /admin/ticket-counts': { allow: ADMIN },
  'GET /admin/tickets-by-user': { allow: ADMIN },
  'GET /admin/top-selling-today': { allow: ADMIN },
  'POST /admin/review': { allow: ADMIN },
  'POST /admin/billing/create-checkout': { allow: ADMIN },
  'POST /admin/billing/create-portal': { allow: ADMIN },
  'GET /admin/updates/status': { allow: ADMIN },
  'POST /admin/updates/check': { allow: ADMIN },
  'POST /admin/updates/download': { allow: ADMIN },
  'POST /admin/updates/install': { allow: ADMIN, tillOnly: true },

  // -------------------------------------------------------------- settings
  'POST /settings/update': { allow: ADMIN },

  // ----------------------------------------------------------------- print
  'GET /print/jobs': { allow: POS },
  'POST /print/jobs/reprint': { allow: POS },
  'POST /print/test': { allow: ADMIN },
  'POST /print/test-profile': { allow: ADMIN },
  'POST /print/scan-network': { allow: ADMIN },
  'GET /print/list': { allow: ADMIN },
  'GET /print/serial-ports': { allow: ADMIN },
  'POST /print/ticket': { allow: POS },
  'POST /tickets/prepare-payment': { allow: POS },

  'GET /network/ips': { allow: ADMIN },
  'GET /backups': { allow: ADMIN },
  'GET /backups/auto-status': { allow: ADMIN },
  'POST /backups/create': { allow: ADMIN },
  'POST /backups/restore': { allow: ADMIN, tillOnly: true },
  'GET /vault/prefs': { allow: ADMIN },
  'POST /vault/prefs': { allow: ADMIN },
  'POST /vault/repair': { allow: ADMIN },
  'POST /vault/disable': { allow: ADMIN, tillOnly: true },
  'POST /vault/enable': { allow: ADMIN },
  'POST /admin/erase-tickets': { allow: ADMIN, tillOnly: true },
  'POST /admin/correct-sale': { allow: ADMIN },
  'POST /admin/print-fiscal-receipt': { allow: ADMIN },
  'POST /admin/z-report': { allow: ADMIN, note: 'end-of-day Z report' },
  'GET /admin/z-reports': { allow: ADMIN },
  'POST /admin/z-report/reprint': { allow: ADMIN },
  'GET /settings/fiscal-token-hint': { allow: ADMIN },
  'POST /settings/fiscal-test': { allow: ADMIN },
  'POST /fiscal/cash-declaration': { allow: ADMIN },
  'POST /settings/fiscal-test-minimal': { allow: ADMIN },
  'GET /settings/fiscal-reviews': { allow: ADMIN },
  'GET /status/lights': { allow: POS },
  'POST /settings/fiscal-reviews': { allow: ADMIN },

  // ---------------------------------------------------------------- layout
  'GET /layout/get': { allow: 'session' },
  // Host floor is the only UI that writes merges. Tablets often still hold a
  // waiter JWT from the staff login, so reading is any session; saving is
  // floor staff (till roles and hosts), not kitchen or clock-only accounts.
  'GET /layout/merges': { allow: 'session' },
  'POST /layout/merges': { allow: POS_AND_HOST },
  'POST /layout/save': { allow: ADMIN },

  // ---------------------------------------------------------------- covers
  'GET /covers/last': { allow: POS },
  'POST /covers/save': { allow: POS },

  // --------------------------------------------------------------- reports
  // Scoped to the caller inside each handler.
  'GET /reports/my/overview': { allow: 'session' },
  'GET /reports/my/sales-trends': { allow: 'session' },
  'GET /reports/my/top-selling-today': { allow: 'session' },
  'GET /reports/my/active-tickets': { allow: 'session' },
  'GET /reports/my/paid-tickets': { allow: 'session' },
  'GET /reports/my/voided-tickets': { allow: 'session' },
  'POST /reports/my/print-day-summary': { allow: 'session' },

  // -------------------------------------------------------------- requests
  'GET /requests/list-for-owner': { allow: 'session' },
  'GET /requests/poll-approved': { allow: POS },
  'POST /requests/approve': { allow: POS },
  'POST /requests/create': { allow: POS },
  'GET /requests/mine': { allow: POS },
  'POST /requests/mark-applied': { allow: POS },
  'POST /requests/reject': { allow: POS },

  // ---------------------------------------------------------- reservations
  'GET /reservations': { allow: HOST },
  'GET /reservations/counts': { allow: HOST },
  'GET /reservations/merges': { allow: 'session' },
  'POST /reservations': { allow: HOST },
  'POST /reservations/delete': { allow: HOST },
  'POST /reservations/merges': { allow: POS_AND_HOST },
  'POST /reservations/set-status': { allow: HOST },
  'POST /reservations/update': { allow: HOST },

  // ---------------------------------------------------------------- shifts
  'GET /shifts/get-open': { allow: 'session' },
  'POST /shifts/clock-in': { allow: 'session' },
  'POST /shifts/clock-out': { allow: 'session' },

  // ---------------------------------------------------------------- tables
  'GET /health': {
    allow: 'public',
    note: 'cheap reachability probe; tablets use this instead of fetching settings',
  },
  'GET /tables/open': { allow: POS_AND_HOST },
  'GET /tables/floor-snapshot': { allow: POS },
  'POST /tables/open': { allow: POS },
  'POST /tables/transfer': { allow: POS },

  // --------------------------------------------------------------- tickets
  'POST /tickets': { allow: POS },
  'GET /tickets/latest': { allow: POS },
  'GET /tickets/line-status': { allow: POS },
  'GET /tickets/tooltip': { allow: POS_AND_HOST },
  'GET /tickets/paid-tables': { allow: POS_AND_HOST },
  'POST /tickets/void-item': { allow: POS },
  'POST /tickets/void-ticket': { allow: POS },
};

/**
 * True when a request from another device must be refused: a `tillOnly`
 * route, or creating the first admin on an empty database (which needs no
 * session, so it is done at the till).
 */
export function lanRouteNeedsTill(
  method: string,
  pathname: string,
  opts?: { userCount?: number },
): boolean {
  const m = String(method || '').toUpperCase();
  if (LAN_ROUTE_POLICIES[`${m} ${pathname}`]?.tillOnly) return true;
  return (
    typeof opts?.userCount === 'number' &&
    isFirstAdminLanBootstrap(m, pathname, opts.userCount)
  );
}

export type LanVerdict = 'allow' | 'forbidden' | 'unauthenticated' | 'unknown';

/**
 * Decide whether a request may proceed.
 *
 * `unknown` means the route is not in the table. The caller treats that as a
 * denial — a route nobody made a decision about should not be reachable — and
 * the coverage test makes sure it cannot happen by accident.
 */
export function authorizeLanRoute(
  method: string,
  pathname: string,
  role: string | null | undefined,
  opts?: { userCount?: number },
): LanVerdict {
  const policy = LAN_ROUTE_POLICIES[`${method.toUpperCase()} ${pathname}`];
  if (!policy) return 'unknown';
  if (policy.allow === 'public') return 'allow';
  if (
    typeof opts?.userCount === 'number' &&
    isFirstAdminLanBootstrap(method, pathname, opts.userCount)
  ) {
    return 'allow';
  }

  const normalised = String(role || '').toUpperCase();
  if (!normalised) return 'unauthenticated';
  if (policy.allow === 'session') return 'allow';
  return policy.allow.includes(normalised) ? 'allow' : 'forbidden';
}
