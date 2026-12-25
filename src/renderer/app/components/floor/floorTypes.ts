// Tables can render as one of three shapes. `circle` is the historical
// default and is preserved when the saved layout doesn't include `shape`.
export type TableShape = 'circle' | 'square' | 'rect';

export type FloorTableNode = {
  id: number;
  kind?: 'TABLE';
  label: string;
  x: number;
  y: number;
  // Visual customisation. All optional — older layouts simply omit them
  // and we fall back to `circle` / 64×64 / no seat badge.
  shape?: TableShape;
  w?: number;
  h?: number;
  seats?: number;
  /** Optional CSS fill color for the table surface when free / in the editor. */
  color?: string;
};

// Decor / fixture pieces that go behind the tables on the floor map.
// Each `variant` has its own visual treatment so a real restaurant
// floor reads at a glance: walls are dark blocks, bars are warm
// counters, plants are small green discs, etc.
export type AreaVariant =
  | 'rect' // labelled outlined rectangle (legacy)
  | 'wall'
  | 'bar'
  | 'door'
  | 'plant'
  | 'pillar'
  | 'window'
  | 'stairs';

export type FloorAreaNode = {
  id: number;
  kind: 'AREA';
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  variant?: AreaVariant;
  /** Optional CSS color override for the fill. Falls back to the
   *  variant's default palette. Stored as a CSS color string so we can
   *  ship a small swatch picker without depending on Tailwind classes
   *  in the saved JSON. */
  color?: string;
};

export type FloorNode = FloorTableNode | FloorAreaNode;

export function isFloorAreaNode(n: FloorNode): n is FloorAreaNode {
  return (n as any)?.kind === 'AREA';
}

export function isFloorTableNode(n: FloorNode): n is FloorTableNode {
  return !isFloorAreaNode(n);
}
