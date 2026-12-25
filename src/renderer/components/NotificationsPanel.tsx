import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  foldNotificationsByDay,
  formatNotificationTime,
  notificationHref,
  parseNotification,
  type NotificationDay,
  type NotificationTone,
  type ParsedNotification,
} from '@shared/notificationDisplay';
import { EmptyState, cn } from './ui';
import {
  IconBell,
  IconChevronRight,
  IconClock,
  IconLock,
  IconPlus,
  IconPrinter,
  IconReceipt,
  IconTables,
} from './icons';

export type NotificationRow = {
  id: number;
  type?: string;
  message: string;
  readAt: string | null;
  createdAt: string;
};

const DAY_KEY: Record<NotificationDay, string> = {
  today: 'inbox.dayToday',
  yesterday: 'inbox.dayYesterday',
  earlier: 'inbox.dayEarlier',
};

/** The small icon tile on each row: what it is about, coloured by how bad. */
function rowIcon(parsed: ParsedNotification) {
  if (/print/i.test(parsed.titleKey)) return IconPrinter;
  switch (parsed.kind) {
    case 'fiscal':
      return IconReceipt;
    case 'security':
      return IconLock;
    case 'ticket':
      return IconTables;
    case 'shift':
      return IconClock;
    case 'request':
      return IconPlus;
    default:
      return IconBell;
  }
}

const TONE_TILE: Record<NotificationTone, string> = {
  danger: 'pos-notif-icon--danger',
  warn: 'pos-notif-icon--warn',
  neutral: '',
};

export function NotificationsPanel({
  items,
  empty,
  admin = true,
  onNavigate,
}: {
  items: NotificationRow[];
  empty?: string;
  admin?: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  // Fiscal problems need someone to act (check easyPos, fix a setting), so
  // they sit on top whatever their age; everything else goes by day.
  const { pinned, days } = useMemo(() => {
    const isAction = (n: NotificationRow) =>
      parseNotification(n.message, n.type).kind === 'fiscal';
    return {
      pinned: foldNotificationsByDay(items.filter(isAction)).flatMap(
        (g) => g.items,
      ),
      days: foldNotificationsByDay(items.filter((n) => !isAction(n))),
    };
  }, [items]);

  if (!items.length) {
    return (
      <EmptyState
        compact
        icon={<IconBell />}
        title={empty || t('inbox.allCaughtUp')}
        description={empty ? undefined : t('inbox.allCaughtUpHint')}
      />
    );
  }

  return (
    <div className="space-y-4">
      {pinned.length ? (
        <section>
          <div className="pos-section-label mb-2">{t('inbox.needsAction')}</div>
          <ul className="pos-notif-list">
            {pinned.map((entry) => (
              <NotificationLine
                key={entry.row.id}
                row={entry.row}
                count={entry.count}
                unread={entry.unread}
                admin={admin}
                onNavigate={onNavigate}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {days.map((group) => (
        <section key={group.day}>
          <div className="pos-section-label mb-2">{t(DAY_KEY[group.day])}</div>
          <ul className="pos-notif-list">
            {group.items.map((entry) => (
              <NotificationLine
                key={entry.row.id}
                row={entry.row}
                count={entry.count}
                unread={entry.unread}
                admin={admin}
                onNavigate={onNavigate}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function NotificationLine({
  row,
  count,
  unread,
  admin,
  onNavigate,
}: {
  row: NotificationRow;
  count: number;
  unread: boolean;
  admin: boolean;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const parsed = parseNotification(row.message, row.type);
  const href = notificationHref(parsed, { createdAt: row.createdAt, admin });
  const [open, setOpen] = useState(false);
  const title = t(parsed.titleKey, parsed.titleParams);
  const summary = parsed.summaryKey
    ? t(parsed.summaryKey, parsed.summaryParams)
    : '';
  const extras = parsed.summaryParams?.extras
    ? String(parsed.summaryParams.extras)
    : '';
  const Icon = rowIcon(parsed);
  const time = formatNotificationTime(row.createdAt, t, Date.now(), true);

  const onPress = () => {
    if (href) {
      navigate(`${href.pathname}${href.search}`);
      onNavigate?.();
      return;
    }
    if (parsed.detail || summary) setOpen((v) => !v);
  };

  return (
    <li className={cn('pos-notif-row', unread && 'pos-notif-row--unread')}>
      <button
        type="button"
        className="pos-notif-hit"
        onClick={onPress}
        aria-expanded={!href ? open : undefined}
        aria-label={[title, parsed.where, time].filter(Boolean).join(' · ')}
      >
        <span className={cn('pos-notif-icon', TONE_TILE[parsed.tone])}>
          <Icon className="size-4" />
        </span>
        {/* Two lines, like a mail inbox: what and when, then the one-line
            gist with the place in front. The full text is a tap away. */}
        <span className="min-w-0 flex-1">
          <span className="pos-notif-line1">
            <span className="pos-notif-title">{title}</span>
            {count > 1 ? (
              <span className="pos-notif-count">×{count}</span>
            ) : null}
            <span className="pos-notif-time">{time}</span>
          </span>
          {summary || parsed.where ? (
            <span className="pos-notif-summary">
              {[
                // The place in front, unless the sentence already names it.
                parsed.where && !summary.includes(parsed.where)
                  ? parsed.where
                  : '',
                summary + (extras ? ` · ${extras}` : ''),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          ) : null}
        </span>
        {unread ? <span className="pos-notif-dot" aria-hidden /> : null}
        {href ? (
          <IconChevronRight className="size-4 shrink-0 self-center text-[color:var(--pos-fg-muted)]" />
        ) : null}
      </button>
      {href && parsed.detail ? (
        // The row itself opens the linked page, so the text has its own button.
        <button
          type="button"
          className="pos-notif-more"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t('inbox.hideDetails') : t('inbox.showDetails')}
        </button>
      ) : null}
      {open ? (
        // Tapped open: the whole sentence, then the stored text if any.
        <div className="pos-notif-detail">
          {summary ? <p className="pos-notif-full">{summary}</p> : null}
          {parsed.detail ? (
            <p className="pos-notif-raw">{parsed.detail}</p>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
