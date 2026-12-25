import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSessionStore } from '../../stores/session';
import { useLicenseCapabilities } from '../../stores/licenseCapabilities';
import {
  NotificationsInbox,
  emitNotificationsUnread,
  notificationsInboxCached,
} from '../../components/NotificationsInbox';
import { IconBell } from '../../components/icons';
import { EmptyState, SkeletonGroupList } from '../../components/ui';
import { reportAppError } from '../../utils/reportAppError';

export default function NotificationsPage() {
  const { t } = useTranslation();
  const user = useSessionStore((s) => s.user);
  const hasTables = useLicenseCapabilities((s) => s.hasTables);
  const [unreadCount, setUnreadCount] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);
  // Seen before in this session: no skeleton, the inbox paints its last
  // lists at once.
  const [ready, setReady] = useState(() =>
    user ? notificationsInboxCached(user.id, hasTables) : false,
  );
  const onCount = useCallback((n: number) => {
    setUnreadCount(n);
  }, []);
  // Fade the lists in only when they arrive after a wait; from memory they
  // simply appear.
  const [waited, setWaited] = useState(false);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const onReady = useCallback(() => {
    if (!readyRef.current) setWaited(true);
    setReady(true);
  }, []);

  const firstUser = useRef(user?.id);
  useEffect(() => {
    if (firstUser.current === user?.id) return;
    firstUser.current = user?.id;
    setReady(false);
  }, [user?.id]);

  if (!user) {
    return (
      <EmptyState icon={<IconBell />} title={t('common.noNotifications')} />
    );
  }

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden">
      {/* The title stays put while the lists load, so nothing jumps. */}
      <div className="pos-page-head">
        <h2>{t('layout.notifications')}</h2>
        {ready && unreadCount > 0 ? (
          <button
            className="rounded px-1 text-xs font-medium text-[color:var(--pos-fg-muted)] hover:text-[color:var(--pos-fg)]"
            style={{ minHeight: 0 }}
            type="button"
            onClick={async () => {
              try {
                await window.api.notifications.markAllRead(user.id);
                setUnreadCount(0);
                emitNotificationsUnread(0);
                setRefreshKey((n) => n + 1);
              } catch (e) {
                reportAppError(e, {
                  fallback: t('common.actionFailed'),
                  key: `notifications.markAll:${user.id}`,
                });
              }
            }}
          >
            {t('common.markAllRead')}
          </button>
        ) : null}
      </div>
      {!ready ? <SkeletonGroupList label={t('common.loading')} /> : null}
      <div
        className={
          ready
            ? `min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain${
                waited ? ' pos-reveal' : ''
              }`
            : 'hidden'
        }
        aria-hidden={!ready}
      >
        <NotificationsInbox
          key={user.id}
          userId={user.id}
          admin={String(user.role || '').toUpperCase() === 'ADMIN'}
          hasTables={hasTables}
          refreshKey={refreshKey}
          onCount={onCount}
          onReady={onReady}
        />
      </div>
    </div>
  );
}
