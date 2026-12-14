import { useEffect, useId, useRef, useState } from "react";

/** A layer of the drawing, bottom up. */
export interface SectionLayer {
  key: string;
  label: string;
  thicknessM: number;
  /** Its colour, from layerColor by its place among all the pack's layers, so it keeps it when another is left out. */
  color: string;
}

/**
 * Layer colours from the bottom of the pavement to its top: earth, granular, then bound and dark. Picked by position, not
 * by layer key, so any pack's layers read as a pavement.
 */
const RAMP = ["#c39a6b", "#dcc58f", "#a9a398", "#62646c", "#2a2c32"];

/** The colour of layer `i` of `n`, bottom up. */
export function layerColor(i: number, n: number): string {
  if (n <= 1) return RAMP[RAMP.length - 1]!;
  return RAMP[Math.round((i / (n - 1)) * (RAMP.length - 1))]!;
}

/** Width of the drawing until it is measured. */
const FIRST_W = 760;
const PAD_X = 24;
const LABEL_W = 150;
const TOP = 66;
const DEPTH_PX_TARGET = 150;

/** The vertical exaggeration that makes the layers about DEPTH_PX_TARGET px deep at this scale, as a round number. */
function autoExaggeration(depthM: number, pxPerM: number): number {
  const raw = DEPTH_PX_TARGET / Math.max(0.001, depthM * pxPerM);
  for (const nice of [1, 2, 3, 5, 10, 20, 50]) if (nice >= raw * 0.8) return nice;
  return 50;
}

const fmt = (m: number) => (Number.isInteger(m) ? `${m}` : m.toFixed(m * 100 === Math.round(m * 100) ? (m * 10 === Math.round(m * 10) ? 1 : 2) : 3));

/**
 * A road's cross-section to scale, as an engineer draws it: both carriageways with their shoulders, the median between
 * them, every layer with its thickness, the centreline, width dimensions above and layer names with leader lines on
 * the right. The layers run under the carriageway and the shoulder of each side, as the 3D corridor sweeps them; the
 * shoulder part is lighter. Depth is drawn to scale, or exaggerated to a readable depth by a round factor. Drawn at
 * the width it is given in screen pixels, so text stays the same size on a tablet and a wide screen.
 */
