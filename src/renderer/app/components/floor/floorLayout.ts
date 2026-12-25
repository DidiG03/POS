import { type FloorFitPadding } from '../../../utils/floorLayoutState';
import { peekLayout } from '../../../utils/posReadCache';
import {
  formatMergeLabel,
  pruneMergeGroups,
  type TableMergeGroup,
} from '@shared/tableMerge';
import {
  TableShape,
  FloorTableNode,
  AreaVariant,
  FloorAreaNode,
  FloorNode,
  isFloorTableNode,
} from './floorTypes';

export function nextAreaId(cur: FloorNode[] | null): number {
  const ids = (cur || []).map((n) => n.id);
  const min = ids.length ? Math.min(...ids) : 0;
  return min <= 0 ? min - 1 : -1;
}

export function normaliseSavedNodes(saved: any[]): FloorNode[] {
  const tables = (saved as any[])
    .filter((n) => !n?.kind || n.kind === 'TABLE')
    .map((n: any, i: number) => {
      const m = String(n.label || '').match(/^(?:[^0-9]*)(\d+)$/);
      const num = m ? Number(m[1]) : i + 1;
      const shape: TableShape =
        n?.shape === 'square' || n?.shape === 'rect' ? n.shape : 'circle';
      return {
        id: Number(n.id) || i + 1,
        kind: 'TABLE' as const,
        label: String(n.label || `T${num}`),
        x: Number(n.x || 0),
        y: Number(n.y || 0),
        shape,
        w:
          Number.isFinite(Number(n?.w)) && Number(n.w) > 0
            ? Number(n.w)
            : shape === 'rect'
              ? 100
              : 64,
        h:
          Number.isFinite(Number(n?.h)) && Number(n.h) > 0
            ? Number(n.h)
            : shape === 'rect'
              ? 56
              : 64,
        seats:
          Number.isFinite(Number(n?.seats)) && Number(n.seats) > 0
            ? Number(n.seats)
            : undefined,
        color:
          typeof n?.color === 'string' && n.color.trim()
            ? n.color.trim()
            : undefined,
      } as FloorTableNode;
    });
  const areas = (saved as any[])
    .filter((n) => n?.kind === 'AREA')
    .map((a: any, idx: number) => {
      const variant: AreaVariant = isAreaVariant(a?.variant)
        ? a.variant
        : 'rect';
      return {
        id: Number(a?.id) || -(idx + 1),
        kind: 'AREA' as const,
        label: String(a?.label ?? ''),
        x: Number(a?.x || 160),
        y: Number(a?.y || 160),
        w: Math.max(8, Number(a?.w || 220)),
        h: Math.max(8, Number(a?.h || 140)),
        variant,
        color:
          typeof a?.color === 'string' && a.color.trim() ? a.color : undefined,
      } as FloorAreaNode;
    });
  return [...(areas as any), ...(tables as any)];
}

export function isAreaVariant(v: any): v is AreaVariant {
  return (
    v === 'rect' ||
    v === 'wall' ||
    v === 'bar' ||
    v === 'door' ||
    v === 'plant' ||
    v === 'pillar' ||
    v === 'window' ||
    v === 'stairs'
  );
}

export function nodesFromCachedLayout(area: string): FloorNode[] | null {
  if (!area) return [];
  const saved = peekLayout(area);
  if (saved === undefined) return null;
  return saved.length ? normaliseSavedNodes(saved) : [];
}

// Survive FloorCanvas remounts (area switch / user change) so the first
// paint can reuse the last measured box instead of flashing identity
// scale (tables clustered in saved coordinates) then spreading.
export let lastMeasuredCanvasSize = { w: 0, h: 0 };

export function readCanvasBox(el: HTMLElement | null): {
  w: number;
  h: number;
} {
  if (!el) return { w: 0, h: 0 };
  const r = el.getBoundingClientRect();
  return {
    w: Math.max(0, Math.floor(r.width)),
    h: Math.max(0, Math.floor(r.height)),
  };
}

export function rememberCanvasSize(next: { w: number; h: number }): {
  w: number;
  h: number;
} {
  if (next.w > 0 && next.h > 0) lastMeasuredCanvasSize = next;
  return next;
}

export function nextTableLabel(cur: FloorNode[] | null): string {
  const used = new Set<number>();
  for (const n of cur || []) {
    if (!isFloorTableNode(n)) continue;
    const m = String(n.label).match(/^(?:[^0-9]*)(\d+)$/);
    if (m) used.add(Number(m[1]));
  }
  let i = 1;
  while (used.has(i)) i++;
  return `T${i}`;
}

export type ColorMap = Record<string, string>;

// label -> tailwind class
export type BadgeMap = Record<string, string | null | undefined>;

export type DisplayTable = FloorTableNode & {
  memberLabels: string[];
  displayKey: string;
};

export function tablePixelSize(node: FloorTableNode): { w: number; h: number } {
  const shape: TableShape = node.shape ?? 'circle';
  return {
    w: Math.max(36, Number(node.w) || (shape === 'rect' ? 100 : 64)),
    h: Math.max(36, Number(node.h) || (shape === 'rect' ? 56 : 64)),
  };
}

export function occupancyColorRank(cls?: string | null): number {
  const s = String(cls || '');
  // Merged tables show the most urgent state (`@shared/tableState`).
  if (s.includes('ring-danger')) return 7;
  // Matches the fills in `statusLook.ts` and `reservationFloorColor.ts`:
  // bill asked for / arriving soon, occupied, ordered or booked, served,
  // seated.
  if (s.includes('bg-notice') || s.includes('bg-accent')) return 6;
  if (s.includes('bg-danger')) return 5;
  if (s.includes('bg-warning')) return 4;
  if (s.includes('bg-success')) return 3;
  if (s.includes('bg-info')) return 2;
  if (s) return 1;
  return 0;
}

