import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { PageSpinner } from '../../components/PageSpinner';
import {
  computeFloorViewTransform,
  FLOOR_VIEW_IDENTITY,
  isFloorCanvasFitReady,
  isFloorLayoutPending,
  isFloorLayoutVacant,
  seatsInvalid,
} from '../../utils/floorLayoutState';
import { reportAppError } from '../../utils/reportAppError';
import { floorLayoutProblem } from '@shared/floorLayoutCheck';
import { readLayout, invalidateLayoutCache } from '../../utils/posReadCache';
import {
  FLOOR_GRID,
  FLOOR_ROOM_H,
  FLOOR_ROOM_W,
  firstFreeOnGrid,
  floorNodeBox,
  snapCenter,
  snapSize,
} from '@shared/floorGrid';
import {
  clientToFloorLayout,
  mergeTableGroups,
  tablesTouching,
} from '@shared/tableMerge';
import { Button } from '../../components/ui/Button';
import {
  TableShape,
  FloorTableNode,
  AreaVariant,
  FloorAreaNode,
  FloorNode,
  isFloorAreaNode,
  isFloorTableNode,
} from './floor/floorTypes';
import { MemoCircle } from './floor/TableCircle';
import { MemoAreaRect } from './floor/AreaRect';
import {
  TABLE_SHAPE_PRESETS,
  AREA_VARIANT_PRESETS,
  tableShapeLabel,
  areaVariantLabel,
  Inspector,
  ShapePreview,
} from './floor/Inspector';
import {
  nextAreaId,
  normaliseSavedNodes,
  nodesFromCachedLayout,
  lastMeasuredCanvasSize,
  readCanvasBox,
  rememberCanvasSize,
  nextTableLabel,
  DisplayTable,
  tablePixelSize,
  pickGroupColorClass,
  pickGroupBadge,
  pickGroupUsageCount,
  buildDisplayTables,
  FloorCanvasProps,
} from './floor/floorLayout';
export type {
  TableShape,
  FloorTableNode,
  AreaVariant,
  FloorAreaNode,
  FloorNode,
} from './floor/floorTypes';
import { errorMessage } from '../../utils/errorMessage';

