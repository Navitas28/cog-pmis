import { useId } from "react";
import type { StackedLevel } from "./answers";

/** Elevation in metres as on a drawing: +3.60, -3.30, ±0.00. */
export const formatElevation = (m: number) => (Math.abs(m) < 0.0005 ? "±0.00" : `${m > 0 ? "+" : "-"}${Math.abs(m).toFixed(2)}`);

const W = 400;
const PAD_TOP = 18;
const PAD_BOTTOM = 18;
const BLOCK_X = 122;
const BLOCK_W = 150;
const LABEL_GAP = 15;

/**
 * The levels of a column as a section drawing: each level a storey of the block, to scale, the ground line across,
 * the earth below it shaded, level names on the left and elevations on the right. Names that would collide are thinned
 * out, always keeping the ground level, the lowest and the top one. Hovering a level names it in full.
 */
export function ElevationDiagram({
  levels,
  groundLevelId,
  highlight,
  levelLabel,
  groundWord,
}: {
  levels: StackedLevel[];
  groundLevelId: string | null;
  /** The answer being edited, lit in the drawing: the ground level, the typical levels, or those below ground. */
  highlight?: "ground" | "typical" | "below" | null;
  /** The pack's level label ("Floor"), for the accessible name. */
  levelLabel: string;
  /** The pack's ground word ("Ground"), written on the ground line. */
  groundWord: string;
}) {
  const hatch = useId();
  const earth = useId();
  if (!levels.length) return null;
  const bottom = Math.min(0, ...levels.map((l) => l.baseElevationM));
  const top = Math.max(...levels.map((l) => l.baseElevationM + l.heightM));
  const span = top - bottom || 1;
  // Taller buildings get a taller drawing, up to a point; a storey is never thinner than 3 px.
  const plotH = Math.max(220, Math.min(460, levels.length * 22));
  const k = plotH / span;
  const H = plotH + PAD_TOP + PAD_BOTTOM;
  const y = (m: number) => PAD_TOP + (top - m) * k;
  const groundY = y(0);
  const groundIndex = levels.findIndex((l) => l.id === groundLevelId);

  // Labels: every level when they fit, else a thinned set that always keeps the ground, the lowest and the top level.
  const centres = levels.map((l) => y(l.baseElevationM + l.heightM / 2));
  const keep = new Set<number>([0, levels.length - 1, Math.max(0, groundIndex)]);
  let last = -Infinity;
  const order = [...levels.keys()].sort((a, b) => centres[b]! - centres[a]!);
  for (const i of order) {
    if (keep.has(i)) continue;
    const clear = [...keep].every((j) => Math.abs(centres[j]! - centres[i]!) >= LABEL_GAP);
    if (clear && Math.abs(centres[i]! - last) >= LABEL_GAP) {
      keep.add(i);
      last = centres[i]!;
    }
  }

  const tone = (l: StackedLevel, i: number) => {
    const below = l.baseElevationM < 0;
    const isGround = i === groundIndex;
    const lit = (highlight === "ground" && isGround) || (highlight === "typical" && !below && !isGround) || (highlight === "below" && below);
    if (l.imported) return { fill: "#eef0f4", stroke: "#94a3b8" };
    if (lit) return { fill: "#cdc9fb", stroke: "#5b50e8" };
    if (isGround) return { fill: "#e4e2fd", stroke: "#6a60ee" };
    return below ? { fill: "#f1f0fe", stroke: "#a59ef5" } : { fill: "#ffffff", stroke: "#a59ef5" };
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${levelLabel} elevations: ${levels.length}, from ${formatElevation(bottom)} m to ${formatElevation(top)} m`}>
      <defs>
        <pattern id={hatch} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="7" stroke="#c8b89f" strokeWidth="1.4" />
        </pattern>
        <linearGradient id={earth} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#efe6d8" />
          <stop offset="1" stopColor="#f8f4ee" />
        </linearGradient>
      </defs>
      {/* Earth below ground. */}
      {bottom < 0 && (
        <>
          <rect x="8" y={groundY} width={W - 16} height={H - PAD_BOTTOM / 2 - groundY} fill={`url(#${earth})`} rx="4" />
          <rect x="8" y={groundY} width={W - 16} height={H - PAD_BOTTOM / 2 - groundY} fill={`url(#${hatch})`} opacity="0.55" rx="4" />
        </>
      )}
      {/* Storeys. */}
      {levels.map((l, i) => {
        const t = tone(l, i);
        const y0 = y(l.baseElevationM + l.heightM);
        const h = Math.max(2, l.heightM * k);
        return (
          <g key={l.id}>
            <title>{`${l.name}: ${formatElevation(l.baseElevationM)} m, ${l.heightM.toFixed(2)} m high${l.imported ? " (imported)" : ""}`}</title>
            <rect x={BLOCK_X} y={y0} width={BLOCK_W} height={h} fill={t.fill} stroke={t.stroke} strokeWidth="1" />
            {h > 9 && <line x1={BLOCK_X + 10} x2={BLOCK_X + BLOCK_W - 10} y1={y0 + h * 0.5} y2={y0 + h * 0.5} stroke={t.stroke} strokeOpacity="0.25" strokeDasharray="10 8" />}
          </g>
        );
      })}
      {/* Ground line. */}
      <line x1="8" x2={W - 8} y1={groundY} y2={groundY} stroke="#7a6a52" strokeWidth="2" />
      <text x={W - 10} y={groundY + 13} textAnchor="end" className="fill-[#7a6a52] text-[11px] font-semibold uppercase tracking-wide">
        {groundWord}
      </text>
      {/* Names left, elevations right. */}
      {levels.map((l, i) =>
        keep.has(i) ? (
          <g key={`t-${l.id}`} className="text-[12.5px]">
            <text x={BLOCK_X - 8} y={centres[i]! + 3.5} textAnchor="end" className={i === groundIndex ? "fill-brand-700 font-semibold" : "fill-slate-600"}>
              {l.name.length > 15 ? `${l.name.slice(0, 14)}…` : l.name}
            </text>
            <text x={BLOCK_X + BLOCK_W + 8} y={y(l.baseElevationM) - 3} className="fill-slate-500 tabular-nums">
              {formatElevation(l.baseElevationM)}
            </text>
          </g>
        ) : null,
      )}
      <text x={BLOCK_X + BLOCK_W + 8} y={y(top) - 3} className="fill-slate-500 text-[12.5px] tabular-nums">
        {formatElevation(top)}
      </text>
    </svg>
  );
}
