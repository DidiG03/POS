import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { seatsInvalid } from '../../../utils/floorLayoutState';
import { TABLE_COLOR_PALETTE } from '@shared/floorTableStyle';
import { IconClose } from '../../../components/icons';
import { Button, IconButton } from '../../../components/ui/Button';
import {
  TableShape,
  FloorTableNode,
  AreaVariant,
  FloorAreaNode,
  FloorNode,
  isFloorTableNode,
} from './floorTypes';

// ---- Shape catalogues used by the toolbar dropdowns ----

export const TABLE_SHAPE_PRESETS: Array<{
  shape: TableShape;
  w: number;
  h: number;
  seats: number;
}> = [
  { shape: 'circle', w: 64, h: 64, seats: 2 },
  { shape: 'square', w: 64, h: 64, seats: 4 },
  { shape: 'rect', w: 96, h: 64, seats: 6 },
];

export const AREA_VARIANT_PRESETS: Array<{
  variant: AreaVariant;
  w: number;
  h: number;
  /** Text key of the name a new one gets; without it, it has none. */
  nameKey?: string;
}> = [
  { variant: 'rect', w: 224, h: 144, nameKey: 'settingsFloor.area' },
  { variant: 'wall', w: 224, h: 16 },
  { variant: 'bar', w: 224, h: 48, nameKey: 'settingsFloor.bar' },
  { variant: 'door', w: 64, h: 16, nameKey: 'settingsFloor.door' },
  { variant: 'plant', w: 48, h: 48 },
  { variant: 'pillar', w: 32, h: 32 },
  { variant: 'window', w: 160, h: 16 },
  { variant: 'stairs', w: 128, h: 64, nameKey: 'settingsFloor.stairs' },
];

export function tableShapeLabel(
  t: (key: string) => string,
  shape: TableShape,
): string {
  if (shape === 'circle') return t('settingsFloor.shapeRound');
  if (shape === 'square') return t('settingsFloor.shapeSquare');
  return t('settingsFloor.shapeRect');
}

export function areaVariantLabel(
  t: (key: string) => string,
  variant: AreaVariant,
): string {
  switch (variant) {
    case 'rect':
      return t('settingsFloor.plainArea');
    case 'wall':
      return t('settingsFloor.wall');
    case 'bar':
      return t('settingsFloor.barCounter');
    case 'door':
      return t('settingsFloor.door');
    case 'plant':
      return t('settingsFloor.plant');
    case 'pillar':
      return t('settingsFloor.pillar');
    case 'window':
      return t('settingsFloor.window');
    case 'stairs':
      return t('settingsFloor.stairs');
    default:
      return variant;
  }
}

export const SHAPE_COLOR_PALETTE: string[] = [
  '#6b7280', // slate gray
  '#374151', // dark gray (walls)
  '#92400e', // brown (bar / wood)
  '#b45309', // amber (warm wood)
  '#15803d', // emerald (plants)
  '#0e7490', // cyan (window)
  '#7c3aed', // violet (decorative)
  '#be123c', // rose (warning / fire exit)
];

// ---------- Inspector (admin-only properties panel) ----------

