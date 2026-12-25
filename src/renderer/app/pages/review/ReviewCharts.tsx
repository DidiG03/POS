import { useEffect, useRef, useState } from 'react';

// ---------------------------------------------------------------------
// Tiny SVG charts. Inline so we don't pull in a charting dependency.
// ---------------------------------------------------------------------

export function niceCeil(n: number): number {
  if (n <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(n)));
  const f = n / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nice * exp;
}

export interface LineSeries {
  label: string;
  color: string;
  points: { x: number; y: number; tooltip: string }[];
}

export function xPos(
  x: number,
  xMin: number,
  xRange: number,
  paddingLeft: number,
  innerW: number,
): number {
  return paddingLeft + ((x - xMin) / xRange) * innerW;
}

export function LineChart({
  series,
  height = 240,
  yLabel,
  xLabels,
}: {
  series: LineSeries[];
  height?: number;
  yLabel: string;
  xLabels: { x: number; label: string }[];
}) {
  const padding = { top: 16, right: 16, bottom: 32, left: 56 };
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(640);
  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(320, Math.floor(entry.contentRect.width));
        setWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const innerW = Math.max(80, width - padding.left - padding.right);
  const innerH = height - padding.top - padding.bottom;

  const allY = series.flatMap((s) => s.points.map((p) => p.y));
  const yMaxRaw = Math.max(0, ...allY);
  const yMax = yMaxRaw > 0 ? niceCeil(yMaxRaw) : 1;

  const allX = [
    ...series.flatMap((s) => s.points.map((p) => p.x)),
    ...xLabels.map((l) => l.x),
  ];
  const xMin = allX.length ? Math.min(...allX) : 0;
  const xMax = allX.length ? Math.max(...allX) : 1;
  const xRange = Math.max(1e-6, xMax - xMin);
  const toX = (x: number) => xPos(x, xMin, xRange, padding.left, innerW);

  const yTicks = 4;
  const ticks = Array.from(
    { length: yTicks + 1 },
    (_, i) => (yMax * i) / yTicks,
  );

  const showEvery = Math.max(1, Math.ceil(xLabels.length / 8));

  const [hover, setHover] = useState<{
    seriesIdx: number;
    pointIdx: number;
    x: number;
    y: number;
    tooltip: string;
    color: string;
  } | null>(null);

  return (
    <div ref={containerRef} className="w-full">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width="100%"
        height={height}
        role="img"
        aria-label={yLabel}
        onMouseLeave={() => setHover(null)}
      >
        {/* y-axis grid + labels */}
        {ticks.map((t, i) => {
          const y = padding.top + innerH - (t / yMax) * innerH;
          return (
            <g key={i}>
              <line
                x1={padding.left}
                x2={padding.left + innerW}
                y1={y}
                y2={y}
                stroke="currentColor"
                strokeOpacity={i === 0 ? 0.35 : 0.12}
                strokeDasharray={i === 0 ? '0' : '3 3'}
              />
              <text
                x={padding.left - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="currentColor"
                opacity={0.7}
              >
                {t >= 1000 ? `${Math.round(t / 100) / 10}k` : Math.round(t)}
              </text>
            </g>
          );
        })}

        {/* series */}
        {series.map((s, sIdx) => {
          if (s.points.length === 0) return null;
          const path = s.points
            .map((p, i) => {
              const x = toX(p.x);
              const y = padding.top + innerH - (p.y / yMax) * innerH;
              return `${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${y.toFixed(2)}`;
            })
            .join(' ');
          const lastX = toX(s.points[s.points.length - 1]?.x ?? xMin);
          const firstX = toX(s.points[0]?.x ?? xMin);
          const areaPath =
            sIdx === 0
              ? `${path} L ${lastX.toFixed(2)} ${(padding.top + innerH).toFixed(
                  2,
                )} L ${firstX.toFixed(2)} ${(padding.top + innerH).toFixed(
                  2,
                )} Z`
              : '';
          return (
            <g key={s.label}>
              {areaPath && (
                <path d={areaPath} fill={s.color} fillOpacity={0.12} />
              )}
              <path
                d={path}
                fill="none"
                stroke={s.color}
                strokeWidth={1.75}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {s.points.map((p, i) => {
                const x = toX(p.x);
                const y = padding.top + innerH - (p.y / yMax) * innerH;
                return (
                  <circle
                    key={i}
                    cx={x}
                    cy={y}
                    r={3}
                    fill={s.color}
                    onMouseEnter={() =>
                      setHover({
                        seriesIdx: sIdx,
                        pointIdx: i,
                        x,
                        y,
                        tooltip: p.tooltip,
                        color: s.color,
                      })
                    }
                  />
                );
              })}
            </g>
          );
        })}

        {/* x-axis labels */}
        {xLabels.map((tick, i) => {
          if (i % showEvery !== 0 && i !== xLabels.length - 1) return null;
          const x = toX(tick.x);
          return (
            <text
              key={`${tick.x}-${tick.label}`}
              x={x}
              y={padding.top + innerH + 16}
              textAnchor="middle"
              fontSize="10"
              fill="currentColor"
              opacity={0.7}
            >
              {tick.label}
            </text>
          );
        })}

        {hover && (
          <g pointerEvents="none">
            <line
              x1={hover.x}
              x2={hover.x}
              y1={padding.top}
              y2={padding.top + innerH}
              stroke="currentColor"
              strokeOpacity={0.3}
              strokeDasharray="2 3"
            />
            <circle
              cx={hover.x}
              cy={hover.y}
              r={5}
              fill={hover.color}
              stroke="white"
              strokeWidth={1.5}
            />
          </g>
        )}
      </svg>
      {hover && (
        <div className="text-xs mt-1 text-gray-300">{hover.tooltip}</div>
      )}
    </div>
  );
}

export function BarChart({
  data,
  height = 160,
  format = (n) => String(Math.round(n)),
  color = '#60a5fa',
}: {
  data: { label: string; value: number; tooltip?: string }[];
  height?: number;
  format?: (n: number) => string;
  color?: string;
}) {
  const padding = { top: 8, right: 8, bottom: 24, left: 32 };
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(480);
  useEffect(() => {
    if (!containerRef.current) return;
    const el = containerRef.current;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(240, Math.floor(entry.contentRect.width));
        setWidth(w);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const innerW = Math.max(40, width - padding.left - padding.right);
  const innerH = height - padding.top - padding.bottom;
  const max = Math.max(1, ...data.map((d) => d.value));
  const yMax = niceCeil(max);
  const barW = (innerW / Math.max(1, data.length)) * 0.7;
  const gap = (innerW / Math.max(1, data.length)) * 0.3;
  const showEvery = Math.max(1, Math.ceil(data.length / 12));

  return (
    <div ref={containerRef} className="w-full">
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height={height}>
        <line
          x1={padding.left}
          x2={padding.left + innerW}
          y1={padding.top + innerH}
          y2={padding.top + innerH}
          stroke="currentColor"
          strokeOpacity={0.3}
        />
        {data.map((d, i) => {
          const x = padding.left + i * (barW + gap) + gap / 2;
          const h = (d.value / yMax) * innerH;
          const y = padding.top + innerH - h;
          return (
            <g key={i}>
              <rect
                x={x}
                y={y}
                width={barW}
                height={Math.max(0, h)}
                fill={color}
                rx={2}
              >
                <title>{d.tooltip || `${d.label}: ${format(d.value)}`}</title>
              </rect>
              {i % showEvery === 0 && (
                <text
                  x={x + barW / 2}
                  y={padding.top + innerH + 14}
                  textAnchor="middle"
                  fontSize="10"
                  fill="currentColor"
                  opacity={0.7}
                >
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function ShareBar({
  slices,
  format,
}: {
  slices: { id: string; label: string; value: number; color: string }[];
  format: (n: number) => string;
}) {
  const total = slices.reduce((n, s) => n + s.value, 0);
  const visible = slices.filter((s) => s.value > 0);
  return (
    <div>
      <div className="flex h-2.5 overflow-hidden rounded-sm bg-white/[0.06]">
        {total > 0
          ? visible.map((s) => (
              <div
                key={s.id}
                className="h-full min-w-0"
                style={{
                  width: `${(s.value / total) * 100}%`,
                  background: s.color,
                }}
                title={`${s.label}: ${format(s.value)}`}
              />
            ))
          : null}
      </div>
      <ul className="mt-3 space-y-1.5">
        {slices.map((s) => {
          const pct = total > 0 ? (s.value / total) * 100 : 0;
          return (
            <li
              key={s.id}
              className="flex items-baseline justify-between gap-3 text-xs"
            >
              <span className="flex min-w-0 items-center gap-2 text-gray-400">
                <span
                  className="size-2 shrink-0 rounded-sm"
                  style={{ background: s.color }}
                  aria-hidden
                />
                <span className="truncate">{s.label}</span>
              </span>
              <span className="shrink-0 tabular-nums text-gray-200">
                {format(s.value)}
                <span className="ml-2 text-gray-500">{pct.toFixed(1)}%</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function RankChart({
  rows,
  format,
  color = '#60a5fa',
}: {
  rows: { label: string; value: number; hint?: string }[];
  format: (n: number) => string;
  color?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-2">
      {rows.map((r) => (
        <div key={r.label} title={r.hint || `${r.label}: ${format(r.value)}`}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-xs">
            <span className="min-w-0 truncate text-gray-300">{r.label}</span>
            <span className="shrink-0 tabular-nums text-gray-200">
              {format(r.value)}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-sm bg-white/[0.06]">
            <div
              className="h-full rounded-sm"
              style={{
                width: `${(r.value / max) * 100}%`,
                background: color,
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Legend({
  items,
}: {
  items: { label: string; color: string }[];
}) {
  return (
    <div className="flex items-center gap-3 text-xs text-gray-400">
      {items.map((it) => (
        <div key={it.label} className="flex items-center gap-1.5">
          <span
            className="inline-block size-2 rounded-sm"
            style={{ background: it.color }}
          />
          <span>{it.label}</span>
        </div>
      ))}
    </div>
  );
}
