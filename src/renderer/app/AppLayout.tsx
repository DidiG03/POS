import { announceHostBack, hostCameBack } from '../utils/hostBackEvent';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useCashCountClockOut } from './components/CashCountDialog';
import { useSessionStore } from '../stores/session';
import { useLicenseCapabilities } from '../stores/licenseCapabilities';
import { useTableStatus } from '@renderer/stores/tableStatus';
import { BrandMark } from '../components/BrandMark';
import { staffAvatarHue, staffInitials } from '../utils/staffAvatar';
import { DocumentMeta } from '../components/DocumentMeta';
import { isClockOnlyRole, canSeeReportsOnMobile } from '@shared/utils/roles';
import { isClockCaptureEnabled } from '@shared/clockCapture';
import { clockCaptureFromChange } from '@shared/settingsChange';
import { useKdsOrdersAccess } from './useKdsOrdersAccess';
import { isSaleNavActive } from './saleNavActive';
import { toast } from '../stores/toasts';
import { confirm } from '../components/ui/confirm';
import { reportAppError } from '../utils/reportAppError';
import {
  getFailedSyncItems,
  getOfflineQueueCount,
  getQueuedCountForOwner,
  offlineQueue,
} from '../utils/offlineQueue';
import { heartbeatDelayMs, tillLooksDown } from '../utils/netQuality';
import { Button } from '../components/ui/Button';
import { ConfirmDialog, Modal } from '../components/ui/Modal';
import { ConnectionBar } from './components/ConnectionBar';
import { EmptyState } from '../components/ui/Surface';
import { StatusChip } from '../components/ui/Badge';
import { cn } from '../components/ui/cn';
import { loadPosRealtimeSync } from '../utils/loadPosRealtimeSync';
import { useLongPress } from '../utils/useLongPress';
import {
  NOTIFICATION_SLOW_POLL_MS,
  notificationPollIsSlow,
} from '../utils/notificationPoll';
import { WaiterFiscalDialog } from './components/WaiterFiscalDialog';

/** Holding your name in the header this long opens the fiskalizimi switch. */
const FISCAL_HOLD_MS = 5_000;
import { initRendererSentry } from '../utils/sentryBrowser';
import {
  IconBell,
  IconClock,
  IconLogout,
  IconCart,
  IconOrders,
  IconReports,
  IconTables,
} from '../components/icons';
import { formatTimeShort } from '@shared/dateText';

const UpdateNotification = lazy(() =>
  import('../components/UpdateNotification').then((m) => ({
    default: m.UpdateNotification,
  })),
);
const PrinterNotification = lazy(() =>
  import('../components/PrinterNotification').then((m) => ({
    default: m.PrinterNotification,
  })),
);
const FailedSyncPanel = lazy(() =>
  import('../components/FailedSyncPanel').then((m) => ({
    default: m.FailedSyncPanel,
  })),
);
const NotificationsInbox = lazy(() =>
  import('../components/NotificationsInbox').then((m) => ({
    default: m.NotificationsInbox,
  })),
);

