import { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { KdsFloorOrder, KdsFloorOrderItem } from '@shared/kdsFloorOrders';
import {
  kdsTimerUrgencyCardAccent,
  kdsTimerUrgencyFromIso,
  kdsTimerUrgencyTextClass,
} from '@shared/kdsTimerUrgency';
import { EmptyState, SkeletonList, cn } from '../../components/ui';
import { peekTabSnapshot, putTabSnapshot } from '../../utils/tabSnapshot';
import { isSseHealthy, pollIntervalMs } from '../../utils/netQuality';
import { reportAppError } from '../../utils/reportAppError';
import { IconCheck, IconFlame } from '../../components/icons';
import { useSessionStore } from '../../stores/session';

function fmtAgo(iso: string | null, atMs: number): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.floor((atMs - t) / 1000));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  if (mm < 60) return `${mm}:${String(ss).padStart(2, '0')}`;
  const hh = Math.floor(mm / 60);
  return `${hh}h ${mm % 60}m`;
}

function itemIsReady(item: KdsFloorOrderItem): boolean {
  return item.cookerBumped === true || item.ready === true;
}

function ordersFingerprint(rows: KdsFloorOrder[]): string {
  return rows
    .map((order) => {
      const items = order.items
        .map(
          (item) =>
            `${item._idx ?? ''}:${itemIsReady(item) ? 1 : 0}:${item.qty ?? 1}`,
        )
        .join(',');
      return `${order.ticketId}:${order.firedAt || ''}:${items}`;
    })
    .join('|');
}

function documentHidden(): boolean {
  return (
    typeof document !== 'undefined' && document.visibilityState === 'hidden'
  );
}

function boardPollMs(): number {
  const hidden = documentHidden();
  if (isSseHealthy() && !hidden) return 20_000;
  return pollIntervalMs(4000, hidden);
}

function CookingIcon({ label }: { label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="mr-1.5 inline-flex align-[-0.12em] text-warning"
    >
      <IconFlame className="h-[0.9em] w-[0.9em]" />
    </span>
  );
}

function ReadyIcon({ label }: { label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="mr-1.5 inline-flex align-[-0.15em] text-success"
    >
      <IconCheck className="h-[0.95em] w-[0.95em]" />
    </span>
  );
}