export default function FloorCanvas({
  userId,
  area,
  scope = 'pos',
  editable,
  onEditableChange,
  fillAvailableHeight = false,
  flush = false,
  fitPadding,
  emptyMessage,
  colorByLabel,
  unlistedColorClass,
  badgeByLabel,
  a11yByLabel,
  usageCountByLabel,
  highlightLabels,
  onTableClick,
  onTableLongPress,
  onLayoutReady,
  mergeEnabled = false,
  mergeGroups = [],
  isTableOccupied,
  onCommitMerges,
  onMergeBlocked,
}: FloorCanvasProps) {
  const { t } = useTranslation();
  const [nodes, setNodes] = useState<FloorNode[] | null>(() =>
    nodesFromCachedLayout(area),
  );
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const outerRef = useRef<HTMLDivElement | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // True when this instance is the admin layout editor (has a toolbar).
  const isEditor = typeof onEditableChange === 'function';
  // Track the actual visible canvas size so the read-only auto-fit
  // transform can stretch the layout to fill the full canvas — both
  // axes — instead of leaving big empty bands on the right / bottom.
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>(
    lastMeasuredCanvasSize,
  );
  // Bumped only when a fresh layout is LOADED (open / area change / remote
  // update) — never on per-node edits — so the editor re-centres the
  // layout on load/resize without snapping back to centre mid-drag.
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [layoutFailed, setLayoutFailed] = useState(false);
  // Saving writes the whole area. After a failed read the canvas is empty,
  // so one added table (or closing the editor) replaced every table there.
  const layoutFailedRef = useRef(false);
  layoutFailedRef.current = layoutFailed;
  const onLayoutReadyRef = useRef(onLayoutReady);
  onLayoutReadyRef.current = onLayoutReady;

  // Load layout on user/area/scope change. Never invent T1…N — tables exist
  // only where an admin placed them in Settings → Table Areas → Edit layout.
  useEffect(() => {
    let cancelled = false;
    setLayoutFailed(false);
    setSaveError(null);
    const cached = nodesFromCachedLayout(area);
    if (cached) {
      setNodes(cached);
      setDirty(false);
      setLayoutVersion((v) => v + 1);
      onLayoutReadyRef.current?.({
        area,
        tableCount: cached.filter((n) => !isFloorAreaNode(n)).length,
      });
    } else {
      setNodes(null);
    }
    (async () => {
      if (!area) {
        setNodes([]);
        setDirty(false);
        onLayoutReadyRef.current?.({ area, tableCount: 0 });
        return;
      }
      const saved = await readLayout(area, { userId, scope });
      if (cancelled) return;
      if (saved == null) {
        if (!cached) {
          setLayoutFailed(true);
          // Shown in the editor toolbar; the empty canvas is not the plan.
          setSaveError(t('tables.layoutLoadFailed'));
          setNodes([]);
          setDirty(false);
          onLayoutReadyRef.current?.({ area, tableCount: 0 });
        }
        return;
      }
      const next = saved.length ? normaliseSavedNodes(saved) : [];
      setLayoutFailed(false);
      setNodes(next);
      setDirty(false);
      setLayoutVersion((v) => v + 1);
      const tableCount = next.filter((n) => !isFloorAreaNode(n)).length;
      onLayoutReadyRef.current?.({ area, tableCount });
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, area, scope, t]);

  // Latest nodes, readable without making memos/callbacks depend on every
  // edit (which would otherwise recompute the editor centring on each drag).
  const nodesRef = useRef<FloorNode[] | null>(nodes);
  nodesRef.current = nodes;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const isEditorRef = useRef(isEditor);
  isEditorRef.current = isEditor;

  // Persist a dirty editor draft when leaving the area or closing the modal
  // (Done). Waiter floors only read the shared key, so closing without Save
  // used to drop the only copy of the tables.
  useEffect(() => {
    const uid = userId;
    const a = area;
    const sc = scope;
    return () => {
      if (!isEditorRef.current || !dirtyRef.current) return;
      if (layoutFailedRef.current) return;
      const draft = nodesRef.current;
      if (!draft?.length) return;
      void (window as any).api.layout
        .save(uid, a, draft, sc)
        .catch((e: unknown) => {
          reportAppError(e, {
            fallback: t('tables.layoutSaveFailed'),
            key: `layout.save:${uid}:${a}:${sc}`,
          });
        });
    };
  }, [userId, area, scope, t]);

  // Editor centring offset: translate-only (scale 1) so the dining-room
  // plate (and any pieces on it) sit centred in the canvas like the
  // waiter view, while editing stays 1:1. Recomputed on load / resize —
  // NOT on node edits — so dragging a single table never snaps the
  // whole floor around.
  const editorOffset = useMemo(() => {
    const zero = { tx: 0, ty: 0 };
    if (!editable) return zero;
    const cur = nodesRef.current || [];
    const cw = Math.max(0, canvasSize.w);
    const ch = Math.max(0, canvasSize.h);
    if (cw < 50 || ch < 50) return zero;
    // Always include the dining-room rectangle so an empty editor still
    // has a visible starting point instead of a blank void.
    let minX = 0;
    let minY = 0;
    let maxX = FLOOR_ROOM_W;
    let maxY = FLOOR_ROOM_H;
    for (const n of cur as any[]) {
      if (!n) continue;
      const x = Number(n.x || 0);
      const y = Number(n.y || 0);
      const box = floorNodeBox(n);
      const halfW = box.w / 2;
      const halfH = box.h / 2;
      minX = Math.min(minX, x - halfW);
      minY = Math.min(minY, y - halfH);
      maxX = Math.max(maxX, x + halfW);
      maxY = Math.max(maxY, y + halfH);
    }
    if (
      !Number.isFinite(minX) ||
      !Number.isFinite(minY) ||
      !Number.isFinite(maxX) ||
      !Number.isFinite(maxY)
    )
      return zero;
    const bw = Math.max(1, maxX - minX);
    const bh = Math.max(1, maxY - minY);
    return { tx: (cw - bw) / 2 - minX, ty: (ch - bh) / 2 - minY };
  }, [editable, layoutVersion, canvasSize.w, canvasSize.h]);

  const handleMove = useCallback((id: number, x: number, y: number) => {
    setNodes((prev) =>
      (prev || []).map((n) => {
        if (n.id !== id) return n;
        const box = floorNodeBox(n);
        const snapped = snapCenter(x, y, box.w, box.h);
        return { ...(n as any), x: snapped.x, y: snapped.y };
      }),
    );
    setDirty(true);
  }, []);

  const handleAreaResize = useCallback((id: number, w: number, h: number) => {
    setNodes((prev) =>
      (prev || []).map((n) =>
        n.id === id ? { ...(n as any), w: snapSize(w), h: snapSize(h) } : n,
      ),
    );
    setDirty(true);
  }, []);

  const handleAreaRename = useCallback(
    (id: number, label: string) => {
      const renamed = (nodes || []).find((n) => n.id === id);
      // Two tables with one name: refuse at the rename, not only at save.
      if (
        renamed &&
        isFloorTableNode(renamed) &&
        (nodes || []).some(
          (n) =>
            n.id !== id &&
            isFloorTableNode(n) &&
            String(n.label || '')
              .trim()
              .toLowerCase() === label.trim().toLowerCase(),
        )
      ) {
        setSaveError(t('settingsFloor.duplicateLabel', { label }));
        return false;
      }
      setSaveError(null);
      setNodes((prev) =>
        (prev || []).map((n) => (n.id === id ? { ...(n as any), label } : n)),
      );
      setDirty(true);
      return true;
    },
    [nodes, t],
  );

  const handleDelete = useCallback((id: number) => {
    setNodes((prev) => (prev || []).filter((n) => n.id !== id));
    setDirty(true);
  }, []);

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [addMenu, setAddMenu] = useState<null | 'table' | 'shape'>(null);

  // Deselect when leaving editable mode so the inspector disappears.
  useEffect(() => {
    if (!editable) {
      setSelectedId(null);
      setAddMenu(null);
    }
  }, [editable]);

  // Dismiss the +Table / +Shape dropdown when clicking anywhere outside
  // the toolbar.
  useEffect(() => {
    if (!addMenu) return;
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t) return;
      if (t.closest('[data-floor-add-menu]')) return;
      setAddMenu(null);
    };
    window.addEventListener('mousedown', onDocClick);
    return () => window.removeEventListener('mousedown', onDocClick);
  }, [addMenu]);

  // Arrow keys nudge the selected piece by one grid cell.
  useEffect(() => {
    if (!editable || selectedId == null) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable)
      )
        return;
      const delta: Record<string, [number, number]> = {
        ArrowLeft: [-FLOOR_GRID, 0],
        ArrowRight: [FLOOR_GRID, 0],
        ArrowUp: [0, -FLOOR_GRID],
        ArrowDown: [0, FLOOR_GRID],
      };
      const d = delta[e.key];
      if (!d) return;
      e.preventDefault();
      const id = selectedId;
      setNodes((prev) =>
        (prev || []).map((n) => {
          if (n.id !== id) return n;
          const box = floorNodeBox(n);
          const snapped = snapCenter(n.x, n.y, box.w, box.h);
          return { ...(n as any), x: snapped.x + d[0], y: snapped.y + d[1] };
        }),
      );
      setDirty(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editable, selectedId]);

  const addTableOfShape = useCallback(
    (preset: { shape: TableShape; w: number; h: number; seats: number }) => {
      setNodes((prev) => {
        const cur = prev || [];
        const w = snapSize(preset.w);
        const h = snapSize(preset.h);
        const occupied = cur.map((n) => {
          const box = floorNodeBox(n);
          return { x: n.x, y: n.y, w: box.w, h: box.h };
        });
        const pos = firstFreeOnGrid(occupied, w, h);
        const usedIds = new Set(cur.map((n) => n.id).filter((n) => n > 0));
        let id = 1;
        while (usedIds.has(id)) id++;
        const label = nextTableLabel(cur);
        const node: FloorTableNode = {
          id,
          kind: 'TABLE',
          label,
          x: pos.x,
          y: pos.y,
          shape: preset.shape,
          w,
          h,
          seats: preset.seats,
        };
        setSelectedId(id);
        return [...cur, node];
      });
      setDirty(true);
      setAddMenu(null);
    },
    [],
  );

  const addAreaOfVariant = useCallback(
    (preset: {
      variant: AreaVariant;
      w: number;
      h: number;
      nameKey?: string;
    }) => {
      setNodes((prev) => {
        const cur = prev || [];
        const id = nextAreaId(cur);
        const w = snapSize(preset.w);
        const h = snapSize(preset.h);
        const occupied = cur.map((n) => {
          const box = floorNodeBox(n);
          return { x: n.x, y: n.y, w: box.w, h: box.h };
        });
        const pos = firstFreeOnGrid(occupied, w, h);
        const node: FloorAreaNode = {
          id,
          kind: 'AREA',
          label: preset.nameKey ? t(preset.nameKey) : '',
          x: pos.x,
          y: pos.y,
          w,
          h,
          variant: preset.variant,
        };
        setSelectedId(id);
        return [...cur, node];
      });
      setDirty(true);
      setAddMenu(null);
    },
    [t],
  );

  // Per-node patch helper used by the inspector to update shape/colour/etc.
  const patchNode = useCallback((id: number, patch: Partial<FloorNode>) => {
    setNodes((prev) =>
      (prev || []).map((n) => {
        if (n.id !== id) return n;
        const next = { ...(n as any), ...(patch as any) } as FloorNode;
        if ('w' in patch && next.w != null) {
          (next as any).w = snapSize(Number(next.w));
        }
        if ('h' in patch && next.h != null) {
          (next as any).h = snapSize(Number(next.h));
        }
        if ('w' in patch || 'h' in patch || 'x' in patch || 'y' in patch) {
          const box = floorNodeBox(next);
          const snapped = snapCenter(next.x, next.y, box.w, box.h);
          next.x = snapped.x;
          next.y = snapped.y;
        }
        return next;
      }),
    );
    setDirty(true);
  }, []);

  const alignToGrid = useCallback(() => {
    setNodes((prev) =>
      (prev || []).map((n) => {
        const w = snapSize(floorNodeBox(n).w);
        const h = snapSize(floorNodeBox(n).h);
        const snapped = snapCenter(n.x, n.y, w, h);
        return { ...(n as any), x: snapped.x, y: snapped.y, w, h };
      }),
    );
    setDirty(true);
  }, []);

  const save = useCallback(async () => {
    if (!nodes) return;
    if (layoutFailedRef.current) {
      setSaveError(t('tables.layoutLoadFailed'));
      return;
    }
    const noSeats = nodes.find(
      (n) => isFloorTableNode(n) && seatsInvalid(n.seats),
    );
    if (noSeats) {
      setSaveError(
        t('settingsFloor.seatsMinOn', { label: noSeats.label || '' }),
      );
      return;
    }
    // Same rules the till enforces on save (`floorLayoutCheck.ts`).
    const problem = floorLayoutProblem(nodes);
    if (problem) {
      setSaveError(
        problem.code === 'DUPLICATE_LABEL'
          ? t('settingsFloor.duplicateLabel', { label: problem.label })
          : problem.code === 'BAD_SEATS'
            ? t('settingsFloor.seatsMinOn', { label: problem.label })
            : t('settingsFloor.labelRequired'),
      );
      return;
    }
    setSaving(true);
    setSaveError(null);
    try {
      const ok = await (window as any).api.layout.save(
        userId,
        area,
        nodes,
        scope,
      );
      if (ok === false) {
        const msg = t('tables.layoutSaveFailed');
        setSaveError(msg);
        reportAppError(new Error(msg), {
          fallback: msg,
          key: `layout.save:${userId}:${area}:${scope}`,
        });
        return;
      }
      setDirty(false);
    } catch (e: any) {
      const msg = errorMessage(e, t('tables.layoutSaveFailed'));
      setSaveError(msg);
      reportAppError(e, {
        fallback: t('tables.layoutSaveFailed'),
        key: `layout.save:${userId}:${area}:${scope}`,
      });
    } finally {
      setSaving(false);
    }
  }, [nodes, userId, area, scope, t]);

  const tables = useMemo(() => (nodes || []).filter(isFloorTableNode), [nodes]);
  const areas = useMemo(() => (nodes || []).filter(isFloorAreaNode), [nodes]);
  const displayTables = useMemo(
    () => buildDisplayTables(tables, mergeGroups),
    [tables, mergeGroups],
  );
  const [mergeHoverKey, setMergeHoverKey] = useState<string | null>(null);
  const displayTablesRef = useRef(displayTables);
  displayTablesRef.current = displayTables;
  const mergeGroupsRef = useRef(mergeGroups);
  mergeGroupsRef.current = mergeGroups;
  const isOccupiedRef = useRef(isTableOccupied);
  isOccupiedRef.current = isTableOccupied;
  const onCommitMergesRef = useRef(onCommitMerges);
  onCommitMergesRef.current = onCommitMerges;
  const onMergeBlockedRef = useRef(onMergeBlocked);
  onMergeBlockedRef.current = onMergeBlocked;
  const pointerToLayoutRef = useRef<
    (
      clientX: number,
      clientY: number,
    ) => {
      x: number;
      y: number;
    }
  >((clientX, clientY) => ({ x: clientX, y: clientY }));

  const membersOccupied = useCallback((labels: string[]) => {
    const check = isOccupiedRef.current;
    if (!check) return false;
    return labels.some((l) => check(l));
  }, []);

  const findMergeTarget = useCallback(
    (source: DisplayTable, x: number, y: number): DisplayTable | null => {
      const size = tablePixelSize(source);
      const sourceFp = { x, y, w: size.w, h: size.h };
      for (const other of displayTablesRef.current) {
        if (other.displayKey === source.displayKey) continue;
        const os = tablePixelSize(other);
        if (
          tablesTouching(sourceFp, {
            x: other.x,
            y: other.y,
            w: os.w,
            h: os.h,
          })
        ) {
          return other;
        }
      }
      return null;
    },
    [],
  );

  const handleMergeHover = useCallback(
    (source: DisplayTable, x: number, y: number) => {
      const hit = findMergeTarget(source, x, y);
      setMergeHoverKey(hit?.displayKey ?? null);
    },
    [findMergeTarget],
  );

  const handleMergeDrop = useCallback(
    (source: DisplayTable, x: number, y: number): boolean => {
      setMergeHoverKey(null);
      const target = findMergeTarget(source, x, y);
      if (!target) return false;
      if (
        membersOccupied(source.memberLabels) ||
        membersOccupied(target.memberLabels)
      ) {
        onMergeBlockedRef.current?.();
        return false;
      }
      const next = mergeTableGroups(
        mergeGroupsRef.current,
        source.memberLabels,
        target.memberLabels,
        (source.x + target.x) / 2,
        (source.y + target.y) / 2,
      );
      onCommitMergesRef.current?.(next);
      return true;
    },
    [findMergeTarget, membersOccupied],
  );

  const renderTables = useMemo((): DisplayTable[] => {
    if (editable) {
      return tables.map((t) => ({
        ...t,
        memberLabels: [t.label],
        displayKey: `t-${t.id}`,
      }));
    }
    return displayTables;
  }, [editable, tables, displayTables]);

  const showToolbar = isEditor;

  // Observe the outer canvas wrapper so the read-only auto-fit
  // transform always uses the latest visible dimensions. Layout effect
  // so the first *paint* already has the fitted scale — useEffect ran
  // after paint and showed tables clustered at saved x/y for a frame.
  useLayoutEffect(() => {
    const el = outerRef.current;
    if (!el) return;
    const update = () => {
      const next = readCanvasBox(el);
      if (!isFloorCanvasFitReady(next)) return;
      rememberCanvasSize(next);
      setCanvasSize((prev) =>
        prev.w === next.w && prev.h === next.h ? prev : next,
      );
    };
    update();
    const ro = new ResizeObserver(() => update());
    ro.observe(el);
    return () => {
      try {
        ro.disconnect();
      } catch {
        /* ignore */
      }
    };
  }, []);

  // Auto-fit transform — applied only in read-only (waiter / host)
  // mode. Uniform contain-fit keeps the saved layout aspect ratio so a
  // plan that looks right on phones is not stretched on wide desktops.
  // (Children still support --floor-cx/--floor-cy counters; with uniform
  // scale they stay at 1.)
  const viewTransform = useMemo(() => {
    if (editable) return FLOOR_VIEW_IDENTITY;
    const cur = nodes || [];
    if (!cur.length) return FLOOR_VIEW_IDENTITY;
    return computeFloorViewTransform({
      canvasW: canvasSize.w,
      canvasH: canvasSize.h,
      nodes: cur as Array<{
        x?: number;
        y?: number;
        w?: number;
        h?: number;
        kind?: string;
      }>,
      fitPadding,
    });
  }, [editable, nodes, canvasSize.w, canvasSize.h, fitPadding]);

  const canvasFitReady = editable || isFloorCanvasFitReady(canvasSize);
  const showFloorSpinner =
    !editable &&
    (isFloorLayoutPending(nodes) ||
      (Boolean(nodes?.length) && !canvasFitReady));

  // -------- Pinch-to-zoom + drag-to-pan (read-only canvas) --------
  // Layered ON TOP of the auto-fit transform: hosts can pinch to zoom
  // into a section of the floor and pan around when zoomed in.
  const [userZoom, setUserZoom] = useState({ scale: 1, tx: 0, ty: 0 });
  const userZoomRef = useRef(userZoom);
  userZoomRef.current = userZoom;
  const viewTransformRef = useRef(viewTransform);
  viewTransformRef.current = viewTransform;
  const isZoomed = userZoom.scale > 1.02;
  const resetZoom = useCallback(
    () => setUserZoom({ scale: 1, tx: 0, ty: 0 }),
    [],
  );
  // Stable callback so MemoCircle does not re-render on every pinch frame
  // (an inline arrow here used to bust memo and thrash the whole floor).
  const pointerToLayout = useCallback((clientX: number, clientY: number) => {
    const outer = outerRef.current?.getBoundingClientRect();
    if (!outer) return { x: clientX, y: clientY };
    return clientToFloorLayout(
      clientX,
      clientY,
      outer,
      userZoomRef.current,
      viewTransformRef.current,
    );
  }, []);
  pointerToLayoutRef.current = pointerToLayout;

  useEffect(() => {
    const el = outerRef.current;
    if (!el || editable) return;
    // Hidden keep-alive floors must not capture pinch (preventDefault
    // would steal touches from the screen above).
    if (el.closest('[aria-hidden="true"]')) return;

    let pinchStart: {
      d0: number;
      midX: number;
      midY: number;
      scale: number;
      tx: number;
      ty: number;
    } | null = null;
    let panStart: {
      x: number;
      y: number;
      tx: number;
      ty: number;
      moved: boolean;
    } | null = null;
    let raf = 0;
    let pending: { scale: number; tx: number; ty: number } | null = null;

    const sanitizeZoom = (next: { scale: number; tx: number; ty: number }) => {
      const scale = Number(next.scale);
      const tx = Number(next.tx);
      const ty = Number(next.ty);
      if (
        !Number.isFinite(scale) ||
        !Number.isFinite(tx) ||
        !Number.isFinite(ty)
      ) {
        return { scale: 1, tx: 0, ty: 0 };
      }
      return {
        scale: Math.max(1, Math.min(5, scale)),
        tx,
        ty,
      };
    };

    // Coalesce touchmove → one React update per frame. Unbounded
    // setState on every touch event re-rendered every table and crashed
    // some Android/iOS WebViews mid-pinch (RR empty `{}` error).
    const commitZoom = (next: { scale: number; tx: number; ty: number }) => {
      pending = sanitizeZoom(next);
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        if (!pending) return;
        const z = pending;
        pending = null;
        userZoomRef.current = z;
        setUserZoom(z);
      });
    };

    // Use NATIVE TouchEvents (passive: false) instead of PointerEvents.
    // iOS WebKit drops the second pointer in some scenarios when the first
    // lands on an interactive child, but TouchEvents always report all
    // active fingers. preventDefault() also stops the OS double-tap-zoom.

    const ptFromTouch = (touch: Touch) => {
      const r = el.getBoundingClientRect();
      return { x: touch.clientX - r.left, y: touch.clientY - r.top };
    };

    const onTouchStart = (e: TouchEvent) => {
      const touches = e.touches;
      if (touches.length >= 2) {
        const a = ptFromTouch(touches[0]);
        const b = ptFromTouch(touches[1]);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        pinchStart = {
          d0: Math.max(1, Math.hypot(dx, dy)),
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
          scale: userZoomRef.current.scale,
          tx: userZoomRef.current.tx,
          ty: userZoomRef.current.ty,
        };
        panStart = null;
        e.preventDefault();
      } else if (touches.length === 1 && userZoomRef.current.scale > 1.02) {
        const p = ptFromTouch(touches[0]);
        panStart = {
          x: p.x,
          y: p.y,
          tx: userZoomRef.current.tx,
          ty: userZoomRef.current.ty,
          moved: false,
        };
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      const touches = e.touches;
      if (touches.length >= 2 && pinchStart) {
        const a = ptFromTouch(touches[0]);
        const b = ptFromTouch(touches[1]);
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d1 = Math.max(1, Math.hypot(dx, dy));
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const baseScale = Math.max(1, pinchStart.scale);
        const ratio = d1 / pinchStart.d0;
        const newScale = Math.max(1, Math.min(5, baseScale * ratio));
        const k = newScale / baseScale;
        const newTx =
          pinchStart.midX -
          k * (pinchStart.midX - pinchStart.tx) +
          (midX - pinchStart.midX);
        const newTy =
          pinchStart.midY -
          k * (pinchStart.midY - pinchStart.ty) +
          (midY - pinchStart.midY);
        commitZoom({ scale: newScale, tx: newTx, ty: newTy });
        e.preventDefault();
      } else if (touches.length === 1 && panStart) {
        const p = ptFromTouch(touches[0]);
        const dxp = p.x - panStart.x;
        const dyp = p.y - panStart.y;
        if (!panStart.moved && Math.hypot(dxp, dyp) > 6) panStart.moved = true;
        if (panStart.moved) {
          commitZoom({
            scale: userZoomRef.current.scale,
            tx: panStart.tx + dxp,
            ty: panStart.ty + dyp,
          });
          e.preventDefault();
        }
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinchStart = null;
      if (e.touches.length === 0) panStart = null;
    };

    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      el.removeEventListener('touchstart', onTouchStart as any);
      el.removeEventListener('touchmove', onTouchMove as any);
      el.removeEventListener('touchend', onTouchEnd as any);
      el.removeEventListener('touchcancel', onTouchEnd as any);
    };
  }, [editable]);

  // Listen for shared-layout updates: when the admin saves the layout
  // for this area on any device, every other device's read-only floor
  // view refetches without a page refresh.
  useEffect(() => {
    // The fetch below outlives the event that started it. If the waiter
    // switches dining section (or leaves the floor) while it is in flight, a
    // late reply would drop the previous area's table positions onto the view
    // they are now looking at.
    let cancelled = false;
    const reloadLayout = () => {
      // Don't blow away an in-progress edit: when the editor is open
      // (`dirty === true`), respect the local draft and let the admin
      // save explicitly. Read-only views always pick up the change.
      if (editable && dirty) return;
      invalidateLayoutCache(area);
      (async () => {
        try {
          const saved = await readLayout(area, { userId, scope }).catch(
            (e: unknown) => {
              reportAppError(e, {
                fallback: t('tables.layoutLoadFailed'),
                key: `layout.get:${userId}:${area}:${scope}`,
              });
              return null;
            },
          );
          if (cancelled) return;
          if (!Array.isArray(saved)) return;
          setLayoutFailed(false);
          setSaveError(null);
          setNodes(normaliseSavedNodes(saved));
          setDirty(false);
          setLayoutVersion((v) => v + 1);
        } catch (e) {
          reportAppError(e, {
            fallback: t('tables.layoutLoadFailed'),
            key: `layout.get:${userId}:${area}:${scope}`,
          });
        }
      })();
    };
    const onLayoutChanged = (ev: any) => {
      try {
        const detail = (ev?.detail || {}) as { area?: string };
        if (!area || !detail.area || detail.area !== area) return;
        reloadLayout();
      } catch (e) {
        reportAppError(e, {
          fallback: t('tables.layoutLoadFailed'),
          key: `layout.event:${area}`,
        });
      }
    };
    const onSyncCatchup = () => {
      if (!area) return;
      reloadLayout();
    };
    window.addEventListener('pos:layoutChanged', onLayoutChanged);
    window.addEventListener('pos:syncCatchup', onSyncCatchup);
    return () => {
      cancelled = true;
      window.removeEventListener('pos:layoutChanged', onLayoutChanged);
      window.removeEventListener('pos:syncCatchup', onSyncCatchup);
    };
  }, [area, userId, scope, editable, dirty, t]);

  const shellStaticHeightClasses =
    'h-[calc(100dvh-260px)] min-h-[320px] sm:h-[calc(100vh-300px)] sm:min-h-[420px] max-h-[1100px]';

  return (
    <div
      className={
        fillAvailableHeight
          ? `flex min-h-0 flex-1 flex-col ${flush ? 'h-full gap-0' : 'gap-2'}`
          : 'space-y-2'
      }
    >
      {showToolbar && (
        <div className="relative flex shrink-0 items-center gap-2 flex-wrap">
          <Button
            variant={editable ? 'primary' : 'secondary'}
            onClick={() => onEditableChange?.(!editable)}
          >
            {editable
              ? t('settingsFloor.preview')
              : t('settingsFloor.editLayout')}
          </Button>
          {editable && (
            <>
              <div className="relative" data-floor-add-menu>
                <Button
                  variant="primary"
                  onClick={() =>
                    setAddMenu((m) => (m === 'table' ? null : 'table'))
                  }
                >
                  {t('settingsFloor.addTable')}
                </Button>
                {addMenu === 'table' && (
                  <div
                    data-floor-add-menu
                    className="absolute z-30 mt-1 left-0 w-56 rounded border border-[var(--pos-border)] bg-[var(--pos-surface)] p-1 shadow-lg"
                  >
                    {TABLE_SHAPE_PRESETS.map((p) => (
                      <Button
                        key={p.shape}
                        variant="ghost"
                        block
                        className="justify-start"
                        onClick={() => addTableOfShape(p)}
                      >
                        <ShapePreview kind="table" shape={p.shape} />
                        <span className="text-sm">
                          {tableShapeLabel(t, p.shape)}
                        </span>
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative" data-floor-add-menu>
                <Button
                  variant="primary"
                  onClick={() =>
                    setAddMenu((m) => (m === 'shape' ? null : 'shape'))
                  }
                >
                  {t('settingsFloor.addShape')}
                </Button>
                {addMenu === 'shape' && (
                  <div
                    data-floor-add-menu
                    className="absolute z-30 mt-1 left-0 w-56 rounded border border-[var(--pos-border)] bg-[var(--pos-surface)] p-1 shadow-lg"
                  >
                    {AREA_VARIANT_PRESETS.map((p) => (
                      <Button
                        key={p.variant}
                        variant="ghost"
                        block
                        className="justify-start"
                        onClick={() => addAreaOfVariant(p)}
                      >
                        <ShapePreview kind="area" variant={p.variant} />
                        <span className="text-sm">
                          {areaVariantLabel(t, p.variant)}
                        </span>
                      </Button>
                    ))}
                  </div>
                )}
              </div>
              <Button
                onClick={alignToGrid}
                title={t('settingsFloor.alignTitle')}
              >
                {t('settingsFloor.alignGrid')}
              </Button>
            </>
          )}
          {(editable || dirty) && (
            <>
              <Button
                variant="primary"
                disabled={saving || !dirty}
                onClick={() => void save()}
              >
                {saving
                  ? t('common.saving')
                  : dirty
                    ? t('settingsFloor.saveLayout')
                    : t('settingsFloor.saved')}
              </Button>
              {saveError ? (
                <span className="text-xs text-danger">{saveError}</span>
              ) : null}
            </>
          )}
        </div>
      )}

      {/* Outer shell provides the visual frame. In editor mode it
          allows horizontal scroll for design widths > viewport. In
          read-only mode we auto-fit so no scroll is needed and the
          floor stretches to fill the entire canvas. The editor grid
          lives on the dining-room plate (same coords as the pieces). */}
      <div
        ref={outerRef}
        className={`relative pos-floor-canvas ${
          editable ? 'pos-floor-canvas--editor' : ''
        } ${flush ? '' : 'rounded-lg border border-[var(--pos-border-strong)]'} ${
          fillAvailableHeight ? 'min-h-0 flex-1' : shellStaticHeightClasses
        } ${editable ? 'overflow-x-auto overflow-y-hidden' : 'overflow-hidden touch-none'}`}
      >
        {showFloorSpinner ? (
          <PageSpinner variant="quiet" message={t('tables.loading')} />
        ) : null}
        {!editable && isZoomed && (
          <button
            type="button"
            onClick={resetZoom}
            className="absolute top-2 right-2 z-20 px-2.5 py-1.5 rounded-full bg-[var(--pos-surface)]/90 text-xs font-semibold text-[var(--pos-fg)] border border-[var(--pos-border)] shadow-lg active:scale-95"
            title={t('tables.resetZoom')}
            aria-label={t('tables.resetZoom')}
          >
            {String(
              t('tables.resetZoomPct', {
                pct: Math.round(userZoom.scale * 100),
              }),
            )}
          </button>
        )}
        <div
          className={editable ? 'contents' : 'absolute inset-0 touch-none'}
          style={
            editable
              ? undefined
              : ({
                  // User pinch-zoom + pan layer wraps the auto-fit
                  // transform so hosts can zoom into busy parts of the
                  // floor without disrupting the read-only fit.
                  transform: `translate(${Number.isFinite(userZoom.tx) ? userZoom.tx : 0}px, ${Number.isFinite(userZoom.ty) ? userZoom.ty : 0}px) scale(${Number.isFinite(userZoom.scale) ? userZoom.scale : 1})`,
                  transformOrigin: '0 0',
                  transition: 'none',
                  visibility: canvasFitReady ? 'visible' : 'hidden',
                } as React.CSSProperties)
          }
        >
          <div
            ref={canvasRef}
            // Editor: keep `min-w-[760px]` so the design surface has room
            // and admins can scroll horizontally on narrow viewports.
            // Read-only: fill the outer wrapper exactly so the auto-fit
            // transform below maps the layout into the visible viewport.
            className={
              editable
                ? 'relative w-full min-w-[760px] sm:min-w-0 h-full touch-pan-x touch-pan-y'
                : 'absolute inset-0 touch-none pos-floor-canvas--fitted'
            }
            style={
              editable
                ? ({
                    // Centre the loaded layout (translate only, scale 1) so
                    // the editor mirrors the centred waiter view. Drag math
                    // is delta-based, so this visual offset doesn't affect it.
                    transform: `translate(${editorOffset.tx}px, ${editorOffset.ty}px)`,
                    transformOrigin: 'top left',
                    transition: 'none',
                  } as React.CSSProperties)
                : ({
                    transform: `translate(${viewTransform.tx}px, ${viewTransform.ty}px) scale(${viewTransform.scaleX}, ${viewTransform.scaleY})`,
                    transformOrigin: 'top left',
                    transition: 'none',
                    // Children read these to counter-distort their own
                    // shapes if scaleX/scaleY ever diverge; uniform fit
                    // keeps them at 1.
                    ['--floor-cx' as any]:
                      viewTransform.scaleX > 0
                        ? viewTransform.scale / viewTransform.scaleX
                        : 1,
                    ['--floor-cy' as any]:
                      viewTransform.scaleY > 0
                        ? viewTransform.scale / viewTransform.scaleY
                        : 1,
                  } as React.CSSProperties)
            }
            onClick={(e) => {
              // Click on empty canvas / dining room deselects.
              if (!editable) return;
              const t = e.target as HTMLElement | null;
              if (
                e.target === e.currentTarget ||
                t?.closest('[data-floor-room]')
              )
                setSelectedId(null);
            }}
          >
            {editable && (
              <div
                data-floor-room
                className="absolute pointer-events-none"
                style={{
                  left: 0,
                  top: 0,
                  width: FLOOR_ROOM_W,
                  height: FLOOR_ROOM_H,
                  backgroundColor: 'var(--pos-floor-room)',
                  backgroundImage:
                    'linear-gradient(rgba(251,191,36,0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(251,191,36,0.07) 1px, transparent 1px)',
                  backgroundSize: `${FLOOR_GRID}px ${FLOOR_GRID}px`,
                  boxShadow: '0 0 0 2px rgba(251, 191, 36, 0.45)',
                  borderRadius: 4,
                }}
              >
                <div className="absolute left-2 top-1.5 text-2xs uppercase tracking-wider text-warning/80 font-semibold">
                  {t('settingsFloor.diningRoom')}
                </div>
                <div className="absolute left-1/2 -translate-x-1/2 bottom-1.5 text-2xs uppercase tracking-wider text-warning-on/90 font-semibold flex flex-col items-center leading-tight">
                  <span className="opacity-50 text-xs">▾</span>
                  {t('settingsFloor.entrance')}
                </div>
                {isFloorLayoutVacant(nodes) && (
                  <div className="absolute inset-0 flex items-center justify-center text-sm text-warning-on/70 text-center px-8">
                    {t('settingsFloor.startHere')}
                  </div>
                )}
              </div>
            )}
            {canvasFitReady &&
              areas.map((a) => (
                <MemoAreaRect
                  key={`a-${a.id}`}
                  node={a}
                  editable={editable}
                  selected={selectedId === a.id}
                  onSelect={() => setSelectedId(a.id)}
                  onMove={handleMove}
                  onResize={handleAreaResize}
                  onRename={handleAreaRename}
                  onDelete={handleDelete}
                />
              ))}
            {canvasFitReady &&
              renderTables.map((t) => {
                const canMergeDrag =
                  mergeEnabled && !editable && !membersOccupied(t.memberLabels);
                const traced = Boolean(
                  highlightLabels?.some((label) =>
                    t.memberLabels.includes(label),
                  ),
                );
                return (
                  <MemoCircle
                    key={t.displayKey}
                    node={t}
                    editable={editable}
                    selected={selectedId === t.id || traced}
                    mergeHighlight={mergeHoverKey === t.displayKey}
                    mergeDragEnabled={canMergeDrag}
                    onMove={handleMove}
                    onClick={() => {
                      if (editable) {
                        setSelectedId(t.id);
                        return;
                      }
                      onTableClick?.(t.memberLabels[0], t.memberLabels);
                    }}
                    onLongPress={
                      editable || !onTableLongPress
                        ? undefined
                        : (pos) =>
                            onTableLongPress({
                              label: t.memberLabels[0],
                              members: t.memberLabels,
                              clientX: pos.clientX,
                              clientY: pos.clientY,
                            })
                    }
                    onMergeMove={
                      canMergeDrag
                        ? (x, y) => handleMergeHover(t, x, y)
                        : undefined
                    }
                    onMergeDrop={
                      canMergeDrag
                        ? (x, y) => handleMergeDrop(t, x, y)
                        : undefined
                    }
                    pointerToLayout={pointerToLayout}
                    onMergeDragEnd={() => setMergeHoverKey(null)}
                    onDelete={() => handleDelete(t.id)}
                    colorClass={
                      pickGroupColorClass(
                        t.memberLabels,
                        colorByLabel,
                        unlistedColorClass,
                      ) ?? undefined
                    }
                    badge={
                      pickGroupUsageCount(t.memberLabels, usageCountByLabel)
                        ? undefined
                        : pickGroupBadge(t.memberLabels, badgeByLabel)
                    }
                    a11yStatus={pickGroupBadge(t.memberLabels, a11yByLabel)}
                    usageCount={pickGroupUsageCount(
                      t.memberLabels,
                      usageCountByLabel,
                    )}
                  />
                );
              })}
            {isFloorLayoutVacant(nodes) && !layoutFailed && !editable && (
              <div className="absolute inset-0 flex items-center justify-center text-sm opacity-70 text-center px-4">
                {emptyMessage ||
                  (showToolbar
                    ? t('settingsFloor.emptyHint')
                    : t('settingsFloor.noLayoutYet'))}
              </div>
            )}
          </div>
        </div>
        {/* Keep the inspector on the visible frame, not inside the
            translated dining-room canvas — otherwise fullscreen
            centring pushes it off the right edge. */}
        {editable && selectedId != null && (
          <Inspector
            node={(nodes || []).find((n) => n.id === selectedId) || null}
            onChange={patchNode}
            onClose={() => setSelectedId(null)}
            onDelete={(id) => {
              handleDelete(id);
              setSelectedId(null);
            }}
            onRelabel={handleAreaRename}
          />
        )}
      </div>
    </div>
  );
}
