import { type CrossSection, formatChainage, type SpaceLane, type TimelineFrame } from "@pmis/shared";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { type ReactNode, useId, useMemo } from "react";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { inSentence, useLabels } from "@/lib/labels";
import { FLOATING_SHADOW } from "./scene-utils";
import { markerChainages, markerStep } from "./road/markers";
import { layerTint, paleTint } from "./road/ribbon-material";
import { type SectionLayer, sectionStack } from "./view-model/section";

export interface SectionSlicerProps {
  crossSection: CrossSection;
  frame: TimelineFrame | null;
  startChainage: number;
  endChainage: number;
  chainage: number;
  onChainageChange: (chainage: number) => void;
  onClose: () => void;
  className?: string;
}

/** A layer's status on a lane at the frame date, as its label key: laid, planned laid by then but not, or not started. */
export type LaneStatus = "done" | "behind_plan" | "not_started";
export const statusOf = (l: { done: boolean; planned: boolean }): LaneStatus => (l.done ? "done" : l.planned ? "behind_plan" : "not_started");

/** Drawing size in SVG units: the section is drawn to scale across, and to a larger scale up (noted on the drawing). */
const DRAW_W = 520;
const DRAW_PAD_X = 14;
const STACK_H = 96;
const GROUND_H = 16;
const TOP_PAD = 26;
/** The ruler's width in pixels, near enough, for spacing its ticks. */
const RULER_PX = 540;
/** Metres the slicer steps with the arrow buttons. */
const STEP_M = 10;

/**
 * The road cut (view-model/section.ts): the layer stack at a chainage drawn to scale like a pavement section drawing,
 * left lane on the left as seen looking up the chainage, each layer on each lane in its status at the frame date (laid
 * in the layer's tint, behind plan hatched amber, not started pale and dashed), then the same as rows with thickness and
 * status per lane, and a chainage ruler to slide the cut along the road.
 */
