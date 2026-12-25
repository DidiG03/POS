import { seatBadgeInset } from '../../../utils/floorSeatBadge';
import { chairSpots, defaultChairCount } from '../../../utils/floorChairs';
import { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { floorTableA11yName } from '../../../utils/floorTableA11y';
import {
  DEFAULT_TABLE_COLOR,
  resolveTableFillColor,
} from '@shared/floorTableStyle';
import { floorNodeBox, snapCenter } from '@shared/floorGrid';
import { IconClose } from '../../../components/icons';
import { TableShape, FloorTableNode } from './floorTypes';

// ---------- DraggableCircle (table) ----------

export function Circle({
  node,
  editable,
  selected,
  mergeHighlight,
  mergeDragEnabled,
  onMove,
  onClick,
  onLongPress,
  onMergeMove,
  onMergeDrop,
  onMergeDragEnd,
  pointerToLayout,
  onDelete,
  colorClass,
  badge,
  a11yStatus,
  usageCount,
}: {
  node: FloorTableNode;
  editable: boolean;
  selected?: boolean;
  mergeHighlight?: boolean;
  mergeDragEnabled?: boolean;
  onMove: (id: number, x: number, y: number) => void;
  onClick?: () => void;
  onLongPress?: (pos: { clientX: number; clientY: number }) => void;
  onMergeMove?: (x: number, y: number) => void;
  onMergeDrop?: (x: number, y: number) => boolean;
  onMergeDragEnd?: () => void;
  pointerToLayout?: (
    clientX: number,
    clientY: number,
  ) => { x: number; y: number };
  onDelete?: () => void;
  colorClass?: string;
  badge?: string;
  /** The state in words, for screens that know more than open or free. */
  a11yStatus?: string;
  usageCount?: number;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ x: number; y: number }>({
    x: node.x,
    y: node.y,
  });
  const [mergeDragging, setMergeDragging] = useState(false);
  const posRef = useRef<{ x: number; y: number }>({ x: node.x, y: node.y });
  const rafRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const dragDistanceRef = useRef(0);
  const suppressClickUntilRef = useRef(0);

  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const onClickRef = useRef(onClick);
  onClickRef.current = onClick;
  const onLongPressRef = useRef(onLongPress);
  onLongPressRef.current = onLongPress;
  const onMergeMoveRef = useRef(onMergeMove);
  onMergeMoveRef.current = onMergeMove;
  const onMergeDropRef = useRef(onMergeDrop);
  onMergeDropRef.current = onMergeDrop;
  const onMergeDragEndRef = useRef(onMergeDragEnd);
  onMergeDragEndRef.current = onMergeDragEnd;
  const pointerToLayoutRef = useRef(pointerToLayout);
  pointerToLayoutRef.current = pointerToLayout;
  const nodeRef = useRef(node);
  nodeRef.current = node;

  useEffect(() => {
    if (draggingRef.current) return;
    posRef.current = { x: node.x, y: node.y };
    setPos({ x: node.x, y: node.y });
  }, [node.x, node.y]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !editable) return;
    draggingRef.current = false;
    dragDistanceRef.current = 0;
    const start = { x: 0, y: 0, px: 0, py: 0 };
    const onPointerDown = (e: PointerEvent) => {
      draggingRef.current = true;
      dragDistanceRef.current = 0;
      const n = nodeRef.current;
      start.x = n.x;
      start.y = n.y;
      start.px = e.clientX;
      start.py = e.clientY;
      (el as any).setPointerCapture?.(e.pointerId);
      e.preventDefault();
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      const n = nodeRef.current;
      const box = floorNodeBox(n);
      const snapped = snapCenter(
        start.x + (e.clientX - start.px),
        start.y + (e.clientY - start.py),
        box.w,
        box.h,
      );
      const dx = snapped.x - posRef.current.x;
      const dy = snapped.y - posRef.current.y;
      dragDistanceRef.current += Math.sqrt(dx * dx + dy * dy);
      posRef.current = snapped;

      if (rafRef.current == null) {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          setPos(posRef.current);
        });
      }
      e.preventDefault();
    };
    const onPointerUp = (e: PointerEvent) => {
      const wasDragging = draggingRef.current;
      draggingRef.current = false;
      (el as any).releasePointerCapture?.(e.pointerId);
      if (rafRef.current != null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (wasDragging) {
        const finalPos = posRef.current;
        if (dragDistanceRef.current > 6) {
          setPos(finalPos);
          onMoveRef.current(nodeRef.current.id, finalPos.x, finalPos.y);
          suppressClickUntilRef.current = Date.now() + 300;
        } else {
          posRef.current = {
            x: nodeRef.current.x,
            y: nodeRef.current.y,
          };
          setPos(posRef.current);
        }
      }
      e.preventDefault();
    };
    el.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      el.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      if (rafRef.current != null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [editable]);

  useEffect(() => {
    const el = ref.current;
    if (!el || editable) return;
    let timer: number | null = null;
    let startX = 0;
    let startY = 0;
    let pointerId: number | null = null;
    let mergeDraggingLocal = false;
    const mergeStartPx = 8;
    const longPressCancelPx = mergeDragEnabled ? mergeStartPx : 10;

    const clearTimer = () => {
      if (timer != null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    const snapHome = () => {
      posRef.current = { x: nodeRef.current.x, y: nodeRef.current.y };
      setPos(posRef.current);
    };

    const applyPosFromEvent = (e: PointerEvent) => {
      const mapped = pointerToLayoutRef.current?.(e.clientX, e.clientY);
      if (!mapped) return;
      const newX = Number(mapped.x);
      const newY = Number(mapped.y);
      if (!Number.isFinite(newX) || !Number.isFinite(newY)) return;
      posRef.current = { x: newX, y: newY };
      if (rafRef.current == null) {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          setPos(posRef.current);
        });
      }
      onMergeMoveRef.current?.(newX, newY);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (e.button > 0) return;
      startX = e.clientX;
      startY = e.clientY;
      pointerId = e.pointerId;
      mergeDraggingLocal = false;
      if (onLongPressRef.current) {
        clearTimer();
        timer = window.setTimeout(() => {
          timer = null;
          if (mergeDraggingLocal) return;
          pointerId = null;
          suppressClickUntilRef.current = Date.now() + 700;
          onLongPressRef.current?.({ clientX: startX, clientY: startY });
        }, 480);
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return;
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!mergeDraggingLocal) {
        if (dx * dx + dy * dy <= longPressCancelPx * longPressCancelPx) return;
        clearTimer();
        if (!mergeDragEnabled || !onMergeDropRef.current) return;
        mergeDraggingLocal = true;
        draggingRef.current = true;
        setMergeDragging(true);
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
      }
      applyPosFromEvent(e);
      e.preventDefault();
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pointerId !== e.pointerId) return;
      clearTimer();
      const wasMergeDrag = mergeDraggingLocal;
      mergeDraggingLocal = false;
      draggingRef.current = false;
      pointerId = null;
      setMergeDragging(false);
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (rafRef.current != null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (wasMergeDrag) {
        suppressClickUntilRef.current = Date.now() + 300;
        const finalPos = posRef.current;
        setPos(finalPos);
        const committed = onMergeDropRef.current?.(finalPos.x, finalPos.y);
        if (!committed) snapHome();
        onMergeDragEndRef.current?.();
      }
    };
    el.addEventListener('pointerdown', onPointerDown);
    el.addEventListener('pointermove', onPointerMove);
    el.addEventListener('pointerup', onPointerUp);
    el.addEventListener('pointercancel', onPointerUp);
    return () => {
      clearTimer();
      el.removeEventListener('pointerdown', onPointerDown);
      el.removeEventListener('pointermove', onPointerMove);
      el.removeEventListener('pointerup', onPointerUp);
      el.removeEventListener('pointercancel', onPointerUp);
      if (rafRef.current != null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [editable, mergeDragEnabled]);

  const shape: TableShape = node.shape ?? 'circle';
  const fill = resolveTableFillColor(node.color);
  const useTokenFill = !colorClass && fill === DEFAULT_TABLE_COLOR;
  const w = Math.max(44, Number(node.w) || (shape === 'rect' ? 100 : 64));
  const h = Math.max(44, Number(node.h) || (shape === 'rect' ? 56 : 64));
  const left = Number.isFinite(Number(pos.x)) ? Number(pos.x) : 0;
  const top = Number.isFinite(Number(pos.y)) ? Number(pos.y) : 0;
  const labelText = String(node.label ?? '');
  const badgeText =
    badge == null || badge === ''
      ? ''
      : typeof badge === 'string' || typeof badge === 'number'
        ? String(badge)
        : '';
  const seatsText =
    node.seats != null &&
    typeof node.seats !== 'object' &&
    Number(node.seats) > 0
      ? String(node.seats)
      : '';
  const radius =
    shape === 'circle' ? '9999px' : shape === 'square' ? '10px' : '12px';
  // Chairs around the edge make it read as a table. The saved seat count
  // when there is one; otherwise a standard set for the shape.
  const chairs = chairSpots(
    shape,
    w,
    h,
    seatsText ? Number(node.seats) : defaultChairCount(shape),
  );
  const chairLen = Math.round(
    Math.min(18, Math.max(11, Math.min(w, h) * 0.26)),
  );
  const ring = selected
    ? 'ring-2 ring-success ring-offset-2 ring-offset-[var(--pos-floor-bg)]'
    : mergeHighlight
      ? 'ring-2 ring-success ring-offset-2 ring-offset-[var(--pos-floor-bg)]'
      : '';
  const cursorClass = editable
    ? 'cursor-move'
    : mergeDragEnabled
      ? mergeDragging
        ? 'cursor-grabbing'
        : 'cursor-grab'
      : 'cursor-pointer';
  const tableName = floorTableA11yName({
    label: labelText,
    status:
      a11yStatus || t(colorClass ? 'tables.statusOpen' : 'tables.statusFree'),
    detail: a11yStatus
      ? null
      : badgeText ||
        (seatsText ? t('tables.a11ySeats', { count: Number(node.seats) }) : ''),
  });
  return (
    // Outer wrapper sized to the table; allows the floating delete
    // button to overflow past the table edge without being clipped.
    <div
      ref={ref}
      role={editable ? undefined : 'button'}
      tabIndex={editable ? undefined : 0}
      aria-label={tableName}
      className={`absolute ${cursorClass} select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70`}
      style={{
        left,
        top,
        width: w,
        height: h,
        zIndex: mergeDragging || mergeHighlight ? 30 : undefined,
        touchAction: 'none' as any,
        willChange:
          editable || mergeDragEnabled
            ? ('transform,left,top' as any)
            : undefined,
        // Counter-scale via CSS variables set on the parent so shapes
        // stay proportional even when the parent applies a non-uniform
        // auto-fit scale to spread positions across the canvas.
        transform:
          'translate(-50%, -50%) scale(var(--floor-cx, 1), var(--floor-cy, 1))',
        transformOrigin: 'center',
        transition: 'none',
        WebkitTouchCallout: 'none',
      }}
      onClick={() => {
        if (Date.now() < suppressClickUntilRef.current) return;
        onClickRef.current?.();
      }}
      onKeyDown={(e) => {
        if (editable) return;
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        if (Date.now() < suppressClickUntilRef.current) return;
        onClickRef.current?.();
      }}
      onContextMenu={(e) => {
        if (editable || !onLongPressRef.current) return;
        e.preventDefault();
        suppressClickUntilRef.current = Date.now() + 700;
        onLongPressRef.current({
          clientX: e.clientX,
          clientY: e.clientY,
        });
      }}
      title={tableName}
    >
      {chairs.map((c, i) => (
        <span
          key={i}
          aria-hidden
          className={`pos-floor-chair ${colorClass ? 'pos-floor-chair--busy' : ''}`}
          style={{
            left: c.x,
            top: c.y,
            width: chairLen,
            transform: `translate(-50%, -50%) rotate(${c.rotate}deg)`,
          }}
        />
      ))}
      {/* Inner surface holds the colored background, label and seats —
          everything that should be clipped to the table's shape stays
          inside this layer. */}
      <div
        className={`relative w-full h-full pos-floor-table ${
          useTokenFill ? 'pos-floor-table--neutral' : ''
        } ${colorClass || ''} flex items-center justify-center shadow-lg overflow-hidden ${ring}`}
        style={{
          borderRadius: radius,
          ...(colorClass || useTokenFill ? {} : { backgroundColor: fill }),
        }}
      >
        <div className="flex flex-col items-center leading-none px-1">
          <span
            className={`font-semibold ${
              labelText.length > 6 ? 'text-2xs' : 'text-sm'
            }`}
          >
            {labelText}
          </span>
          {usageCount != null && usageCount > 0 ? (
            <>
              <span
                className="my-0.5 h-px w-5 pos-floor-table-rule"
                aria-hidden
              />
              <span className="text-2xs font-bold tabular-nums">
                {usageCount}
              </span>
            </>
          ) : badgeText ? (
            <span className="pos-floor-table-badge mt-0.5 font-semibold px-1 rounded max-w-[80px] truncate">
              {badgeText}
            </span>
          ) : null}
        </div>
        {/* Capacity badge — bottom-right, hidden when a status badge
            is overriding it. */}
        {seatsText &&
          chairs.length === 0 &&
          !badgeText &&
          !(usageCount != null && usageCount > 0) && (
            <span
              className="absolute text-2xs font-semibold leading-none opacity-80"
              style={seatBadgeInset(shape, w, h)}
            >
              {seatsText}
            </span>
          )}
      </div>
      {/* Floating delete button — sits OUTSIDE the clipped surface so
          it always reads as a small red circle hanging off the table's
          top-right corner. Width/height are pinned in inline styles
          (instead of relying on Tailwind w-/h-) so user-agent button
          padding can never stretch it into an oval. */}
      {editable && onDelete && (
        <button
          type="button"
          aria-label={t('floor.deleteTable')}
          className="pos-node-delete absolute z-10 flex items-center justify-center shadow ring-2 ring-[var(--pos-border-strong)]"
          style={{
            width: 22,
            height: 22,
            top: -10,
            right: -10,
            padding: 0,
            borderRadius: '50%',
            fontSize: 11,
            lineHeight: 1,
            boxSizing: 'border-box',
          }}
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDelete();
          }}
          title={t('floor.deleteTable')}
        >
          <IconClose className="size-3" />
        </button>
      )}
    </div>
  );
}

export const MemoCircle = memo(Circle);