export function Inspector({
  node,
  onChange,
  onClose,
  onDelete,
  onRelabel,
}: {
  node: FloorNode | null;
  onChange: (id: number, patch: Partial<FloorNode>) => void;
  onClose: () => void;
  onDelete: (id: number) => void;
  onRelabel: (id: number, label: string) => boolean | void;
}) {
  const { t } = useTranslation();
  const [label, setLabel] = useState(node?.label ?? '');
  const [seatsDraft, setSeatsDraft] = useState('');
  useEffect(() => {
    setLabel(node?.label ?? '');
  }, [node?.id, node?.label]);
  useEffect(() => {
    setSeatsDraft('');
  }, [node?.id]);
  if (!node) return null;
  const isTable = isFloorTableNode(node);
  return (
    <div className="pointer-events-auto absolute top-2 right-2 z-30 max-h-[calc(100%-16px)] w-60 overflow-y-auto rounded-lg border border-[var(--pos-border)] bg-[var(--pos-surface)] text-sm shadow-xl backdrop-blur">
      <div className="flex items-center gap-2 border-b border-[var(--pos-border)] px-3 py-2">
        <span className="text-xs uppercase tracking-wide opacity-70">
          {isTable ? t('common.table') : t('settingsFloor.shapeNoun')}
        </span>
        <span className="ml-auto" />
        <IconButton
          label={t('common.close')}
          icon={<IconClose />}
          onClick={onClose}
        />
      </div>
      <div className="p-3 space-y-3">
        <div>
          <div className="text-xs opacity-70 mb-1">
            {t('settingsFloor.nameLabel')}
          </div>
          <input
            className="pos-input w-full"
            value={label}
            placeholder={isTable ? 'T1' : t('settingsFloor.noLabel')}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={() => {
              const next = label.trim();
              if (isTable && !next) {
                setLabel(node.label);
                return;
              }
              if (next !== node.label && onRelabel(node.id, next) === false) {
                setLabel(node.label);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        </div>
        {isTable ? (
          <>
            <div>
              <div className="text-xs opacity-70 mb-1">
                {t('settingsFloor.shapeNoun')}
              </div>
              <div className="flex gap-1">
                {TABLE_SHAPE_PRESETS.map((p) => {
                  const active = (node.shape ?? 'circle') === p.shape;
                  return (
                    <button
                      key={p.shape}
                      type="button"
                      className={`flex flex-1 flex-col items-center gap-1 rounded border px-2 py-2 ${
                        active
                          ? 'border-[var(--pos-accent)] bg-[var(--pos-accent-soft)]'
                          : 'border-[var(--pos-border)] bg-[var(--pos-surface-2)] hover:bg-[var(--pos-hover)]'
                      }`}
                      onClick={() =>
                        onChange(node.id, {
                          shape: p.shape,
                          w: p.w,
                          h: p.h,
                        } as Partial<FloorTableNode>)
                      }
                    >
                      <ShapePreview kind="table" shape={p.shape} />
                      <span className="text-2xs opacity-80">
                        {tableShapeLabel(t, p.shape)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="text-xs opacity-70 mb-1">
                {t('settingsFloor.seats')}
              </div>
              <input
                type="number"
                min={1}
                max={20}
                step={1}
                className={`pos-input w-full ${
                  seatsInvalid(node.seats) ? 'border-danger' : ''
                }`}
                value={
                  node.seats == null
                    ? ''
                    : Number(node.seats) > 0
                      ? Number(node.seats)
                      : seatsDraft
                }
                placeholder="—"
                aria-invalid={seatsInvalid(node.seats) || undefined}
                onChange={(e) => {
                  setSeatsDraft(e.target.value);
                  const n = Math.floor(Number(e.target.value));
                  // 0 is kept (not dropped to "unset") so Save can refuse
                  // it: a table needs at least one seat.
                  onChange(node.id, {
                    seats: Number.isFinite(n) && n > 0 ? Math.min(20, n) : 0,
                  } as Partial<FloorTableNode>);
                }}
              />
              {seatsInvalid(node.seats) ? (
                <div className="mt-1 text-2xs text-danger">
                  {t('settingsFloor.seatsMin')}
                </div>
              ) : null}
            </div>
            <div>
              <div className="text-xs opacity-70 mb-1">
                {t('settingsFloor.color')}
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  title={t('settingsFloor.defaultColor')}
                  aria-label={t('settingsFloor.defaultColor')}
                  className={`w-6 h-6 rounded border ${
                    !node.color
                      ? 'border-success'
                      : 'border-gray-700 hover:border-gray-500'
                  }`}
                  style={{ backgroundColor: 'var(--pos-floor-table)' }}
                  onClick={() =>
                    onChange(node.id, {
                      color: undefined,
                    } as Partial<FloorTableNode>)
                  }
                />
                {TABLE_COLOR_PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    title={c}
                    className={`w-6 h-6 rounded border ${
                      node.color === c
                        ? 'border-success'
                        : 'border-gray-700 hover:border-gray-500'
                    }`}
                    style={{ backgroundColor: c }}
                    onClick={() =>
                      onChange(node.id, {
                        color: c,
                      } as Partial<FloorTableNode>)
                    }
                  />
                ))}
              </div>
            </div>
          </>
        ) : (
          <>
            <div>
              <div className="text-xs opacity-70 mb-1">
                {t('settingsFloor.shapeNoun')}
              </div>
              <div className="grid grid-cols-4 gap-1">
                {AREA_VARIANT_PRESETS.map((p) => {
                  const active = (node.variant ?? 'rect') === p.variant;
                  return (
                    <button
                      key={p.variant}
                      type="button"
                      title={areaVariantLabel(t, p.variant)}
                      className={`flex flex-col items-center gap-1 rounded border px-1 py-2 ${
                        active
                          ? 'border-[var(--pos-accent)] bg-[var(--pos-accent-soft)]'
                          : 'border-[var(--pos-border)] bg-[var(--pos-surface-2)] hover:bg-[var(--pos-hover)]'
                      }`}
                      onClick={() =>
                        onChange(node.id, {
                          variant: p.variant,
                          color: undefined,
                          w: p.w,
                          h: p.h,
                        } as Partial<FloorAreaNode>)
                      }
                    >
                      <ShapePreview kind="area" variant={p.variant} />
                      <span className="text-2xs opacity-80 capitalize truncate w-full text-center">
                        {p.variant}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
            <div>
              <div className="text-xs opacity-70 mb-1">
                {t('settingsFloor.color')}
              </div>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  title={t('floor.resetDefault')}
                  aria-label={t('floor.resetDefault')}
                  className={`w-6 h-6 rounded border ${
                    !node.color
                      ? 'border-success'
                      : 'border-gray-700 hover:border-gray-500'
                  } bg-gradient-to-br from-gray-900 to-gray-700`}
                  onClick={() =>
                    onChange(node.id, {
                      color: undefined,
                    } as Partial<FloorAreaNode>)
                  }
                />
                {SHAPE_COLOR_PALETTE.map((c) => (
                  <button
                    key={c}
                    type="button"
                    title={c}
                    className={`w-6 h-6 rounded border ${
                      node.color === c
                        ? 'border-success'
                        : 'border-gray-700 hover:border-gray-500'
                    }`}
                    style={{ backgroundColor: c }}
                    onClick={() =>
                      onChange(node.id, {
                        color: c,
                      } as Partial<FloorAreaNode>)
                    }
                  />
                ))}
              </div>
            </div>
          </>
        )}
        <Button variant="danger" block onClick={() => onDelete(node.id)}>
          {t('common.delete')}
        </Button>
      </div>
    </div>
  );
}

// ---------- ShapePreview (icon for menus / inspector) ----------

export function ShapePreview({
  kind,
  shape,
  variant,
}: {
  kind: 'table' | 'area';
  shape?: TableShape;
  variant?: AreaVariant;
}) {
  if (kind === 'table') {
    if (shape === 'square') {
      return <div className="w-5 h-5 bg-gray-600 rounded-sm" />;
    }
    if (shape === 'rect') {
      return <div className="w-7 h-4 bg-gray-600 rounded-sm" />;
    }
    return <div className="w-5 h-5 bg-gray-600 rounded-full" />;
  }
  // area variant icons
  switch (variant) {
    case 'wall':
      return <div className="w-7 h-1.5 bg-gray-500 rounded-sm" />;
    case 'bar':
      return <div className="w-7 h-3 bg-warning-strong rounded-sm" />;
    case 'door':
      return (
        <div className="w-7 h-1.5 bg-gray-300 rounded-sm border border-gray-500" />
      );
    case 'plant':
      return <div className="w-4 h-4 bg-success-strong rounded-full" />;
    case 'pillar':
      return <div className="w-3 h-3 bg-gray-600 rounded-full" />;
    case 'window':
      return (
        <div className="w-7 h-2 bg-info-strong rounded-sm border border-info" />
      );
    case 'stairs':
      return (
        <div className="w-7 h-4 bg-gray-500 rounded-sm flex flex-col justify-around p-[1px]">
          <div className="h-[1px] bg-gray-300" />
          <div className="h-[1px] bg-gray-300" />
          <div className="h-[1px] bg-gray-300" />
        </div>
      );
    case 'rect':
    default:
      return (
        <div className="w-7 h-4 border border-success bg-transparent rounded-sm" />
      );
  }
}