export function SectionDrawing({
  carriagewayM,
  medianM,
  shoulderM,
  layers,
  exaggerate,
  hot,
  onHot,
  sideLabels,
  partLabels,
}: {
  carriagewayM: number;
  medianM: number;
  shoulderM: number;
  layers: SectionLayer[];
  exaggerate: boolean;
  /** The layer lit by the editor (hovered or focused). */
  hot: string | null;
  onHot: (key: string | null) => void;
  sideLabels: { lhs: string; rhs: string };
  partLabels: { carriageway: string; median: string; shoulder: string };
}) {
  const clip = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(FIRST_W);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(420, Math.round(e!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fullM = 2 * carriagewayM + medianM + 2 * shoulderM;
  const plotW = W - 2 * PAD_X - LABEL_W;
  const k = plotW / Math.max(fullM, 0.1);
  const depthM = layers.reduce((s, l) => s + l.thicknessM, 0);
  const exaggeration = exaggerate ? autoExaggeration(depthM, k) : 1;
  const ky = k * exaggeration;
  const depthPx = depthM * ky;
  const H = TOP + depthPx + 58;
  const x0 = PAD_X;
  const X = (m: number) => x0 + m * k;

  // Parts across, left to right.
  const parts: { key: "shoulder" | "carriageway" | "median"; from: number; to: number; side?: "lhs" | "rhs" }[] = [];
  let at = 0;
  const push = (key: "shoulder" | "carriageway" | "median", w: number, side?: "lhs" | "rhs") => {
    if (w > 0) parts.push({ key, from: at, to: at + w, side });
    at += w;
  };
  push("shoulder", shoulderM, "lhs");
  push("carriageway", carriagewayM, "lhs");
  push("median", medianM);
  push("carriageway", carriagewayM, "rhs");
  push("shoulder", shoulderM, "rhs");

  // Layer bands, top down from the surface.
  const bands: (SectionLayer & { y: number; h: number })[] = [];
  for (let i = layers.length - 1, y = TOP; i >= 0; i--) {
    const l = layers[i]!;
    bands.push({ ...l, y, h: l.thicknessM * ky });
    y += l.thicknessM * ky;
  }

  // Labels on the right, spread so they never overlap, each led to the middle of its band.
  const labelX = W - PAD_X - LABEL_W + 26;
  const gap = 17;
  const placed: number[] = [];
  bands.forEach((b, i) => {
    const want = b.y + b.h / 2;
    placed[i] = i === 0 ? want : Math.max(want, placed[i - 1]! + gap);
  });
  // Pull the stack up when it runs past the drawing.
  const overflow = (placed[placed.length - 1] ?? 0) - (TOP + depthPx + 30);
  if (overflow > 0) for (let i = placed.length - 1; i >= 0; i--) placed[i] = Math.max(TOP - 30 + i * gap, placed[i]! - overflow);

  const median = parts.find((p) => p.key === "median");
  const centre = X(fullM / 2);

  return (
    <div ref={wrap} className="w-full">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block h-auto max-w-full select-none" role="img" aria-label={`Cross-section ${fmt(fullM)} m wide, ${Math.round(depthM * 1000)} mm deep`}>
        <defs>
          <clipPath id={clip}>
            <rect x={X(0)} y={TOP} width={fullM * k} height={depthPx} />
          </clipPath>
        </defs>

        {/* Overall width dimension. */}
        <Dim x1={X(0)} x2={X(fullM)} y={14} text={`${fmt(fullM)} m`} strong />
        {/* Part widths. */}
        {parts.map((p, i) => (
          <Dim key={i} x1={X(p.from)} x2={X(p.to)} y={40} text={fmt(p.to - p.from)} />
        ))}

        {/* Layers: carriageways full tone, shoulders lighter, the median a neutral kerbed strip. */}
        <g clipPath={`url(#${clip})`}>
          {bands.map((b) => (
            <g key={b.key} onMouseEnter={() => onHot(b.key)} onMouseLeave={() => onHot(null)}>
              {parts
                .filter((p) => p.key !== "median")
                .map((p, i) => (
                  <rect
                    key={i}
                    x={X(p.from)}
                    y={b.y}
                    width={(p.to - p.from) * k}
                    height={Math.max(b.h, 0.75)}
                    fill={b.color}
                    opacity={(p.key === "shoulder" ? 0.6 : 1) * (hot && hot !== b.key ? 0.35 : 1)}
                    className="transition-opacity duration-150"
                  />
                ))}
              <line x1={X(0)} x2={X(fullM)} y1={b.y + b.h} y2={b.y + b.h} stroke="#ffffff" strokeOpacity="0.55" strokeWidth="0.75" />
            </g>
          ))}
        </g>
        {/* The median: unpaved ground with a kerbed, planted island on top. */}
        {median && (
          <g>
            <rect x={X(median.from)} y={TOP} width={(median.to - median.from) * k} height={depthPx} fill="#f1efe9" />
            <rect x={X(median.from)} y={TOP - 7} width={(median.to - median.from) * k} height={7} fill="#cfd4dc" stroke="#9aa3b2" strokeWidth="1" rx="1" />
            {(median.to - median.from) * k > 6 && <rect x={X(median.from) + 2} y={TOP - 11} width={(median.to - median.from) * k - 4} height={5} fill="#8fcf98" rx="2.5" />}
          </g>
        )}
        {/* Hot layer outline. */}
        {bands
          .filter((b) => b.key === hot)
          .map((b) => (
            <rect key={b.key} x={X(0) - 1} y={b.y - 1} width={fullM * k + 2} height={Math.max(b.h, 0.75) + 2} fill="none" stroke="#5b50e8" strokeWidth="2" rx="1.5" />
          ))}
        {/* Shoulder edges. */}
        {parts
          .filter((p) => p.key === "shoulder")
          .map((p, i) => {
            const edge = p.side === "lhs" ? X(p.to) : X(p.from);
            return <line key={i} x1={edge} x2={edge} y1={TOP} y2={TOP + depthPx} stroke="#ffffff" strokeOpacity="0.8" strokeDasharray="3 3" />;
          })}
        {/* Surface line and centreline. */}
        <line x1={X(0)} x2={X(fullM)} y1={TOP} y2={TOP} stroke="#1f2430" strokeWidth="1.25" />
        <line x1={centre} x2={centre} y1={TOP - 22} y2={TOP + depthPx + 14} stroke="#5b50e8" strokeWidth="1" strokeDasharray="8 3 2 3" />
        <text x={centre} y={TOP + depthPx + 26} textAnchor="middle" className="fill-brand-600 text-[10px] font-semibold">
          CL
        </text>

        <text x={X(0)} y={TOP + depthPx + 26} className="fill-slate-400 text-[10.5px]">
          {exaggeration === 1 ? "True scale" : `Depth x${exaggeration}`}
        </text>

        {/* Parts named under the drawing. */}
        {parts.map((p, i) => {
          const w = (p.to - p.from) * k;
          const name = p.key === "carriageway" ? `${partLabels.carriageway} ${p.side === "lhs" ? sideLabels.lhs : sideLabels.rhs}` : partLabels[p.key];
          if (w < 34) return null;
          return (
            <text key={i} x={X(p.from) + w / 2} y={TOP + depthPx + 44} textAnchor="middle" className="fill-slate-500 text-[11px]">
              {w < name.length * 6 ? (p.key === "carriageway" ? (p.side === "lhs" ? sideLabels.lhs : sideLabels.rhs) : "") : name}
            </text>
          );
        })}

        {/* Layer names on the right with leader lines. */}
        {bands.map((b, i) => {
          const ly = placed[i]!;
          const lit = hot === b.key;
          return (
            <g key={`l-${b.key}`} onMouseEnter={() => onHot(b.key)} onMouseLeave={() => onHot(null)} className="cursor-default">
              <polyline points={`${X(fullM) + 2},${b.y + b.h / 2} ${labelX - 14},${b.y + b.h / 2} ${labelX - 6},${ly}`} fill="none" stroke={lit ? "#5b50e8" : "#c3c8d2"} strokeWidth="1" />
              <rect x={labelX - 4} y={ly - 5} width="10" height="10" rx="2.5" fill={b.color} />
              <text x={labelX + 12} y={ly + 4} className={lit ? "fill-brand-700 text-[11.5px] font-semibold" : "fill-slate-700 text-[11.5px]"}>
                {b.label}
                <tspan className="fill-slate-400" dx="6">
                  {Math.round(b.thicknessM * 1000)} mm
                </tspan>
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** A dimension line with end ticks and its text above. */
function Dim({ x1, x2, y, text, strong }: { x1: number; x2: number; y: number; text: string; strong?: boolean }) {
  const w = x2 - x1;
  const color = strong ? "#1f2430" : "#8b93a3";
  return (
    <g>
      <line x1={x1} x2={x2} y1={y + 6} y2={y + 6} stroke={color} strokeWidth="1" />
      <line x1={x1} x2={x1} y1={y + 1} y2={y + 11} stroke={color} strokeWidth="1" />
      <line x1={x2} x2={x2} y1={y + 1} y2={y + 11} stroke={color} strokeWidth="1" />
      {w > 18 && (
        <text x={x1 + w / 2} y={y + 1} textAnchor="middle" className={strong ? "fill-ink text-[12px] font-semibold tabular-nums" : "fill-slate-500 text-[10.5px] tabular-nums"}>
          {text}
        </text>
      )}
    </g>
  );
}
