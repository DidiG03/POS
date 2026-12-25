/**
 * Where to draw chairs around a floor-plan table, so it reads as a table
 * and not a dot. Positions are chair centres in the table's own box
 * (0..w, 0..h); chairs sit just outside the edge. `rotate` turns the
 * chair so its long side faces the table.
 */
export type ChairSpot = { x: number; y: number; rotate: number };

/** Chairs drawn when the table has no seat count saved. */
export function defaultChairCount(shape: 'circle' | 'square' | 'rect'): number {
  return shape === 'rect' ? 6 : 4;
}

/** Most chairs drawn; a bigger table shows its number instead. */
export const MAX_DRAWN_CHAIRS = 12;

// Centre of a chair from the table edge: clear of the 6px idle ring.
const GAP = 10;

export function chairSpots(
  shape: 'circle' | 'square' | 'rect',
  w: number,
  h: number,
  seats: number,
): ChairSpot[] {
  const n = Math.floor(Number(seats));
  if (!Number.isFinite(n) || n <= 0 || n > MAX_DRAWN_CHAIRS) return [];
  if (shape === 'circle') {
    const rx = w / 2 + GAP;
    const ry = h / 2 + GAP;
    return Array.from({ length: n }, (_, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      return {
        x: w / 2 + rx * Math.cos(a),
        y: h / 2 + ry * Math.sin(a),
        rotate: (a * 180) / Math.PI + 90,
      };
    });
  }
  // Sides in fill order. A long table seats along its long sides first;
  // a square one goes round all four.
  const longIsWidth = w >= h;
  const sides: Array<'top' | 'bottom' | 'left' | 'right'> =
    shape === 'square' || n > 8
      ? ['top', 'bottom', 'left', 'right']
      : longIsWidth
        ? ['top', 'bottom']
        : ['left', 'right'];
  const count: Record<string, number> = {
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  };
  for (let i = 0; i < n; i += 1) count[sides[i % sides.length]] += 1;
  const out: ChairSpot[] = [];
  const along = (k: number, len: number, i: number) =>
    (len * (i + 1)) / (k + 1);
  for (let i = 0; i < count.top; i += 1)
    out.push({ x: along(count.top, w, i), y: -GAP, rotate: 0 });
  for (let i = 0; i < count.bottom; i += 1)
    out.push({ x: along(count.bottom, w, i), y: h + GAP, rotate: 0 });
  for (let i = 0; i < count.left; i += 1)
    out.push({ x: -GAP, y: along(count.left, h, i), rotate: 90 });
  for (let i = 0; i < count.right; i += 1)
    out.push({ x: w + GAP, y: along(count.right, h, i), rotate: 90 });
  return out;
}