const OrderCard = memo(function OrderCard({
  order,
  clockMs,
}: {
  order: KdsFloorOrder;
  clockMs: number;
}) {
  const { t } = useTranslation();
  const table = `${order.area} ${order.tableLabel}`.trim();
  const timeLabel = fmtAgo(order.firedAt, clockMs);
  const urgency = order.firedAt
    ? kdsTimerUrgencyFromIso(order.firedAt, clockMs)
    : null;

  return (
    <div
      className={cn(
        'pos-order-card',
        urgency ? kdsTimerUrgencyCardAccent(urgency) : '',
      )}
    >
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <div className="min-w-0 truncate text-lg font-bold leading-tight">
          {table}
        </div>
        {timeLabel ? (
          <span
            className={cn(
              'shrink-0 text-sm tabular-nums font-semibold',
              urgency ? kdsTimerUrgencyTextClass(urgency) : 'opacity-70',
            )}
          >
            {timeLabel}
          </span>
        ) : null}
      </div>
      {order.note ? <div className="pos-order-note">{order.note}</div> : null}
      <div className="space-y-1">
        {order.items.map((item) => {
          const idx = Number(item._idx);
          const ready = itemIsReady(item);
          return (
            <div
              key={`${order.ticketId}:${idx}:${item.name}`}
              className={cn('pos-order-line', ready && 'pos-order-line--ready')}
            >
              <div
                className={cn(
                  'min-w-0 break-words font-semibold',
                  ready ? 'text-success' : 'text-[color:var(--pos-fg)]',
                )}
              >
                <span>
                  {ready ? (
                    <ReadyIcon label={t('waiterOrders.ready')} />
                  ) : (
                    <CookingIcon label={t('waiterOrders.cooking')} />
                  )}
                  {item.name}
                </span>
                {item.note ? (
                  <div className="mt-0.5 flex items-start gap-1.5 pl-4 text-md font-light leading-snug text-[color:var(--pos-fg-muted)]">
                    <span
                      className="font-bold leading-none text-warning"
                      aria-hidden
                    >
                      ↳
                    </span>
                    <span className="opacity-80">{item.note}</span>
                  </div>
                ) : null}
              </div>
              <div className="shrink-0 font-bold tabular-nums">
                {Number(item.qty || 1)}×
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

export default function WaiterOrdersPage() {
  const { t } = useTranslation();
  const waiterUserId = useSessionStore((s) => s.user?.id);
  // Back on this tab: start from what it showed last time, no skeleton.
  const snapKey = `orders:${waiterUserId ?? 0}`;
  const [orders, setOrders] = useState<KdsFloorOrder[]>(
    () => peekTabSnapshot<KdsFloorOrder[]>(snapKey) ?? [],
  );
  const [loading, setLoading] = useState(
    () => peekTabSnapshot(snapKey) === undefined,
  );
  const [clockMs, setClockMs] = useState(() => Date.now());
  const fingerprintRef = useRef('');
  // Fade in only when the list arrives after a wait, not from memory.
  const waitedRef = useRef(loading);

  useEffect(() => {
    if (orders.length === 0) return;
    const id = window.setInterval(() => {
      if (documentHidden()) return;
      setClockMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [orders.length]);

  useEffect(() => {
    let alive = true;
    let pollTimer: number | null = null;
    let sseTimer: number | null = null;
    let running = false;

    const load = async () => {
      if (!alive || running) return;
      if (documentHidden()) return;
      running = true;
      try {
        const rows = await window.api.kds.listFloorOrders();
        if (!alive) return;
        const next = Array.isArray(rows) ? rows : [];
        const fp = ordersFingerprint(next);
        putTabSnapshot(`orders:${waiterUserId ?? 0}`, next);
        if (fp !== fingerprintRef.current) {
          fingerprintRef.current = fp;
          setOrders(next);
        }
      } catch (e) {
        if (alive) {
          reportAppError(e, {
            fallback: t('waiterOrders.loadFailed'),
            key: 'waiterOrders.load',
          });
        }
      } finally {
        running = false;
        if (alive) setLoading(false);
      }
    };

    const poll = () => {
      void load().finally(() => {
        if (!alive) return;
        pollTimer = window.setTimeout(poll, boardPollMs());
      });
    };

    const onSse = (ev: Event) => {
      const uid = Number((ev as CustomEvent).detail?.userId);
      if (
        waiterUserId &&
        Number.isFinite(uid) &&
        uid > 0 &&
        uid !== Number(waiterUserId)
      ) {
        return;
      }
      if (sseTimer != null) window.clearTimeout(sseTimer);
      sseTimer = window.setTimeout(() => {
        sseTimer = null;
        void load();
      }, 200);
    };

    const onVis = () => {
      if (document.visibilityState !== 'visible') return;
      void load();
    };

    void load();
    pollTimer = window.setTimeout(poll, boardPollMs());
    window.addEventListener('pos:ticketsChanged', onSse);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      alive = false;
      if (pollTimer != null) window.clearTimeout(pollTimer);
      if (sseTimer != null) window.clearTimeout(sseTimer);
      window.removeEventListener('pos:ticketsChanged', onSse);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [t, waiterUserId]);

  if (loading && orders.length === 0) {
    // Title in place while the first list loads, so it does not jump.
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden">
        <div className="pos-page-head">
          <h2>{t('waiterOrders.title')}</h2>
        </div>
        <SkeletonList rows={3} label={t('waiterOrders.loading')} />
      </div>
    );
  }

  return (
    <div
      className={`flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden${
        waitedRef.current ? ' pos-reveal' : ''
      }`}
    >
      <div className="pos-page-head">
        <h2>{t('waiterOrders.title')}</h2>
        {orders.length ? (
          <span className="rounded-full bg-[color:var(--pos-surface-2)] px-2 py-0.5 text-xs font-semibold tabular-nums text-[color:var(--pos-fg-muted)]">
            {orders.length}
          </span>
        ) : null}
      </div>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain">
        {orders.length === 0 ? (
          <EmptyState
            title={t('waiterOrders.empty')}
            description={t('waiterOrders.emptyHint')}
          />
        ) : (
          <div className="grid w-full grid-cols-1 gap-3 min-[520px]:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {orders.map((order) => (
              <OrderCard key={order.ticketId} order={order} clockMs={clockMs} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
