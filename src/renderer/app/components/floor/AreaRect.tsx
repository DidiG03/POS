import { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { snapCenter, snapGrid, snapSize } from '@shared/floorGrid';
import { IconClose } from '../../../components/icons';
import { AreaVariant, FloorAreaNode } from './floorTypes';

export function defaultAreaColor(variant: AreaVariant): string {
  switch (variant) {
    case 'wall':
      return '#1f2937'; // gray-800 — solid dark wall
    case 'bar':
      return '#92400e'; // amber-800 — wood counter
    case 'door':
      return '#9ca3af'; // gray-400 — light door slab
    case 'plant':
      return '#15803d'; // emerald-700 — plant fill
    case 'pillar':
      return '#374151'; // gray-700 — column
    case 'window':
      return '#7dd3fc'; // sky-300 — glass
    case 'stairs':
      return '#4b5563'; // gray-600 — concrete steps
    case 'rect':
    default:
      return '';
  }
}

// ---------- AreaRect ----------

export function AreaRect({
  node,
  editable,
  selected,
  onSelect,
  onMove,
  onResize,
  onRename,
  onDelete,
}: {
  node: FloorAreaNode;
  editable: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onMove: (id: number, x: number, y: number) => void;
  onResize: (id: number, w: number, h: number) => void;
  onRename: (id: number, label: string) => void;
  onDelete: (id: number) => void;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const modeRef = useRef<null | 'DRAG' | 'E' | 'S' | 'SE'>(null);
  const startRef = useRef<{
    x: number;
    y: number;
    w: number;
    h: number;
    px: number;
    py: number;
  } | null>(null);
  const suppressClickUntilRef = useRef(0);
  const [renaming, setRenaming] = useState(false);
  const [draftLabel, setDraftLabel] = useState(node.label);

  useEffect(() => {
    if (renaming) setDraftLabel(node.label);
  }, [node.label, renaming]);

  useEffect(() => {
    if (!renaming) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [renaming]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.left = `${node.x}px`;
    el.style.top = `${node.y}px`;
    el.style.width = `${node.w}px`;
    el.style.height = `${node.h}px`;
  }, [node.x, node.y, node.w, node.h]);

  const nodeRef = useRef(node);
  nodeRef.current = node;
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;

  useEffect(() => {
    const el = ref.current;
    if (!el || !editable) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.closest('button') ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA')
      )
        return;
      const h = String((e.target as HTMLElement)?.dataset?.handle || '');
      modeRef.current =
        h === 'e' ? 'E' : h === 's' ? 'S' : h === 'se' ? 'SE' : 'DRAG';
      const n = nodeRef.current;
      startRef.current = {
        x: n.x,
        y: n.y,
        w: n.w,
        h: n.h,
        px: e.clientX,
        py: e.clientY,
      };
      (el as any).setPointerCapture?.(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!startRef.current || !modeRef.current) return;
      const dx = e.clientX - startRef.current.px;
      const dy = e.clientY - startRef.current.py;
      const n = nodeRef.current;
      if (modeRef.current === 'DRAG') {
        const snapped = snapCenter(
          startRef.current.x + dx,
          startRef.current.y + dy,
          n.w,
          n.h,
        );
        onMoveRef.current(n.id, snapped.x, snapped.y);
      } else {
        // Keep the top-left on a grid line while growing by whole cells,
        // so walls and tables stay flush after a resize.
        const left = snapGrid(startRef.current.x - startRef.current.w / 2);
        const top = snapGrid(startRef.current.y - startRef.current.h / 2);
        let w = startRef.current.w;
        let h = startRef.current.h;
        if (modeRef.current === 'E' || modeRef.current === 'SE') {
          w = snapSize(startRef.current.w + dx);
        }
        if (modeRef.current === 'S' || modeRef.current === 'SE') {
          h = snapSize(startRef.current.h + dy);
        }
        onResizeRef.current(n.id, w, h);
        onMoveRef.current(n.id, left + w / 2, top + h / 2);
      }
      e.preventDefault();
    };
    const onPointerUp = (e: PointerEvent) => {
      if (modeRef.current) suppressClickUntilRef.current = Date.now() + 250;
      modeRef.current = null;
      startRef.current = null;
      try {
        (el as any).releasePointerCapture?.(e.pointerId);
      } catch {
        // ignore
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
    };
  }, [editable]);

  const variant: AreaVariant = node.variant ?? 'rect';
  const fill = node.color ?? defaultAreaColor(variant);
  const styling = areaVariantStyling(variant, fill, !!editable, !!selected);
  return (
    <div
      ref={ref}
      className={`absolute ${styling.className} ${editable ? 'cursor-move' : 'pointer-events-none'} select-none`}
      style={{
        left: node.x,
        top: node.y,
        width: node.w,
        height: node.h,
        touchAction: 'none' as any,
        ...styling.style,
        // Counter-scale via CSS variables set on the parent so shapes
        // stay proportional even when the parent applies a non-uniform
        // auto-fit scale to spread positions across the canvas.
        transform:
          'translate(-50%, -50%) scale(var(--floor-cx, 1), var(--floor-cy, 1))',
        transformOrigin: 'center',
        transition: 'none',
      }}
      role={editable ? 'button' : undefined}
      tabIndex={editable ? 0 : undefined}
      onClick={(e) => {
        if (Date.now() < suppressClickUntilRef.current) {
          e.preventDefault();
          e.stopPropagation();
        } else if (editable) {
          onSelect?.();
        }
      }}
      onKeyDown={(e) => {
        if (!editable) return;
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onSelect?.();
      }}
      onDoubleClick={() => {
        if (!editable) return;
        setRenaming(true);
      }}
      title={editable ? t('settingsFloor.doubleClickRename') : undefined}
    >
      {/* Decorative inner texture per variant. */}
      {variant === 'window' && (
        <div className="absolute inset-0 flex items-center pointer-events-none">
          <div className="w-full border-t border-white/40" />
        </div>
      )}
      {variant === 'stairs' && (
        <div className="absolute inset-1 flex flex-col justify-between pointer-events-none">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-px bg-white/40" />
          ))}
        </div>
      )}
      {variant === 'door' && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
          <div className="w-3/4 border-b-2 border-dashed border-white/60" />
        </div>
      )}
      {(variant === 'plant' || variant === 'pillar') && (
        <div className="absolute inset-0 pointer-events-none flex items-center justify-center text-white/80 text-base">
          {variant === 'plant' ? '🌿' : '◼'}
        </div>
      )}

      {(variant === 'rect' || variant === 'bar' || node.label) && (
        <div
          className={`absolute left-2 top-2 text-xs font-semibold ${
            variant === 'rect' ? 'text-success' : 'text-white/90 drop-shadow'
          }`}
        >
          {renaming ? (
            <input
              ref={inputRef}
              className="bg-gray-900/70 border border-success rounded px-2 py-1 text-success-on text-xs w-44"
              value={draftLabel}
              onChange={(e) => setDraftLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setRenaming(false);
                  setDraftLabel(node.label);
                  return;
                }
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  const next = draftLabel.trim();
                  onRename(node.id, next);
                  setRenaming(false);
                }
              }}
              onBlur={() => {
                const next = draftLabel.trim();
                if (next !== node.label) onRename(node.id, next);
                setRenaming(false);
              }}
              onClick={(e) => {
                e.stopPropagation();
              }}
            />
          ) : (
            node.label
          )}
        </div>
      )}
      {editable && (
        <>
          <button
            type="button"
            aria-label={t('floor.deleteShape')}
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
              onDelete(node.id);
            }}
            title={t('common.delete')}
          >
            <IconClose className="size-3" />
          </button>
          <div
            data-handle="e"
            className="absolute top-1/2 -right-1 w-2 h-10 -translate-y-1/2 bg-success-strong rounded cursor-ew-resize"
          />
          <div
            data-handle="s"
            className="absolute left-1/2 -bottom-1 w-10 h-2 -translate-x-1/2 bg-success-strong rounded cursor-ns-resize"
          />
          <div
            data-handle="se"
            className="absolute -right-1 -bottom-1 w-3 h-3 bg-success rounded cursor-nwse-resize"
          />
        </>
      )}
    </div>
  );
}