export default function AppLayout() {
  const { t } = useTranslation();
  const { user, setUser } = useSessionStore();
  // Hold the name in the header for 5 s to switch fiskalizimi on or off for
  // that person, with an admin's PIN (`WaiterFiscalDialog`,
  // `waiterFiscal.ts`). On the till and, through the till, on phones.
  const [fiscalDialogOpen, setFiscalDialogOpen] = useState(false);
  const canSwitchFiscal = Boolean((window as any).api?.auth?.manageUserFiscal);
  const nameHold = useLongPress(
    user && canSwitchFiscal ? () => setFiscalDialogOpen(true) : undefined,
    FISCAL_HOLD_MS,
  );
  // Fills under the name while it is held, so the hold is visibly working.
  const nameHoldBar = (
    <span
      aria-hidden
      className="pointer-events-none absolute bottom-0 left-1.5 h-0.5 rounded-full bg-[var(--pos-accent)]"
      style={{
        width: nameHold.holding ? 'calc(100% - 0.75rem)' : 0,
        opacity: nameHold.holding ? 1 : 0,
        transition: nameHold.holding
          ? `width ${FISCAL_HOLD_MS}ms linear`
          : 'none',
      }}
    />
  );
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [showNotifications, setShowNotifications] = useState<boolean>(false);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  /** The last count could not be refreshed (offline): shown dimmed. */
  const [unreadStale, setUnreadStale] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const flushTablesFloor = location.pathname.includes('/app/tables');
  const [hasOpen, setHasOpen] = useState<boolean>(false);
  const [captureClock, setCaptureClock] = useState(false);
  const [confirmModal, setConfirmModal] = useState<boolean>(false);
  // Asks for the cash counted when the venue wants a count.
  const cashCount = useCashCountClockOut();
  const isBrowserClient =
    typeof window !== 'undefined' &&
    Boolean((window as any).__BROWSER_CLIENT__);
  const [netOk, setNetOk] = useState(true);
  const [backendOk, setBackendOk] = useState(true);
  // Orders/payments saved on this device and not yet at the till.
  const [queuedCount, setQueuedCount] = useState(0);
  const [queued, setQueued] = useState<number>(0);
  const [syncOk, setSyncOk] = useState<boolean>(true);
  const [loadUpdater, setLoadUpdater] = useState(false);
  const [showFailedSync, setShowFailedSync] = useState(false);
  const [billing, setBilling] = useState<{
    billingEnabled?: boolean;
    status?: string;
  } | null>(null);
  const [billingCheckedAt, setBillingCheckedAt] = useState<number>(0);

  const forceLogout = useCallback(
    (reason = t('common.loggedOut')) => {
      // Centralized logout so browser clients also clear tokens + SSE (via renderer/main.tsx handler).
      try {
        window.dispatchEvent(
          new CustomEvent('pos:forceLogout', { detail: { reason } }),
        );
        return;
      } catch {
        // fallback
      }
      try {
        setUser(null);
      } catch {
        // ignore
      }
      try {
        navigate('/');
      } catch {
        // ignore
      }
    },
    [navigate, setUser, t],
  );

  const handleNotifCount = useCallback((n: number) => {
    setUnreadCount(n);
  }, []);

  useEffect(() => {
    const onUnread = (ev: Event) => {
      const n = Number((ev as CustomEvent).detail?.count);
      if (Number.isFinite(n) && n >= 0) setUnreadCount(n);
    };
    window.addEventListener('pos:notificationsUnread', onUnread);
    return () =>
      window.removeEventListener('pos:notificationsUnread', onUnread);
  }, []);

  useEffect(() => {
    void loadPosRealtimeSync();
    initRendererSentry();
  }, []);

  useEffect(() => {
    const arm = () => setLoadUpdater(true);
    window.addEventListener('updater:event', arm);
    const id = window.setTimeout(arm, 2500);
    return () => {
      window.removeEventListener('updater:event', arm);
      window.clearTimeout(id);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      const items = await getFailedSyncItems().catch(() => []);
      if (!cancelled && items.length > 0) setShowFailedSync(true);
    };
    void check();
    window.addEventListener('offline-queue:failed-changed', check);
    return () => {
      cancelled = true;
      window.removeEventListener('offline-queue:failed-changed', check);
    };
  }, []);

  useEffect(() => {
    // Expose a simple global flag other pages can read to disable risky actions during network issues
    (window as any).__BACKEND_OK__ = backendOk;
  }, [backendOk]);

  useEffect(() => {
    if (!isBrowserClient) return;
    const update = () => setNetOk(Boolean(navigator.onLine));
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, [isBrowserClient]);

  // Offline/sync indicator: browser tablets show the local IndexedDB queue;
  // Electron host shows pending local print retries.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const tick = async () => {
      if (isHidden()) return;
      try {
        if (isBrowserClient) {
          const count = await getOfflineQueueCount();
          if (!cancelled) {
            setQueued(Number.isFinite(count) ? count : 0);
            setSyncOk(true);
          }
          return;
        }
        const st = await (window.api as any).offline?.getStatus?.();
        const q = Number((st as any)?.queued || 0);
        if (!cancelled) {
          setQueued(Number.isFinite(q) ? q : 0);
          setSyncOk(true);
        }
      } catch {
        if (!cancelled) setSyncOk(false);
      }
    };
    tick();
    const onQueueChange = (e: Event) => {
      if (!isBrowserClient || cancelled) return;
      const pending = Number((e as CustomEvent)?.detail?.pending ?? 0);
      setQueued(Number.isFinite(pending) ? pending : 0);
      setSyncOk(true);
    };
    if (isBrowserClient) {
      window.addEventListener('offline-queue:changed', onQueueChange);
    }
    const t = window.setInterval(tick, 10000);
    return () => {
      cancelled = true;
      if (isBrowserClient) {
        window.removeEventListener('offline-queue:changed', onQueueChange);
      }
      window.clearInterval(t);
    };
  }, [user?.id, isBrowserClient]);

  useEffect(() => {
    if (!isBrowserClient) return;
    const onDropped = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      const msg = String(detail.lastError || t('common.offlineActionDropped'));
      toast.error(msg, { title: t('common.offlineActionFailed') });
    };
    window.addEventListener('offline-queue:dropped', onDropped);
    return () => {
      window.removeEventListener('offline-queue:dropped', onDropped);
    };
  }, [isBrowserClient, t]);

  // Till heartbeat (phones / browsers). The status dot used to stay green
  // after the till dropped until some action failed, and a queue waiting
  // for the till was only retried after a relaunch. A light `/health` ping
  // every 5 s (backing off while the till is silent) now drives the dot,
  // the banner, and an immediate queue drain the moment the till answers.
  // Also re-checks on Retry, Wi-Fi changes and when the app comes back.
  useEffect(() => {
    if (!isBrowserClient) return;
    let cancelled = false;
    let misses = 0;
    let timer: number | null = null;
    let wasDown = false;
    // Any failed check, including the first one at an offline start: the
    // next answer tells the screens to reload (`hostBackEvent.ts`).
    let hadFailure = false;
    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const schedule = () => {
      if (cancelled) return;
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => void tick(), heartbeatDelayMs(misses));
    };
    const tick = async () => {
      if (cancelled) return;
      if (isHidden()) return schedule();
      try {
        const ping = (window.api as any).health?.ping;
        if (typeof ping === 'function') await ping();
        else await window.api.settings.get();
        if (cancelled) return;
        misses = 0;
        setBackendOk(true);
        if (hostCameBack({ hadFailure, ok: true })) announceHostBack();
        hadFailure = false;
        // Back from an outage, or items still waiting: send them now.
        if (wasDown || (await getOfflineQueueCount().catch(() => 0)) > 0) {
          void offlineQueue.sync().catch(() => undefined);
        }
        wasDown = false;
      } catch {
        if (cancelled) return;
        misses += 1;
        hadFailure = true;
        // Not on one slow answer: missed pings in a row and nothing else
        // getting through either (`tillLooksDown`).
        if (tillLooksDown({ misses })) {
          wasDown = true;
          setBackendOk(false);
        }
      }
      schedule();
    };
    const now = () => {
      misses = Math.min(misses, 1);
      void tick();
    };
    void tick();
    window.addEventListener('pos:reconnect', now);
    window.addEventListener('online', now);
    const onVisible = () => {
      if (!isHidden()) now();
    };
    document.addEventListener('visibilitychange', onVisible);
    let removeNative: (() => void) | null = null;
    void (async () => {
      try {
        if (!(window as any).Capacitor?.isNativePlatform?.()) return;
        const [{ App }, { Network }] = await Promise.all([
          import('@capacitor/app'),
          import('@capacitor/network'),
        ]);
        const a = await App.addListener('resume', now);
        const n = await Network.addListener('networkStatusChange', now);
        removeNative = () => {
          void a.remove();
          void n.remove();
        };
        if (cancelled) removeNative();
      } catch {
        // plugins missing (app built before `cap sync`)
      }
    })();
    return () => {
      cancelled = true;
      if (timer != null) window.clearTimeout(timer);
      window.removeEventListener('pos:reconnect', now);
      window.removeEventListener('online', now);
      document.removeEventListener('visibilitychange', onVisible);
      removeNative?.();
    };
  }, [isBrowserClient]);

  useEffect(() => {
    if (!isBrowserClient) return;
    let cancelled = false;
    const refresh = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      )
        return;
      void getOfflineQueueCount()
        .then((n) => {
          if (!cancelled) setQueuedCount(Number(n) || 0);
        })
        .catch(() => undefined);
    };
    refresh();
    window.addEventListener('offline-queue:changed', refresh);
    const t = window.setInterval(refresh, 10_000);
    return () => {
      cancelled = true;
      window.removeEventListener('offline-queue:changed', refresh);
      window.clearInterval(t);
    };
  }, [isBrowserClient]);

  // Billing overlay: if the subscription lapses while already signed in.
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const tick = async () => {
      if (isHidden()) return;
      try {
        const s = await (window.api as any).billing?.getStatus?.();
        if (!cancelled) {
          setBilling(s || null);
          setBillingCheckedAt(Date.now());
        }
      } catch {
        // If billing status can't be checked (offline), don't lock the POS.
        if (!cancelled) {
          setBilling({ billingEnabled: false, status: 'ACTIVE' });
          setBillingCheckedAt(Date.now());
        }
      }
    };
    void tick();
    const t = window.setInterval(() => void tick(), 30000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    const isHidden = () =>
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    let lastFetchAt = 0;
    const tick = async (force = false) => {
      if (isHidden()) return;
      // A till that sends live `notifications` events only needs a slow
      // safety poll; an older till is still polled every 20 s.
      if (
        !force &&
        notificationPollIsSlow() &&
        Date.now() - lastFetchAt < NOTIFICATION_SLOW_POLL_MS
      ) {
        return;
      }
      lastFetchAt = Date.now();
      let notifs: unknown;
      let pending: unknown;
      try {
        [notifs, pending] = await Promise.all([
          window.api.notifications.list(user.id, true),
          // Requests waiting on this waiter's answer stay on the badge even
          // after their notification was read.
          window.api.requests?.listForOwner
            ? window.api.requests.listForOwner(user.id)
            : Promise.resolve([]),
        ]);
      } catch {
        // Offline or the till is away: keep the last count (it read as 0
        // and the badge vanished), dimmed until the next good refresh.
        if (!cancelled) setUnreadStale(true);
        return;
      }
      const unread = (Array.isArray(notifs) ? notifs : []).filter(
        (n: any) => !/requested to add items/i.test(String(n?.message || '')),
      ).length;
      if (!cancelled) {
        setUnreadCount(unread + (Array.isArray(pending) ? pending.length : 0));
        setUnreadStale(false);
      }
    };
    void tick(true);
    const t = window.setInterval(() => void tick(), 20000);
    const onChanged = () => void tick(true);
    const onVisible = () => {
      if (!isHidden()) void tick(true);
    };
    window.addEventListener('pos:notificationsChanged', onChanged);
    window.addEventListener('pos:syncCatchup', onChanged);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(t);
      window.removeEventListener('pos:notificationsChanged', onChanged);
      window.removeEventListener('pos:syncCatchup', onChanged);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user?.id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!user) return;
      const [open, settings] = await Promise.all([
        window.api.shifts.getOpen(user.id).catch(() => null),
        window.api.settings.get().catch(() => null),
      ]);
      if (!cancelled) {
        setHasOpen(Boolean(open));
        if (settings) setCaptureClock(isClockCaptureEnabled(settings));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    const onSettings = (ev: Event) => {
      const clock = clockCaptureFromChange((ev as CustomEvent).detail);
      if (clock != null) setCaptureClock(clock);
    };
    window.addEventListener('pos:settingsChanged', onSettings);
    return () => window.removeEventListener('pos:settingsChanged', onSettings);
  }, []);

  const clockOnly = Boolean(user && isClockOnlyRole((user as any).role));
  const isWaiter = String((user as any)?.role || '').toUpperCase() === 'WAITER';
  // Hide back-office tabs on mobile/tablet for roles that can't use them.
  const kdsOrdersAccess = useKdsOrdersAccess();
  const showReportsTab =
    !clockOnly &&
    (!isBrowserClient || canSeeReportsOnMobile((user as any)?.role));
  const showOrdersTab = !clockOnly && kdsOrdersAccess === 'yes';
  const billingEnabled = Boolean(billing?.billingEnabled);
  const billingStatus = String(billing?.status || 'ACTIVE').toUpperCase();
  const billingPaused =
    billingEnabled &&
    (billingStatus === 'PAST_DUE' || billingStatus === 'PAUSED');

  const navClass = ({ isActive }: { isActive: boolean }) =>
    cn(
      'pos-nav-link',
      isActive ? 'pos-nav-link--active' : 'pos-nav-link--idle',
    );

  const saleTo = hasTables ? '/app/tables' : '/app/order';
  const saleActive = isSaleNavActive(location.pathname, hasTables);
  const navItems = useMemo(() => {
    const items: Array<{
      to: string;
      label: string;
      Icon: (props: { className?: string }) => ReactNode;
      isActive: boolean;
    }> = [];
    if (!isWaiter && (captureClock || clockOnly)) {
      items.push({
        to: '/app/clock',
        label: t('layout.clock'),
        Icon: IconClock,
        isActive: location.pathname.startsWith('/app/clock'),
      });
    }
    if (!clockOnly) {
      items.push({
        to: saleTo,
        label: t(hasTables ? 'layout.tables' : 'layout.sale'),
        Icon: hasTables ? IconTables : IconCart,
        isActive: saleActive,
      });
    }
    if (showReportsTab) {
      items.push({
        to: '/app/reports',
        label: t('layout.reports'),
        Icon: IconReports,
        isActive: location.pathname.startsWith('/app/reports'),
      });
    }
    if (showOrdersTab) {
      items.push({
        to: '/app/orders',
        label: t('layout.orders'),
        Icon: IconOrders,
        isActive: location.pathname.startsWith('/app/orders'),
      });
    }
    return items;
  }, [
    captureClock,
    clockOnly,
    hasTables,
    isWaiter,
    location.pathname,
    saleActive,
    saleTo,
    showOrdersTab,
    showReportsTab,
    t,
  ]);
  const notificationsActive =
    location.pathname.startsWith('/app/notifications');
  const mobileNavItems = useMemo(() => {
    const items = navItems.map((item) => ({
      ...item,
      badge: 0,
      badgeStale: false,
    }));
    if (!user) return items;
    const notif = {
      to: '/app/notifications',
      label: t('layout.notifications'),
      Icon: IconBell,
      isActive: notificationsActive,
      badge: unreadCount,
      badgeStale: unreadStale,
    };
    const saleIdx = items.findIndex((item) => item.to === saleTo);
    if (saleIdx >= 0) items.splice(saleIdx + 1, 0, notif);
    else items.push(notif);
    return items;
  }, [
    navItems,
    notificationsActive,
    saleTo,
    t,
    unreadCount,
    unreadStale,
    user,
  ]);
  const showMobileTabBar = mobileNavItems.length > 0;
  const pageTitle =
    mobileNavItems.find((item) => item.isActive)?.label ||
    navItems.find((item) => item.isActive)?.label ||
    (flushTablesFloor ? t('layout.tables') : t('brand.product'));

  // On a phone the local queue count alone said "Online" while the till
  // was gone; the heartbeat decides there.
  const linkOk = syncOk && (!isBrowserClient || (netOk && backendOk));
  const syncTone = !linkOk ? 'danger' : queued > 0 ? 'warn' : 'accent';
  const syncTitle = !linkOk
    ? t('common.offlineCannotReach')
    : queued > 0
      ? t('common.syncingQueued')
      : t('common.allSynced');

  return (
    <div
      className={cn(
        'pos-app flex h-full min-h-0 flex-col',
        showMobileTabBar && 'pos-app--mobile-tabs',
      )}
    >
      <DocumentMeta title={pageTitle} />
      <button
        type="button"
        className="pos-skip-link"
        onClick={() => {
          const main = document.getElementById('pos-main');
          main?.focus();
        }}
      >
        {t('layout.skipToContent')}
      </button>
      <Modal
        open={Boolean(user && billingPaused && !clockOnly)}
        onClose={() => {}}
        dismissable={false}
        size="md"
        title={t('layout.billingPausedTitle')}
        footer={
          <>
            <Button onClick={() => window.location.reload()}>
              {t('common.retry')}
            </Button>
          </>
        }
      >
        <div className="text-ui leading-relaxed text-[color:var(--pos-fg)]">
          {t('layout.billingPausedBody')}
        </div>
        {billingCheckedAt > 0 && (
          <div className="mt-3 text-xs text-[color:var(--pos-fg-muted)]">
            {t('common.lastChecked', {
              time: formatTimeShort(billingCheckedAt),
            })}
          </div>
        )}
      </Modal>

      {isBrowserClient ? (
        <ConnectionBar tillDown={!netOk || !backendOk} waiting={queuedCount} />
      ) : null}

      <WaiterFiscalDialog
        staff={
          fiscalDialogOpen && user
            ? { id: Number(user.id), displayName: String(user.displayName) }
            : null
        }
        onClose={() => setFiscalDialogOpen(false)}
      />

      <header
        // Safe-area-top (notch / status-bar) is applied in `.pos-header`.
        className="pos-header safe-x flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 sm:border-b sm:border-[var(--pos-border)]"
      >
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <BrandMark size="sm" compact subtitle="" className="hidden sm:flex" />
          <BrandMark
            size="sm"
            compact
            wordmark={false}
            className="shrink-0 sm:hidden"
          />
          {user ? (
            <>
              <span
                className="hidden h-5 w-px shrink-0 bg-white/8 sm:block"
                aria-hidden
              />
              {hasOpen && captureClock ? (
                <button
                  type="button"
                  className="relative min-w-0 truncate rounded-[var(--pos-btn-radius)] px-1.5 py-1 text-ui font-medium text-[color:var(--pos-fg)] transition-colors hover:bg-[var(--pos-hover)]"
                  title={t('layout.clockOut')}
                  aria-label={t('layout.clockOut')}
                  {...nameHold.handlers}
                  style={{ ...nameHold.handlers.style, minHeight: 0 }}
                  onClick={() => {
                    if (nameHold.consumeClick()) return;
                    if (!clockOnly) {
                      const { openMap } = useTableStatus.getState();
                      const anyOpen = Object.values(openMap).some(Boolean);
                      if (anyOpen) {
                        toast.warn(
                          t(
                            hasTables
                              ? 'layout.clockOutBlockedBody'
                              : 'layout.clockOutBlockedBodyStore',
                          ),
                          {
                            title: t('layout.clockOutBlockedTitle'),
                          },
                        );
                        return;
                      }
                    }
                    setConfirmModal(true);
                  }}
                >
                  {user.displayName}
                  {nameHoldBar}
                </button>
              ) : (
                <div
                  className="relative min-w-0 truncate px-1.5 text-ui font-medium text-[color:var(--pos-fg-muted)]"
                  {...nameHold.handlers}
                  onClick={nameHold.consumeClick}
                >
                  {user.displayName}
                  {nameHoldBar}
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Center nav — phones use the bottom tab bar instead so the header
            stays compact and Reports / Orders stay reachable. */}
        <nav
          className="hidden min-w-0 max-w-full items-stretch self-stretch overflow-x-auto sm:-my-3 sm:flex"
          aria-label={t('layout.primaryNav')}
        >
          <div className="pos-topnav">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={() => navClass({ isActive: item.isActive })}
                title={item.label}
              >
                <item.Icon />
                <span>{item.label}</span>
              </NavLink>
            ))}
          </div>
        </nav>

        <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
          {user && (
            <StatusChip
              tone={syncTone}
              title={syncTitle}
              className="pos-status-chip--bare hidden sm:inline-flex"
            >
              {!linkOk
                ? t('layout.syncIndicatorOffline')
                : queued > 0
                  ? t('layout.syncIndicatorSyncing', { count: queued })
                  : t('layout.syncIndicatorOnline')}
            </StatusChip>
          )}
          {/* Mobile: the dot alone carries the same state. */}
          {user && (
            <span
              className={cn(
                'mr-1 inline-block size-2 rounded-full sm:hidden',
                !linkOk
                  ? 'bg-danger'
                  : queued > 0
                    ? 'bg-warning'
                    : 'bg-success',
              )}
              aria-label={
                !syncOk
                  ? t('common.offline')
                  : queued > 0
                    ? t('common.syncing', { count: queued })
                    : t('common.online')
              }
              title={syncTitle}
            />
          )}

          {/* Desktop / tablet: inbox stays a header dropdown. Phones use the
              Notifications tab so Tables does not mount this overlay. */}
          <div
            className="relative hidden sm:inline-block"
            tabIndex={-1}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node))
                setShowNotifications(false);
            }}
          >
            <button
              className="pos-ticket-iconbtn pos-ticket-iconbtn--bare"
              aria-label={t('common.notifications')}
              aria-expanded={showNotifications}
              aria-haspopup="dialog"
              onClick={() => setShowNotifications((v) => !v)}
              type="button"
            >
              <IconBell />
              {unreadCount > 0 && (
                <span
                  className={`absolute right-1.5 top-1.5 flex min-w-[14px] items-center justify-center rounded-full bg-danger-strong px-1 text-2xs font-bold leading-[14px] text-danger-on tabular ${unreadStale ? 'opacity-60' : ''}`}
                  title={
                    unreadStale ? t('common.notificationsStale') : undefined
                  }
                >
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            {showNotifications && (
              <div
                className="pos-surface-panel absolute right-0 z-50 mt-1.5 w-[22.5rem] max-w-[calc(100vw-1.25rem)] overflow-hidden"
                tabIndex={-1}
                role="dialog"
                aria-label={t('common.notifications')}
              >
                <div className="flex items-center justify-between gap-3 border-b border-[var(--pos-border)] px-3 py-2.5">
                  <div className="text-ui font-semibold text-[color:var(--pos-fg)]">
                    {t('common.notifications')}
                  </div>
                  {user && unreadCount > 0 && (
                    <button
                      className="rounded px-1 text-xs font-medium text-[color:var(--pos-fg-muted)] hover:text-[color:var(--pos-fg)]"
                      style={{ minHeight: 0 }}
                      onClick={async () => {
                        await window.api.notifications
                          .markAllRead(user.id)
                          .catch(() => {});
                        setUnreadCount(0);
                        window.dispatchEvent(
                          new CustomEvent('pos:notificationsUnread', {
                            detail: { count: 0 },
                          }),
                        );
                      }}
                      type="button"
                    >
                      {t('common.markAllRead')}
                    </button>
                  )}
                </div>
                <div className="max-h-[70vh] overflow-auto p-2">
                  {user ? (
                    <Suspense fallback={null}>
                      <NotificationsInbox
                        userId={user.id}
                        onCount={handleNotifCount}
                        admin={
                          String(user.role || '').toUpperCase() === 'ADMIN'
                        }
                        hasTables={hasTables}
                        compact
                        onNavigate={() => setShowNotifications(false)}
                      />
                    </Suspense>
                  ) : (
                    <EmptyState
                      compact
                      title={t('common.noNotifications')}
                      icon={<IconBell />}
                    />
                  )}
                </div>
              </div>
            )}
          </div>

          {user && (
            // Who is signed in, as a round avatar; logout sits in its menu
            // rather than as a bare icon one slip of a thumb from the bell.
            <AccountMenu
              name={String(user.displayName || '')}
              onLogout={async () => {
                // Orders this waiter queued offline cannot be sent by the
                // next person who signs in here, so say so before leaving.
                const unsent = await getQueuedCountForOwner(Number(user.id));
                if (
                  unsent > 0 &&
                  !(await confirm({
                    title: t('layout.unsentOrdersLogout', { count: unsent }),
                  }))
                ) {
                  return;
                }
                forceLogout(t('common.loggedOut'));
              }}
            />
          )}
        </div>
      </header>

      <main
        id="pos-main"
        tabIndex={-1}
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-hidden outline-none',
          !flushTablesFloor && 'safe-x py-4 sm:py-5',
          !flushTablesFloor &&
            (showMobileTabBar
              ? 'pb-4 sm:pb-[max(1rem,var(--safe-bottom))]'
              : 'safe-pb'),
        )}
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <Outlet />
        </div>
      </main>

      {showMobileTabBar ? (
        <nav
          className="pos-mobile-tabbar sm:hidden"
          aria-label={t('layout.primaryNav')}
        >
          {mobileNavItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              aria-label={
                item.badge > 0
                  ? t('layout.navWithUnread', {
                      label: item.label,
                      count: item.badge,
                    })
                  : item.label
              }
              className={() =>
                cn(
                  'pos-mobile-tab',
                  item.isActive
                    ? 'pos-mobile-tab--active'
                    : 'pos-mobile-tab--idle',
                )
              }
            >
              <span className="relative inline-flex">
                <item.Icon className="pos-icon size-5" />
                {item.badge > 0 ? (
                  <span
                    aria-hidden
                    className={`absolute -right-2.5 -top-1 flex min-w-[14px] items-center justify-center rounded-full bg-danger-strong px-1 text-2xs font-bold leading-[14px] text-danger-on tabular ${item.badgeStale ? 'opacity-60' : ''}`}
                    title={
                      item.badgeStale
                        ? t('common.notificationsStale')
                        : undefined
                    }
                  >
                    {item.badge > 9 ? '9+' : item.badge}
                  </span>
                ) : null}
              </span>
              <span className="max-w-full truncate">{item.label}</span>
            </NavLink>
          ))}
        </nav>
      ) : null}

      {cashCount.dialog}
      {user && captureClock && (
        <ConfirmDialog
          open={confirmModal}
          title={t('layout.clockOutConfirmTitle')}
          confirmLabel={t('layout.clockOut')}
          cancelLabel={t('common.cancel')}
          destructive
          onCancel={() => setConfirmModal(false)}
          onConfirm={async () => {
            try {
              const r: any = await cashCount.clockOut(user.id);
              if (r && r.cancelled) return;
              // The server refuses to close a shift while the waiter still owns
              // open tables. Surface the reason and keep them signed in so they
              // can finish or transfer the table.
              if (r && typeof r === 'object' && r.ok === false) {
                toast.error(
                  String(
                    r.error ||
                      t(
                        hasTables
                          ? 'layout.clockOutOpenTables'
                          : 'layout.clockOutOpenSale',
                      ),
                  ),
                  {
                    title: t('layout.clockOutBlockedTitle'),
                  },
                );
                setConfirmModal(false);
                return;
              }
              setHasOpen(false);
              forceLogout(t('common.clockedOut'));
            } catch (e) {
              reportAppError(e, {
                fallback: t('layout.clockOutFailed'),
                key: `shifts.clockOut:${user.id}`,
              });
              setConfirmModal(false);
            }
          }}
        />
      )}

      <Suspense fallback={null}>
        {loadUpdater ? <UpdateNotification /> : null}
        <PrinterNotification />
        {showFailedSync ? <FailedSyncPanel /> : null}
      </Suspense>
    </div>
  );
}

function AccountMenu({
  name,
  onLogout,
}: {
  name: string;
  onLogout: () => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  const hue = { '--avatar-hue': staffAvatarHue(name) } as CSSProperties;
  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        className="pos-account-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${name} · ${t('common.logout')}`}
        title={name}
        onClick={() => setOpen((v) => !v)}
      >
        <span
          className="pos-avatar pos-avatar--staff pos-avatar--sm"
          style={hue}
        >
          {staffInitials(name)}
        </span>
      </button>
      {open ? (
        <div className="pos-surface-panel pos-account-menu" role="menu">
          <div className="flex items-center gap-2.5 border-b border-[var(--pos-border)] px-3 py-3">
            <span className="pos-avatar pos-avatar--staff" style={hue}>
              {staffInitials(name)}
            </span>
            <span className="min-w-0 truncate text-sm font-semibold text-[color:var(--pos-fg)]">
              {name}
            </span>
          </div>
          <div className="p-1.5">
            <button
              type="button"
              role="menuitem"
              className="pos-account-item pos-account-item--danger"
              onClick={() => {
                setOpen(false);
                void onLogout();
              }}
            >
              <IconLogout className="size-4" />
              {t('common.logout')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
