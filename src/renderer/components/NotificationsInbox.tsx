import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatNotificationTime } from '@shared/notificationDisplay';
import { NotificationsPanel, type NotificationRow } from './NotificationsPanel';
import { Button } from './ui/Button';
import { SpinnerGlyph } from './SpinnerGlyph';
import { reportAppError } from '../utils/reportAppError';
import { EmptyState } from './ui/Surface';
import { IconPrinter } from './icons';
import { peekTabSnapshot, putTabSnapshot } from '../utils/tabSnapshot';

const listKey = (userId: number) => `notif:list:${userId}`;
const requestsKey = (userId: number) => `notif:requests:${userId}`;
const PRINT_JOBS_KEY = 'notif:printJobs';

/** True when this inbox has been shown before in this session. */
export function notificationsInboxCached(
  userId: number,
  hasTables: boolean,
): boolean {
  return (
    peekTabSnapshot(listKey(userId)) !== undefined &&
    (!hasTables || peekTabSnapshot(requestsKey(userId)) !== undefined)
  );
}

export function emitNotificationsUnread(count: number): void {
  try {
    window.dispatchEvent(
      new CustomEvent('pos:notificationsUnread', { detail: { count } }),
    );
  } catch {
    // ignore
  }
}

export function NotificationsInbox({
  userId,
  admin = false,
  hasTables = false,
  compact = false,
  refreshKey = 0,
  onCount,
  onNavigate,
  onReady,
}: {
  userId: number;
  admin?: boolean;
  hasTables?: boolean;
  compact?: boolean;
  refreshKey?: number;
  onCount?: (n: number) => void;
  onNavigate?: () => void;
  /** Fires once the first fetch for this inbox has finished. */
  onReady?: () => void;
}) {
  // Shown before: paint the last lists at once and refresh behind them,
  // instead of a spinner or skeleton on every visit.
  const [listReady, setListReady] = useState(
    () => peekTabSnapshot(listKey(userId)) !== undefined,
  );
  const [requestsReady, setRequestsReady] = useState(
    () => !hasTables || peekTabSnapshot(requestsKey(userId)) !== undefined,
  );
  const ready = listReady && requestsReady;
  const readySent = useRef(false);
  const onListReady = useCallback(() => setListReady(true), []);
  const onRequestsReady = useCallback(() => setRequestsReady(true), []);

  useEffect(() => {
    if (!ready || readySent.current) return;
    readySent.current = true;
    onReady?.();
  }, [ready, onReady]);

  return (
    <>
      {!ready && compact ? (
        <div className="flex items-center justify-center py-8">
          <SpinnerGlyph className="size-5 text-[color:var(--pos-fg-muted)]" />
        </div>
      ) : null}
      <div className={ready ? undefined : 'hidden'} aria-hidden={!ready}>
        {/* Things someone has to act on come first: a colleague's request
            used to sit below every "item voided" alert. */}
        {hasTables ? (
          <OwnerRequests
            userId={userId}
            refreshKey={refreshKey}
            onReady={onRequestsReady}
          />
        ) : null}
        <PrinterJobs refreshKey={refreshKey} />
        <NotificationsList
          userId={userId}
          admin={admin}
          refreshKey={refreshKey}
          onCount={onCount}
          onNavigate={onNavigate}
          onReady={onListReady}
        />
      </div>
    </>
  );
}

function NotificationsList({
  userId,
  admin = false,
  refreshKey = 0,
  onCount,
  onNavigate,
  onReady,
}: {
  userId: number;
  admin?: boolean;
  refreshKey?: number;
  onCount?: (n: number) => void;
  onNavigate?: () => void;
  onReady?: () => void;
}) {
  const [items, setItems] = useState<NotificationRow[]>(
    () => peekTabSnapshot<NotificationRow[]>(listKey(userId)) ?? [],
  );
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const onCountRef = useRef(onCount);
  onCountRef.current = onCount;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      let all: unknown;
      try {
        all = await window.api.notifications.list(userId);
      } catch {
        // Offline: keep what is shown and the badge's last count; an empty
        // list here used to zero the badge.
        if (!cancelled) onReadyRef.current?.();
        return;
      }
      if (cancelled) return;
      const rows = Array.isArray(all) ? all : [];
      putTabSnapshot(listKey(userId), rows);
      setItems(rows);
      const unread = rows.filter((n) => !n?.readAt).length;
      onCountRef.current?.(unread);
      emitNotificationsUnread(unread);
      onReadyRef.current?.();
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey]);

  const filtered = items.filter(
    (n) => !/requested to add items/i.test(n.message),
  );
  return (
    <NotificationsPanel
      items={filtered}
      admin={admin}
      onNavigate={onNavigate}
    />
  );
}

