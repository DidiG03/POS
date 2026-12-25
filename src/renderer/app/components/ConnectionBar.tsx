/**
 * The connection bar on phones and the web waiter (`lineSendState.ts`):
 *   - till out of reach (after missed checks in a row, `tillLooksDown`):
 *     calm amber "Offline – N orders saved on this phone, will send
 *     automatically";
 *   - back, with orders still waiting: "Sending…";
 *   - all sent: a brief green "All sent", then nothing.
 * Tapping it lists what is waiting. There is no resend button: "Try now"
 * asks the queue to send, and the queue sends each item under the key it
 * was saved with, so nothing is sent twice.
 */
import { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/ui/Modal';
import {
  offlineQueue,
  QUEUE_SYNCING_EVENT,
  type WaitingItem,
} from '../../utils/offlineQueue';
import { ALL_SENT_SHOW_MS, connectionBar } from '../../utils/lineSendState';
import { formatTimeShort } from '@shared/dateText';

const TONE = {
  offline: 'border-warning-line bg-warning-soft text-warning-on',
  sending: 'border-info-line bg-info-soft text-info-on',
  allSent: 'border-success-line bg-success-soft text-success-on',
} as const;

export const ConnectionBar = memo(function ConnectionBar({
  tillDown,
  waiting,
}: {
  tillDown: boolean;
  waiting: number;
}) {
  const { t } = useTranslation();
  const [syncing, setSyncing] = useState(false);
  const [emptiedAt, setEmptiedAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<WaitingItem[]>([]);
  const prevWaiting = useRef(waiting);

  useEffect(() => {
    const on = (e: Event) =>
      setSyncing(Boolean((e as CustomEvent).detail?.active));
    window.addEventListener(QUEUE_SYNCING_EVENT, on);
    return () => window.removeEventListener(QUEUE_SYNCING_EVENT, on);
  }, []);
  // "All sent" shows once the queue has emptied AND the bar knows the till
  // is back: the queue often replays before the next heartbeat says so.
  const emptiedWhileDown = useRef(0);
  useEffect(() => {
    const show = () => {
      const at = Date.now();
      setEmptiedAt(at);
      setNow(at);
      return window.setTimeout(() => setNow(Date.now()), ALL_SENT_SHOW_MS + 50);
    };
    let timer: number | undefined;
    if (prevWaiting.current > 0 && waiting === 0) {
      if (tillDown) emptiedWhileDown.current = Date.now();
      else timer = show();
    } else if (
      !tillDown &&
      waiting === 0 &&
      emptiedWhileDown.current &&
      Date.now() - emptiedWhileDown.current < 60_000
    ) {
      emptiedWhileDown.current = 0;
      timer = show();
    }
    prevWaiting.current = waiting;
    return () => window.clearTimeout(timer);
  }, [waiting, tillDown]);
  useEffect(() => {
    if (!open) return;
    void offlineQueue
      .listWaiting()
      .then(setItems)
      .catch(() => setItems([]));
  }, [open, waiting]);

  const bar = connectionBar({ tillDown, waiting, syncing, emptiedAt, now });
  if (bar.kind === 'hidden') return null;
  const text =
    bar.kind === 'offline'
      ? bar.waiting > 0
        ? t('connection.offlineSaved', { count: bar.waiting })
        : t('connection.offline')
      : bar.kind === 'sending'
        ? t('connection.sending', { count: bar.waiting })
        : t('connection.allSent');
  return (
    <>
      <div
        role="status"
        aria-live="polite"
        data-testid="connection-bar"
        data-kind={bar.kind}
        className={`flex items-center justify-center gap-2 border-b px-4 py-1.5 text-xs font-medium ${TONE[bar.kind]}`}
      >
        <span aria-hidden>
          {bar.kind === 'offline' ? '⚠' : bar.kind === 'sending' ? '↻' : '✓'}
        </span>
        <span className="min-w-0">{text}</span>
        {bar.kind !== 'allSent' && waiting > 0 ? (
          <button
            type="button"
            className="shrink-0 rounded border border-current/40 px-2 py-0.5"
            onClick={() => setOpen(true)}
          >
            {t('connection.show')}
          </button>
        ) : null}
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('connection.waitingTitle', { count: items.length })}
      >
        <p className="mb-2 text-ui text-[color:var(--pos-fg-muted)]">
          {t('connection.waitingHelp')}
        </p>
        <ul
          className="max-h-[50vh] space-y-2 overflow-auto"
          data-testid="waiting-list"
        >
          {items.map((it) => (
            <li
              key={it.id}
              className="rounded-lg border border-white/10 px-3 py-2 text-ui"
            >
              <div className="font-semibold">
                {[it.area, it.table].filter(Boolean).join(' · ') ||
                  t('connection.noTable')}{' '}
                <span className="font-normal text-[color:var(--pos-fg-muted)]">
                  · {t(`connection.op.${it.op}`, { defaultValue: it.op })} ·{' '}
                  {formatTimeShort(it.createdAt)}
                </span>
              </div>
              {it.lines.length ? <div>{it.lines.join(', ')}</div> : null}
              {it.attempts > 0 ? (
                <div className="text-xs text-[color:var(--pos-fg-muted)]">
                  {t('connection.attempts', { count: it.attempts })}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex justify-end">
          <button
            type="button"
            className="pos-btn"
            disabled={syncing}
            onClick={() => {
              window.dispatchEvent(new Event('pos:reconnect'));
              void offlineQueue.sync().catch(() => undefined);
            }}
          >
            {syncing ? t('connection.sendingNow') : t('connection.tryNow')}
          </button>
        </div>
      </Modal>
    </>
  );
});
