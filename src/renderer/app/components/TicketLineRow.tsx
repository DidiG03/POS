import {
  memo,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconCheck,
  IconCheckDouble,
  IconCircle,
  IconClose,
  IconEdit,
  IconFlame,
  IconHeart,
  IconPause,
  IconRefresh,
  IconTrash,
} from '../../components/icons';
import type { TicketLine } from '../../stores/ticket';
import { useFavourites } from '../../stores/favourites';
import { useSessionStore } from '../../stores/session';
import { LINE_STATE_LOOK, type LineSendState } from '../../utils/lineSendState';

/** Drawn icons, not emoji or text glyphs, so the chip matches the rest of the app. */
const STATE_ICON: Record<LineSendState, typeof IconCheck> = {
  NOT_SENT: IconCircle,
  QUEUED: IconPause,
  SENDING: IconRefresh,
  SENT: IconCheck,
  IN_KITCHEN: IconFlame,
  DONE: IconCheckDouble,
};

const TONE: Record<string, string> = {
  muted: 'text-[color:var(--pos-fg-muted)]',
  amber: 'text-warning',
  sky: 'text-info',
  green: 'text-success',
};

/** Icon and word for the line's state; tap for what it means. */
const LineStateChip = memo(function LineStateChip({
  state,
}: {
  state: LineSendState;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const look = LINE_STATE_LOOK[state];
  const Icon = STATE_ICON[state];
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        data-testid="line-state"
        data-state={state}
        className={`inline-flex !min-h-0 items-center gap-1 py-0.5 text-2xs font-semibold uppercase tracking-wide ${TONE[look.tone]}`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        <Icon
          className={`size-3.5 shrink-0 ${state === 'SENDING' ? 'animate-spin' : ''}`}
        />
        {t(`order.lineState.${state}`)}
      </button>
      {open ? (
        <span className="mt-0.5 max-w-[16rem] text-2xs font-normal normal-case tracking-normal text-[color:var(--pos-fg-muted)]">
          {t(`order.lineStateHelp.${state}`)}
        </span>
      ) : null}
    </span>
  );
});

function lineAcceptsComment(
  line: { voided?: boolean; staged?: boolean },
  ticketOpen: boolean,
  requestOnly: boolean,
): boolean {
  if (line.voided) return false;
  const dimmed = ticketOpen && !line.staged;
  if (dimmed && !(requestOnly && line.staged)) return false;
  return true;
}

/** Width of the red button a left swipe uncovers. */
const SWIPE_ACTION_PX = 92;
/** Event that closes every other swiped-open line. */
const SWIPE_OPEN_EVENT = 'pos:ticketLineSwipeOpen';

/**
 * Swipe a line left to uncover its Remove / Void button, as in iOS lists.
 * Touch and pen only (a mouse has the tap menu). The row keeps
 * `touch-action: pan-y`, so a vertical drag still scrolls the ticket; a
 * drag only counts once it is clearly sideways. One line is open at a time.
 */
function useSwipeReveal(id: string, enabled: boolean) {
  const fgRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const drag = useRef<{
    x: number;
    y: number;
    pid: number;
    mode: 'undecided' | 'x' | 'y';
    base: number;
  } | null>(null);
  const justSwiped = useRef(false);

  const settleTimer = useRef<number | null>(null);
  const place = (px: number, animate: boolean) => {
    const el = fgRef.current;
    if (!el) return;
    el.style.transition = animate ? 'transform 180ms ease-out' : 'none';
    el.style.transform = px ? `translateX(${px}px)` : '';
    // The red button shows only while the row is moved off it (the row is
    // see-through at rest so its normal and selected looks stay as they are).
    const box = el.parentElement;
    if (!box) return;
    if (settleTimer.current != null) window.clearTimeout(settleTimer.current);
    if (px) box.dataset.swiping = '1';
    else if (animate) {
      settleTimer.current = window.setTimeout(() => {
        delete box.dataset.swiping;
      }, 200);
    } else delete box.dataset.swiping;
  };

  useEffect(() => {
    const onOther = (e: Event) => {
      if ((e as CustomEvent<string>).detail === id) return;
      setOpen(false);
      place(0, true);
    };
    window.addEventListener(SWIPE_OPEN_EVENT, onOther);
    return () => window.removeEventListener(SWIPE_OPEN_EVENT, onOther);
  }, [id]);

  useEffect(() => {
    if (!enabled && open) {
      setOpen(false);
      place(0, false);
    }
  }, [enabled, open]);

  const close = () => {
    setOpen(false);
    place(0, true);
  };

  const handlers = enabled
    ? {
        onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
          // A touch swipe usually ends without a click, so the flag from the
          // last one must not swallow this tap.
          justSwiped.current = false;
          if (e.pointerType === 'mouse') return;
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            pid: e.pointerId,
            mode: 'undecided',
            base: open ? -SWIPE_ACTION_PX : 0,
          };
        },
        onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
          const d = drag.current;
          if (!d || d.pid !== e.pointerId) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (d.mode === 'undecided') {
            if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
            d.mode = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
            if (d.mode === 'x') {
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Still works without capture.
              }
            }
          }
          if (d.mode !== 'x') return;
          const px = Math.max(-SWIPE_ACTION_PX * 1.4, Math.min(0, d.base + dx));
          place(px, false);
        },
        onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
          const d = drag.current;
          drag.current = null;
          if (!d || d.pid !== e.pointerId || d.mode !== 'x') return;
          justSwiped.current = true;
          const px = Math.min(0, d.base + (e.clientX - d.x));
          const next = px < -SWIPE_ACTION_PX / 2;
          setOpen(next);
          place(next ? -SWIPE_ACTION_PX : 0, true);
          if (next) {
            window.dispatchEvent(
              new CustomEvent(SWIPE_OPEN_EVENT, { detail: id }),
            );
          }
        },
        onPointerCancel: () => {
          drag.current = null;
          place(open ? -SWIPE_ACTION_PX : 0, true);
        },
      }
    : {};

  /** True (and reset) when this click ends a swipe or closes an open row. */
  const consumeClick = () => {
    if (justSwiped.current) {
      justSwiped.current = false;
      return true;
    }
    if (open) {
      close();
      return true;
    }
    return false;
  };

  return { fgRef, open, handlers, consumeClick, close };
}