export function SectionSlicer({ crossSection, frame, startChainage, endChainage, chainage, onChainageChange, onClose, className }: SectionSlicerProps): ReactNode {
  const L = useLabels();
  const stack = useMemo(() => sectionStack(frame, crossSection, chainage), [frame, crossSection, chainage]);
  const tints = useMemo(() => crossSection.layers.map((_, i) => layerTint(i, crossSection.layers.length)), [crossSection.layers]);
  const hex = (i: number) => `#${tints[i]!.getHexString()}`;
  const paleHex = (i: number) => `#${paleTint(tints[i]!).getHexString()}`;
  const clamp = (c: number) => Math.min(endChainage, Math.max(startChainage, c));

  return (
    <section data-label-obstacle aria-label={`${L("section_cut")} at ${formatChainage(chainage)}`} data-testid="section-slicer" className={cn("pointer-events-auto w-[36rem] max-w-full rounded-2xl bg-white/95 ring-1 ring-black/[0.06] backdrop-blur", FLOATING_SHADOW, className)}>
      <header className="flex items-center gap-2 px-4 pb-1 pt-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-[0.9375rem] font-semibold leading-tight text-ink">
            {L("section_cut")} at <span className="tabular text-brand-700">{formatChainage(chainage)}</span>
          </h2>
          <p className="mt-0.5 text-xs text-muted">{frame ? `As of ${formatDate(frame.date)}` : "No progress loaded"}</p>
        </div>
        <div className="flex items-center rounded-full bg-brand-50 p-0.5">
          <button type="button" aria-label={`Back ${STEP_M} m`} onClick={() => onChainageChange(clamp(chainage - STEP_M))} className="grid size-7 place-items-center rounded-full text-brand-700 hover:bg-white">
            <ChevronLeft className="size-4" />
          </button>
          <button type="button" aria-label={`On ${STEP_M} m`} onClick={() => onChainageChange(clamp(chainage + STEP_M))} className="grid size-7 place-items-center rounded-full text-brand-700 hover:bg-white">
            <ChevronRight className="size-4" />
          </button>
        </div>
        <button type="button" aria-label={`Close ${inSentence(L("section_cut"))}`} onClick={onClose} className="grid size-8 place-items-center rounded-full text-muted hover:bg-brand-50 hover:text-brand-700">
          <X className="size-4" />
        </button>
      </header>

      <SectionDrawing crossSection={crossSection} stack={stack} hex={hex} paleHex={paleHex} label={L} />

      <table className="mx-4 mb-2 w-[calc(100%-2rem)] text-xs">
        <thead>
          <tr className="text-left text-[0.6875rem] uppercase tracking-wide text-muted">
            <th className="py-1 font-medium">{L("layer")}</th>
            <th className="py-1 text-right font-medium">mm</th>
            <th className="py-1 pl-4 font-medium">{L("lhs")}</th>
            <th className="py-1 font-medium">{L("rhs")}</th>
          </tr>
        </thead>
        <tbody>
          {[...stack].reverse().map((l) => {
            const i = crossSection.layers.findIndex((x) => x.layer === l.layer);
            return (
              <tr key={l.layer} className="border-t border-line/70">
                <td className="py-1.5">
                  <span className="inline-flex items-center gap-2 font-medium text-ink">
                    <span className="size-3 rounded-[3px] ring-1 ring-inset ring-black/10" style={{ background: hex(i) }} />
                    {L(l.layer)}
                  </span>
                </td>
                <td className="tabular py-1.5 text-right text-muted">{Math.round(l.thicknessM * 1000)}</td>
                {l.lanes.map((x) => (
                  <td key={x.lane} className={cn("py-1.5", x.lane === "lhs" && "pl-4")}>
                    <StatusChip status={statusOf(x)} />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>

      <ChainageRuler start={startChainage} end={endChainage} value={chainage} onChange={onChainageChange} label={L("chainage")} />
    </section>
  );
}

function StatusChip({ status }: { status: LaneStatus }) {
  const L = useLabels();
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 rounded-full px-2 text-[0.6875rem] font-medium",
        status === "done" && "bg-brand-50 text-brand-700",
        status === "behind_plan" && "bg-amber-50 text-warn",
        status === "not_started" && "bg-slate-100 text-muted",
      )}
    >
      <span className={cn("size-1.5 rounded-full", status === "done" && "bg-brand-600", status === "behind_plan" && "bg-behind", status === "not_started" && "bg-slate-300")} />
      {L(status)}
    </span>
  );
}

function SectionDrawing({ crossSection, stack, hex, paleHex, label }: { crossSection: CrossSection; stack: SectionLayer[]; hex: (i: number) => string; paleHex: (i: number) => string; label: (key: string) => string }) {
  const hatchId = useId();
  const groundId = useId();
  const { carriagewayWidthM: cw, shoulderWidthM: sw, medianWidthM: mw } = crossSection;
  const totalW = 2 * (cw + sw) + mw;
  const sx = (DRAW_W - 2 * DRAW_PAD_X) / totalW;
  const totalT = stack.reduce((s, l) => s + l.thicknessM, 0) || 1;
  const sy = STACK_H / totalT;
  const exaggeration = Math.round(sy / sx);
  const formationY = TOP_PAD + STACK_H;
  const x = (m: number) => DRAW_PAD_X + m * sx;
  const y = (m: number) => formationY - m * sy;
  const laneSpan = (lane: SpaceLane): [number, number] => (lane === "lhs" ? [0, cw + sw] : [cw + sw + mw, totalW]);
  const height = formationY + GROUND_H + 4;

  return (
    <figure className="px-4">
      <svg viewBox={`0 0 ${DRAW_W} ${height}`} className="block w-full" role="img" aria-label="Layer stack drawn to scale">
        <defs>
          <pattern id={hatchId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="6" height="6" fill="#fef3c7" />
            <rect width="2.6" height="6" fill="#fbbf24" />
          </pattern>
          <pattern id={groundId} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
            <rect width="1" height="8" fill="#cfcbe0" />
          </pattern>
        </defs>
        {/* Ground under the formation. */}
        <rect x={0} y={formationY} width={DRAW_W} height={GROUND_H} fill={`url(#${groundId})`} />
        <line x1={0} x2={DRAW_W} y1={formationY} y2={formationY} stroke="#8e89ad" strokeWidth={1} />
        {/* Median. */}
        {mw > 0 && <rect x={x(cw + sw)} y={y(totalT)} width={mw * sx} height={totalT * sy} fill="#e4e2ea" stroke="#c9c6d4" strokeWidth={0.75} />}
        {stack.map((l, i) =>
          l.lanes.map((lane) => {
            const status = statusOf(lane);
            const [a, b] = laneSpan(lane.lane);
            const top = y(l.baseM + l.thicknessM);
            const h = Math.max(1, l.thicknessM * sy);
            const fill = status === "done" ? hex(i) : status === "behind_plan" ? `url(#${hatchId})` : paleHex(i);
            const shoulderX = lane.lane === "lhs" ? x(a) : x(b - sw);
            return (
              <g key={`${l.layer}-${lane.lane}`}>
                <title>{`${label(l.layer)} ${label(lane.lane)}: ${label(status)}`}</title>
                <rect x={x(a)} y={top} width={(b - a) * sx} height={h} fill={fill} stroke={status === "not_started" ? "#b9b6c9" : "rgba(31,36,48,0.35)"} strokeWidth={0.75} strokeDasharray={status === "not_started" ? "3 2" : undefined} />
                {/* The shoulder a shade darker, as in the scene. */}
                <rect x={shoulderX} y={top} width={sw * sx} height={h} fill="rgba(31,36,48,0.08)" />
              </g>
            );
          }),
        )}
        <text x={x((cw + sw) / 2)} y={TOP_PAD - 9} textAnchor="middle" className="fill-muted text-[11px] font-semibold">
          {label("lhs")}
        </text>
        <text x={x(totalW - (cw + sw) / 2)} y={TOP_PAD - 9} textAnchor="middle" className="fill-muted text-[11px] font-semibold">
          {label("rhs")}
        </text>
        <text x={DRAW_W - 4} y={height - 5} textAnchor="end" className="fill-muted text-[9.5px]">
          {`${totalW.toFixed(1)} m across, heights x${exaggeration}`}
        </text>
      </svg>
    </figure>
  );
}

/** A slider along the whole road with a tick and its chainage at each marker. */
function ChainageRuler({ start, end, value, onChange, label }: { start: number; end: number; value: number; onChange: (c: number) => void; label: string }) {
  const ticks = markerChainages(start, end, markerStep(RULER_PX / Math.max(1, end - start)));
  const at = (c: number) => `${((c - start) / (end - start || 1)) * 100}%`;
  return (
    <div className="px-4 pb-3 pt-1">
      <div className="relative h-9">
        <div className="absolute inset-x-0 top-[0.6875rem] h-1.5 rounded-full bg-brand-50 ring-1 ring-inset ring-brand-100" />
        <div className="absolute left-0 top-[0.6875rem] h-1.5 rounded-full bg-brand-200" style={{ width: at(value) }} />
        {ticks.map((c) => (
          <span key={c} className="absolute top-5 -translate-x-1/2 text-[0.625rem] tabular text-muted" style={{ left: at(c) }}>
            <span className="mx-auto mb-0.5 block h-1.5 w-px bg-muted/50" />
            {formatChainage(c)}
          </span>
        ))}
        <input
          type="range"
          aria-label={label}
          aria-valuetext={formatChainage(value)}
          min={start}
          max={end}
          step={1}
          value={Math.round(value)}
          onChange={(e) => onChange(Number(e.target.value))}
          className="absolute inset-x-0 top-0 h-7 w-full cursor-ew-resize appearance-none bg-transparent focus-visible:outline-none [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-white [&::-moz-range-thumb]:bg-brand-600 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-white [&::-webkit-slider-thumb]:bg-brand-600 [&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(31,36,48,0.35)] focus-visible:[&::-webkit-slider-thumb]:ring-4 focus-visible:[&::-webkit-slider-thumb]:ring-brand-200"
        />
      </div>
    </div>
  );
}