// Map an area variant + fill colour to the wrapper's class + inline
// style. We use inline styles for the colours so the saved palette
// works without configuring Tailwind safelists.
export function areaVariantStyling(
  variant: AreaVariant,
  fill: string,
  editable: boolean,
  selected: boolean,
): { className: string; style: React.CSSProperties } {
  const ring = selected
    ? 'ring-2 ring-success'
    : editable
      ? 'ring-1 ring-white/10'
      : '';
  switch (variant) {
    case 'wall':
      return {
        className: `rounded-sm ${ring}`,
        style: { backgroundColor: fill || '#1f2937' },
      };
    case 'bar':
      return {
        className: `rounded-md shadow-inner ${ring}`,
        style: {
          backgroundImage: `linear-gradient(180deg, ${fill || '#92400e'} 0%, rgba(0,0,0,0.25) 100%)`,
          backgroundColor: fill || '#92400e',
        },
      };
    case 'door':
      return {
        className: `rounded-sm ${ring}`,
        style: {
          backgroundColor: fill || '#9ca3af',
          opacity: 0.85,
        },
      };
    case 'plant':
      return {
        className: `rounded-full shadow ${ring}`,
        style: { backgroundColor: fill || '#15803d' },
      };
    case 'pillar':
      return {
        className: `rounded-full shadow-md ${ring}`,
        style: { backgroundColor: fill || '#374151' },
      };
    case 'window':
      return {
        className: `rounded-sm ${ring}`,
        style: {
          backgroundColor: fill || '#7dd3fc',
          opacity: 0.8,
        },
      };
    case 'stairs':
      return {
        className: `rounded-sm ${ring}`,
        style: {
          backgroundColor: fill || '#4b5563',
        },
      };
    case 'rect':
    default:
      return {
        className: `border-2 border-success bg-transparent rounded ${ring}`,
        style: fill ? { backgroundColor: fill, opacity: 0.25 } : {},
      };
  }
}

export const MemoAreaRect = memo(AreaRect);