export function pickGroupColorClass(
  labels: string[],
  colorByLabel?: ColorMap,
  fallback?: string,
): string | undefined {
  let best = fallback;
  let bestRank = occupancyColorRank(fallback);
  for (const label of labels) {
    const cls = colorByLabel?.[label];
    const rank = occupancyColorRank(cls);
    if (rank > bestRank) {
      best = cls;
      bestRank = rank;
    }
  }
  return best;
}

export function pickGroupBadge(
  labels: string[],
  badgeByLabel?: BadgeMap,
): string | undefined {
  for (const label of labels) {
    const badge = badgeByLabel?.[label];
    if (badge) return badge;
  }
  return undefined;
}

export function pickGroupUsageCount(
  labels: string[],
  usageCountByLabel?: Record<string, number>,
): number | undefined {
  if (!usageCountByLabel) return undefined;
  const n = labels.reduce(
    (sum, label) => sum + (Number(usageCountByLabel[label]) || 0),
    0,
  );
  return n > 0 ? n : undefined;
}

export function buildDisplayTables(
  tables: FloorTableNode[],
  mergeGroups: TableMergeGroup[],
): DisplayTable[] {
  const known = tables.map((t) => t.label);
  const groups = pruneMergeGroups(mergeGroups, known);
  const hidden = new Set(groups.flatMap((g) => g.labels));
  const byLabel = new Map(tables.map((t) => [t.label, t] as const));
  const out: DisplayTable[] = [];
  for (const t of tables) {
    if (hidden.has(t.label)) continue;
    out.push({
      ...t,
      memberLabels: [t.label],
      displayKey: `t-${t.id}`,
    });
  }
  for (const g of groups) {
    const members = g.labels
      .map((l) => byLabel.get(l))
      .filter((n): n is FloorTableNode => !!n);
    if (members.length < 2) continue;
    const sizes = members.map(tablePixelSize);
    const maxW = Math.max(...sizes.map((s) => s.w));
    const maxH = Math.max(...sizes.map((s) => s.h));
    const extra = Math.min(32, 10 * (members.length - 1));
    const seats = members.reduce((sum, m) => sum + (Number(m.seats) || 0), 0);
    const midX = members.reduce((sum, m) => sum + m.x, 0) / members.length;
    const midY = members.reduce((sum, m) => sum + m.y, 0) / members.length;
    const minX = Math.min(...members.map((m) => m.x));
    const maxX = Math.max(...members.map((m) => m.x));
    const minY = Math.min(...members.map((m) => m.y));
    const maxY = Math.max(...members.map((m) => m.y));
    const pad = Math.max(maxW, maxH, 80);
    const gx = Number(g.x);
    const gy = Number(g.y);
    const offFloor =
      !Number.isFinite(gx) ||
      !Number.isFinite(gy) ||
      gx < minX - pad ||
      gx > maxX + pad ||
      gy < minY - pad ||
      gy > maxY + pad;
    out.push({
      ...members[0],
      label: formatMergeLabel(g.labels),
      x: offFloor ? midX : gx,
      y: offFloor ? midY : gy,
      w: maxW + extra,
      h: Math.max(maxH, Math.round(maxH + extra * 0.35)),
      seats: seats || members[0].seats,
      memberLabels: [...g.labels],
      displayKey: `g-${g.id}`,
    });
  }
  return out;
}

export type FloorCanvasProps = {
  userId: number;
  area: string;
  scope?: string; // layout namespace; default 'pos'
  editable: boolean;
  onEditableChange?: (next: boolean) => void;
  /** Grow to fill a parent flex column (reservations floor). Default uses viewport-based height for modals. */
  fillAvailableHeight?: boolean;
  /** Drop rounded border so the floor can bleed to the page edges. */
  flush?: boolean;
  /** Extra inset for the read-only auto-fit (waiter overlays). */
  fitPadding?: FloorFitPadding;
  emptyMessage?: string;
  // Visual overrides
  colorByLabel?: ColorMap;
  /** Applied when colorByLabel is set but this table has no entry (host free tables). */
  unlistedColorClass?: string;
  badgeByLabel?: BadgeMap;
  /** Spoken detail for the table button, instead of the glyph badge. */
  a11yByLabel?: BadgeMap;
  /** When set, tables show a divider + this count under the label. */
  usageCountByLabel?: Record<string, number>;
  /** Labels to ring so a notification can point at a table on the floor. */
  highlightLabels?: string[];
  // Interactions
  onTableClick?: (label: string, members?: string[]) => void;
  /** Press-and-hold or right-click on a table (host floor, not the layout editor). */
  onTableLongPress?: (info: {
    label: string;
    members: string[];
    clientX: number;
    clientY: number;
  }) => void;
  /** Fired after the layout for `area` is loaded (saved nodes, or empty). */
  onLayoutReady?: (info: { area: string; tableCount: number }) => void;
  /** Host floor: drag two free tables together to merge them. */
  mergeEnabled?: boolean;
  mergeGroups?: TableMergeGroup[];
  isTableOccupied?: (label: string) => boolean;
  onCommitMerges?: (groups: TableMergeGroup[]) => void;
  onMergeBlocked?: () => void;
};