export const TicketLineRow = memo(function TicketLineRow({
  line,
  formatAmount,
  isTableOpen,
  showRequestOnly,
  hasTables,
  selected,
  onToggleSelect,
  onIncrement,
  onDecrement,
  onRemove,
  onVoid,
  onNoteChange,
  sendState = null,
}: {
  line: TicketLine;
  /** Where this line is: not sent … done in the kitchen (`lineSendState`). */
  sendState?: LineSendState | null;
  formatAmount: (n: number) => string;
  isTableOpen: boolean;
  showRequestOnly: boolean;
  hasTables: boolean;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onIncrement: (id: string) => void;
  onDecrement: (id: string) => void;
  onRemove: (id: string) => void;
  onVoid: (line: TicketLine) => void;
  onNoteChange: (id: string, note: string) => void;
}) {
  const { t } = useTranslation();
  const dimmed = (isTableOpen && !line.staged) || line.paid === true;
  const isVoided = line.voided === true;
  const isPaid = line.paid === true;
  // Its Send is still queued on this phone: not on the till's bill yet.
  const isPending = line.pending === true && !isVoided && !isPaid;
  const canSelect =
    hasTables && lineAcceptsComment(line, isTableOpen, showRequestOnly);
  const canEditNote = hasTables && !isVoided && Boolean(line.staged);
  const noteText = String(line.note || '').trim();
  const hasNote = Boolean(noteText);
  const noteLocked = Boolean(
    isVoided || (dimmed && !(showRequestOnly && line.staged)),
  );
  // Qty +/- belongs on unsent lines, including the first add before the
  // table is marked open (and counter tickets with no table at all).
  const showQtyStepper =
    !showRequestOnly && Boolean(line.staged) && !isVoided && !isPaid;

  // What the line's own action is, if any: take an unsent line off, or
  // void one the kitchen already has.
  const action: 'remove' | 'void' | null = (() => {
    if (isTableOpen && !showRequestOnly) {
      if (isVoided || isPending) return null;
      return line.staged ? 'remove' : 'void';
    }
    if ((showRequestOnly && !line.staged) || isVoided) return null;
    return 'remove';
  })();

  // A compact row; tapping it opens its actions underneath (qty, note,
  // remove or void) instead of a stepper and a bin on every line, which
  // fitted three lines on a tablet and put Void one slip of a thumb away.
  // A line that takes comments opens by being selected (the Comments
  // category writes to it); any other line keeps its own open state.
  // Favourites live here as well as on the menu tile: on a phone the tile
  // shows a heart only once an item is a favourite, so this is where you
  // add one.
  const userId = useSessionStore((s) => s.user?.id ?? null);
  const isFav = useFavourites((s) =>
    userId != null && line.sku
      ? (s.byUser[String(userId)] || []).includes(line.sku)
      : false,
  );
  const toggleFav = useFavourites((s) => s.toggle);
  const canFav = userId != null && Boolean(line.sku) && !isVoided;
  const [openLocal, setOpenLocal] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const hasActions = showQtyStepper || canEditNote || action != null;
  const expanded = canSelect ? selected : openLocal;
  const showNoteField =
    hasTables && canEditNote && selected && !noteLocked && noteOpen;
  const showNoteText = hasTables && hasNote && !showNoteField;
  const strike = isVoided ? 'line-through decoration-2' : '';

  const swipeEnabled =
    !expanded && (action === 'remove' || (action === 'void' && !isPaid));
  const swipe = useSwipeReveal(line.id, swipeEnabled);

  return (
    <div className="ticket-line-swipe">
      {swipeEnabled ? (
        <button
          type="button"
          className="ticket-line-swipe-action"
          tabIndex={swipe.open ? 0 : -1}
          aria-hidden={!swipe.open}
          data-haptic={action === 'void' ? 'heavy' : 'medium'}
          onClick={() => {
            swipe.close();
            if (action === 'remove') onRemove(line.id);
            else onVoid(line);
          }}
        >
          {action === 'remove' ? (
            <IconClose className="size-5" />
          ) : (
            <IconTrash className="size-5" />
          )}
          <span>
            {action === 'remove' ? t('common.remove') : t('order.voidTitle')}
          </span>
        </button>
      ) : null}
      <div
        ref={swipe.fgRef}
        role="group"
        aria-label={line.name}
        aria-expanded={hasActions ? expanded : undefined}
        className={`ticket-line ticket-line-swipe-fg px-2.5 py-2 ${isVoided ? 'opacity-60' : ''} ${
          expanded ? 'ticket-line--selected' : ''
        } ${canSelect || hasActions ? 'ticket-line--selectable cursor-pointer' : ''}`}
        {...swipe.handlers}
        onClick={() => {
          if (swipe.consumeClick()) return;
          if (canSelect) {
            if (selected) setNoteOpen(false);
            onToggleSelect(line.id);
            return;
          }
          if (hasActions) setOpenLocal((v) => !v);
        }}
      >
        <div className="flex items-start gap-2.5">
          <span
            className={`ticket-line-qty ${dimmed ? 'ticket-line-qty--muted' : ''} ${strike}`}
            aria-label={`×${line.qty}`}
          >
            {line.qty}
          </span>
          <div className="min-w-0 flex-1 pt-0.5">
            <div
              className={`${dimmed ? 'ticket-line-muted' : ''} line-clamp-2 font-medium leading-snug ${strike}`}
            >
              {line.name}
            </div>
            {isPaid || (sendState && hasTables) || isPending || showNoteText ? (
              <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                {isPaid ? (
                  <span className="text-2xs font-semibold uppercase tracking-wide text-success">
                    {t('order.seatPaid')}
                  </span>
                ) : sendState && hasTables ? (
                  <LineStateChip state={sendState} />
                ) : isPending ? (
                  <span className="text-2xs font-semibold uppercase tracking-wide text-warning">
                    {t('order.linePending')}
                  </span>
                ) : null}
                {showNoteText ? (
                  <span
                    className={`min-w-0 break-words text-xs leading-snug text-[color:var(--pos-fg-muted)] ${strike}`}
                  >
                    {noteText}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          <div
            className={`shrink-0 pt-0.5 font-semibold tabular-nums ${dimmed ? 'ticket-line-muted' : ''} ${strike}`}
          >
            {formatAmount(line.unitPrice * line.qty)}
          </div>
        </div>
        {expanded && hasActions ? (
          <div
            className="mt-2 flex flex-wrap items-center gap-2 sm:pl-[2.375rem]"
            onClick={(e) => e.stopPropagation()}
          >
            {showQtyStepper ? (
              <div className="ticket-line-stepper">
                <button
                  type="button"
                  className="ticket-line-btn"
                  data-haptic="light"
                  onClick={() => onDecrement(line.id)}
                  disabled={line.qty === 1}
                  aria-label={t('order.qtyLess')}
                >
                  −
                </button>
                <span className="min-w-6 text-center font-semibold tabular-nums">
                  {line.qty}
                </span>
                <button
                  type="button"
                  className="ticket-line-btn"
                  data-haptic="light"
                  onClick={() => onIncrement(line.id)}
                  disabled={line.qty >= 100}
                  aria-label={t('order.qtyMore')}
                >
                  +
                </button>
              </div>
            ) : null}
            {canEditNote && !noteLocked ? (
              <button
                type="button"
                className="ticket-line-action ticket-line-action--icon"
                aria-pressed={showNoteField}
                aria-label={t('order.addLineNote')}
                title={t('order.addLineNote')}
                onClick={() => {
                  if (!selected) onToggleSelect(line.id);
                  setNoteOpen((v) => !v);
                }}
              >
                <IconEdit className="size-4" />
              </button>
            ) : null}
            {canFav ? (
              <button
                type="button"
                className={`ticket-line-action ticket-line-action--icon${
                  isFav ? ' ticket-line-action--fav' : ''
                }`}
                aria-pressed={isFav}
                aria-label={
                  isFav
                    ? t('order.favouriteRemoveTitle')
                    : t('order.favouriteAddTitle')
                }
                title={
                  isFav
                    ? t('order.favouriteRemoveTitle')
                    : t('order.favouriteAddTitle')
                }
                onClick={() => {
                  if (userId != null) toggleFav(userId, line.sku);
                }}
              >
                <IconHeart
                  className={`size-4 ${isFav ? 'fill-current' : ''}`}
                />
              </button>
            ) : null}
            <span className="flex-1" />
            {action === 'remove' ? (
              <button
                type="button"
                className="ticket-line-action"
                onClick={() => onRemove(line.id)}
                aria-label={t('common.remove')}
              >
                <IconClose className="size-4" />
                {t('common.remove')}
              </button>
            ) : action === 'void' ? (
              <button
                type="button"
                data-haptic="heavy"
                className="ticket-line-action ticket-line-action--danger"
                disabled={isPaid}
                onClick={() => {
                  if (isPaid) return;
                  setOpenLocal(false);
                  onVoid(line);
                }}
                title={
                  isPaid ? t('order.voidBlockedPaid') : t('order.voidTitle')
                }
                aria-label={t('order.voidTitle')}
              >
                <IconTrash className="size-4" />
                {t('order.voidTitle')}
              </button>
            ) : null}
          </div>
        ) : null}
        {showNoteField ? (
          <input
            className="mt-2 w-full pos-input px-2 py-1 text-md font-light"
            placeholder={t('order.lineNotePlaceholder')}
            value={line.note ?? ''}
            autoFocus
            maxLength={200}
            enterKeyHint="done"
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => onNoteChange(line.id, e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== 'Escape') return;
              e.preventDefault();
              const trimmed = String(line.note || '').trim();
              if (trimmed !== (line.note ?? '')) onNoteChange(line.id, trimmed);
              setNoteOpen(false);
            }}
          />
        ) : null}
      </div>
    </div>
  );
});

/**
 * The same dish sent more than once (`groupTicketLines`): one row with the
 * total quantity, how many are in each state and the summed price. A tap
 * opens the separate lines, each with its own actions (void and so on).
 */
export const TicketLineGroupRow = memo(function TicketLineGroupRow({
  lines,
  states,
  formatAmount,
  children,
}: {
  lines: TicketLine[];
  /** Each line's state, in the same order as `lines`. */
  states: (LineSendState | null)[];
  formatAmount: (n: number) => string;
  /** The separate line rows, shown when the group is open. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const qty = lines.reduce((n, l) => n + Number(l.qty || 0), 0);
  const total = lines.reduce(
    (n, l) => n + Number(l.unitPrice || 0) * Number(l.qty || 0),
    0,
  );
  const counts = new Map<LineSendState, number>();
  for (const s of states) {
    if (s) counts.set(s, (counts.get(s) || 0) + 1);
  }
  const name = lines[0]?.name ?? '';
  return (
    <div
      role="group"
      aria-label={`${qty}× ${name}`}
      aria-expanded={open}
      className={`ticket-line ticket-line--selectable cursor-pointer px-2.5 py-2 ${
        open ? 'ticket-line--selected' : ''
      }`}
      onClick={() => setOpen((v) => !v)}
    >
      <div className="flex items-start gap-2.5">
        <span className="ticket-line-qty ticket-line-qty--muted">{qty}</span>
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="ticket-line-muted line-clamp-2 font-medium leading-snug">
            {name}
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
            {[...counts.entries()].map(([state, n]) => {
              const Icon = STATE_ICON[state];
              return (
                <span
                  key={state}
                  className={`inline-flex items-center gap-1 text-2xs font-semibold uppercase tracking-wide ${
                    TONE[LINE_STATE_LOOK[state].tone]
                  }`}
                >
                  <Icon className="size-3.5 shrink-0" />
                  {counts.size > 1 ? `${n} ` : ''}
                  {t(`order.lineState.${state}`)}
                </span>
              );
            })}
          </div>
        </div>
        <div className="ticket-line-muted shrink-0 pt-0.5 font-semibold tabular-nums">
          {formatAmount(total)}
        </div>
      </div>
      {open ? (
        <div
          className="ticket-line-group-body mt-2"
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      ) : null}
    </div>
  );
});