function OwnerRequests({
  userId,
  refreshKey = 0,
  onReady,
}: {
  userId: number;
  refreshKey?: number;
  onReady?: () => void;
}) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<
    Array<{
      id: number;
      area: string;
      tableLabel: string;
      requesterId: number;
      items: any[];
      note?: string | null;
      createdAt: string;
    }>
  >(() => peekTabSnapshot<any[]>(requestsKey(userId)) ?? []);
  // A tablet on shaky Wi-Fi gets double-tapped. Without this the same request
  // is decided twice, and the second decision runs against a row the host has
  // already moved on from.
  const [deciding, setDeciding] = useState<number | null>(null);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await window.api.requests.listForOwner(userId).catch(() => []);
      if (cancelled) return;
      putTabSnapshot(requestsKey(userId), r);
      setRows(r);
      onReadyRef.current?.();
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, refreshKey]);

  if (!rows.length) return null;
  return (
    <section className="mb-4">
      <div className="pos-section-label mb-2 flex items-center gap-2">
        <span>{t('layout.orderRequests')}</span>
        <span className="pos-notif-count !bg-warning-soft !text-warning">
          {rows.length}
        </span>
      </div>
      <ul className="pos-notif-list">
        {rows.map((r) => (
          <li key={r.id} className="px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 truncate text-ui font-medium">
                {t('layout.requestNumber', {
                  area: r.area,
                  table: r.tableLabel,
                  id: r.id,
                })}
              </div>
              <span className="shrink-0 text-2xs tabular-nums text-[color:var(--pos-fg-muted)]">
                {formatNotificationTime(r.createdAt, t)}
              </span>
            </div>
            {r.note && (
              <div className="mt-0.5 text-xs text-[color:var(--pos-fg-muted)]">
                {r.note}
              </div>
            )}
            <div className="mt-1.5 text-xs">
              {Array.isArray(r.items) && r.items.length ? (
                <ul className="space-y-0.5">
                  {r.items.map((it: any, idx: number) => (
                    <li key={idx} className="flex justify-between gap-2">
                      <span className="truncate">
                        {String(it.name || t('common.item'))}
                      </span>
                      <span className="shrink-0 tabular-nums text-[color:var(--pos-fg-muted)]">
                        ×{Number(it.qty || 1)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState compact title={t('common.noItems')} />
              )}
            </div>
            <div className="mt-2 flex gap-2">
              <Button
                size="sm"
                variant="primary"
                disabled={deciding != null}
                onClick={async () => {
                  if (deciding != null) return;
                  setDeciding(r.id);
                  try {
                    await window.api.requests.approve(r.id, userId);
                    setRows((prev) => prev.filter((x) => x.id !== r.id));
                  } catch (e) {
                    reportAppError(e, {
                      fallback: t('layout.requestDecideFailed'),
                      key: `requests.approve:${r.id}`,
                    });
                  } finally {
                    setDeciding(null);
                  }
                }}
              >
                {t('common.approve')}
              </Button>
              <Button
                size="sm"
                disabled={deciding != null}
                onClick={async () => {
                  if (deciding != null) return;
                  setDeciding(r.id);
                  try {
                    await window.api.requests.reject(r.id, userId);
                    setRows((prev) => prev.filter((x) => x.id !== r.id));
                  } catch (e) {
                    reportAppError(e, {
                      fallback: t('layout.requestDecideFailed'),
                      key: `requests.reject:${r.id}`,
                    });
                  } finally {
                    setDeciding(null);
                  }
                }}
              >
                {t('common.reject')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Kitchen slips that did not print yet, with Reprint (`printJobs.ts`). */
function PrinterJobs({ refreshKey = 0 }: { refreshKey?: number }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState<import('@shared/ipc').StationPrintJobDTO[]>(
    () => peekTabSnapshot(PRINT_JOBS_KEY) ?? [],
  );
  const [busy, setBusy] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const list = window.api.print?.listStationJobs;
    if (!list) return;
    (async () => {
      const r = await list().catch(() => []);
      if (cancelled) return;
      const next = Array.isArray(r) ? r : [];
      putTabSnapshot(PRINT_JOBS_KEY, next);
      setRows(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (!rows.length) return null;

  const reprintOne = async (id: number) => {
    const reprint = window.api.print?.reprintStationJob;
    if (!reprint) return;
    const res = await reprint(id);
    if (!res?.ok) throw new Error(res?.error || '');
    setRows((prev) => prev.filter((x) => x.id !== id));
  };

  return (
    <section className="mb-4">
      <div className="pos-section-label mb-2 flex items-center gap-2">
        <span>{t('layout.printerJobs')}</span>
        <span className="pos-notif-count !bg-danger-soft !text-danger">
          {rows.length}
        </span>
        <span className="flex-1" />
        {rows.length > 1 ? (
          // One tap for the lot after the printer comes back, instead of
          // a button per slip.
          <Button
            size="sm"
            variant="ghost"
            className="pos-notif-action"
            disabled={busy != null}
            loading={busy === -1}
            onClick={async () => {
              if (busy != null) return;
              setBusy(-1);
              try {
                for (const r of rows) await reprintOne(r.id);
              } catch (e) {
                reportAppError(e, {
                  fallback: t('layout.printerJobReprintFailed'),
                  key: 'print.reprintAll',
                });
              } finally {
                setBusy(null);
              }
            }}
          >
            {t('inbox.reprintAll')}
          </Button>
        ) : null}
      </div>
      <ul className="pos-notif-list">
        {rows.map((r) => (
          <li key={r.id} className="pos-notif-row pos-notif-row--unread">
            <div className="pos-notif-hit !cursor-default hover:!bg-transparent">
              <span className="pos-notif-icon pos-notif-icon--danger">
                <IconPrinter className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="pos-notif-line1">
                  <span className="pos-notif-title">
                    {[r.area, r.tableLabel].filter(Boolean).join(' ')}
                    {r.voidSlip ? ` · ${t('layout.printerJobVoid')}` : ''}
                    {(r as { kind?: string }).kind === 'receipt'
                      ? ` · ${t('layout.printerJobReceipt')}`
                      : ''}
                  </span>
                  <span className="pos-notif-time">
                    {formatNotificationTime(r.sentAt, t, Date.now(), true)}
                  </span>
                </span>
                <span className="pos-notif-summary">
                  {[
                    r.items.map((it) => `${it.qty}× ${it.name}`).join(', '),
                    (r.status === 'RETRY'
                      ? t('layout.printerJobWaiting', {
                          printer:
                            r.printerName || t('layout.printerJobPrinter'),
                        })
                      : t('layout.printerJobFailed', {
                          printer:
                            r.printerName || t('layout.printerJobPrinter'),
                        })
                    ).replace(/\.$/, ''),
                  ].join(' · ')}
                </span>
              </span>
              <Button
                size="sm"
                className="pos-notif-action"
                disabled={busy != null}
                loading={busy === r.id}
                onClick={async () => {
                  if (busy != null) return;
                  setBusy(r.id);
                  try {
                    await reprintOne(r.id);
                  } catch (e) {
                    reportAppError(e, {
                      fallback: t('layout.printerJobReprintFailed'),
                      key: `print.reprint:${r.id}`,
                    });
                  } finally {
                    setBusy(null);
                  }
                }}
              >
                {t('layout.printerJobReprint')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
