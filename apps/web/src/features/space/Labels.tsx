import { useFrame, useThree } from "@react-three/fiber";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { type Camera, Vector3 } from "three";
import { cn } from "@/lib/cn";
import { useLabels } from "@/lib/labels";
import type { Vec3 } from "./geometry/frame";
import { type LabelBox, layoutLabels } from "./labels/layout";

export interface SpaceLabel {
  id: string;
  /** The location node the label names, as `data-node-id` on its wrapper; none for a chainage marker. */
  nodeId?: string;
  text: string;
  /** A second line, such as the figure of the colour mode. */
  detail?: string | null;
  /** The node's code ("F05"): its colour swatch before the name carries it as a tooltip (the name already says which). */
  badge?: string | null;
  /** The node's colour in the current mode, as a swatch inside the badge. */
  swatch?: string | null;
  /** More than the delayed threshold behind plan: an amber mark. */
  behind?: boolean;
  /** Reported and AI differ by the threshold or more: an AI mark. */
  aiFlag?: boolean;
  /** Where the label points, in scene metres. */
  position: Vec3;
  /**
   * Other points it may point at instead; each frame the one furthest right on screen is used, so a level's label
   * always sits clear of the building whatever the view.
   */
  anchors?: Vec3[];
  /** side: to the right of the point with a short leader; above: centred above it. */
  placement?: "side" | "above";
  /** Higher wins when labels would overlap. */
  priority: number;
  selected?: boolean;
  hovered?: boolean;
  /** A line shown under the pill while it is hovered or selected (the mini tooltip). */
  hint?: string | null;
  /** Drawn faint: its node is ghosted while another is shown alone. */
  dimmed?: boolean;
}

/**
 * Shared between the DOM labels and their tracker inside the canvas: the label elements by id and their measured
 * sizes.
 */
export interface LabelLayer {
  elements: Map<string, HTMLDivElement>;
  sizes: Map<string, { w: number; h: number }>;
}

export function useLabelLayer(): RefObject<LabelLayer> {
  return useRef<LabelLayer>({ elements: new Map(), sizes: new Map() });
}

export interface LabelsProps {
  items: SpaceLabel[];
  layer: RefObject<LabelLayer>;
  onSelect?: (id: string) => void;
}

/** Gap from the anchor point to the pill, in pixels, bridged by a short leader line. */
const LEADER_PX = 14;
/** Side labels whose points are closer than this on screen point at things stacked end on; the farther ones hide. */
const STACKED_PX = 12;
/** Opacity of the label of a ghosted node. */
const DIMMED = 0.45;

/**
 * Pill labels in the theme over the scene, as plain DOM beside the canvas: a badge with the node's colour, its name and
 * the figure of the colour mode. LabelTracker, inside the canvas, places them every rendered frame without a React
 * render: they never overlap (labels/layout.ts, higher priority wins) and fade with distance.
 */
export function Labels({ items, layer, onSelect }: LabelsProps): ReactNode {
  const L = useLabels();
  // Sizes change only with the content: measure after each render, never in the frame loop.
  useLayoutEffect(() => {
    for (const [id, el] of layer.current.elements) layer.current.sizes.set(id, { w: el.offsetWidth, h: el.offsetHeight });
  });
  return (
    <div className="pointer-events-none absolute inset-0 isolate overflow-hidden" aria-hidden="true">
      {items.map((l) => (
        <div
          key={l.id}
          data-node-id={l.nodeId}
          className="group absolute left-0 top-0 opacity-0 transition-opacity duration-200 will-change-transform"
          ref={(el) => {
            if (el) layer.current.elements.set(l.id, el);
            else {
              layer.current.elements.delete(l.id);
              layer.current.sizes.delete(l.id);
            }
          }}
        >
          {(l.placement ?? "side") === "side" && (
            <span className="absolute right-full top-1/2 flex w-3.5 -translate-y-1/2 items-center">
              <span className="size-1.5 shrink-0 rounded-full bg-ink/45 ring-2 ring-white" />
              <span className="h-px flex-1 bg-ink/25" />
            </span>
          )}
          <button
            type="button"
            tabIndex={-1}
            onClick={() => onSelect?.(l.id)}
            className={cn(
              l.badge ? "pl-1" : "pl-2.5",
              "relative flex h-7 items-center group-data-[shown=1]:pointer-events-auto gap-1.5 whitespace-nowrap rounded-full py-0.5 pr-2.5 text-xs shadow-[0_1px_2px_rgba(31,36,48,0.08),0_4px_12px_-2px_rgba(31,36,48,0.12)] ring-1 transition-colors",
              l.selected ? "bg-brand-600 text-white ring-brand-600" : l.hovered ? "bg-white text-ink ring-2 ring-brand-500" : "bg-white/95 text-ink ring-black/[0.06] backdrop-blur-sm",
            )}
          >
            {/* The name says which node it is; the code would repeat it, so the badge is the colour swatch alone. */}
            {l.badge && (
              <span
                title={l.badge}
                aria-hidden
                className={cn("size-[1.125rem] shrink-0 rounded-full", l.selected ? "ring-2 ring-white/80" : "ring-1 ring-inset ring-black/[0.08]")}
                style={{ background: l.swatch ?? "var(--color-brand-50)" }}
              />
            )}
            <span className="font-medium">{l.text}</span>
            {l.detail && <span className={cn("tabular font-semibold", l.selected ? "text-white/85" : "text-muted")}>{l.detail}</span>}
            {l.behind && <span title={L("behind_plan")} className={cn("size-2 rounded-full bg-behind", l.selected && "ring-2 ring-white/70")} />}
            {l.aiFlag && <span className={cn("rounded px-1 text-[0.625rem] font-bold leading-4", l.selected ? "bg-white text-ai" : "bg-ai-soft text-ai")}>AI</span>}
          </button>
          {l.hint && (l.hovered || l.selected) && (
            <span className="absolute left-full top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap rounded-full bg-ink/90 px-2.5 py-1 text-[0.6875rem] font-medium leading-4 text-white shadow-lg tabular">{l.hint}</span>
          )}
        </div>
      ))}
    </div>
  );
}

export interface LabelTrackerProps {
  items: SpaceLabel[];
  layer: RefObject<LabelLayer>;
  /** The lift of a label's node in metres, read every frame (the explode offset). */
  liftRef?: RefObject<Map<string, number>>;
  /** Distance from the camera at which labels start to fade, and are gone, in metres. */
  fade: [number, number];
}

const projected = new Vector3();
const camPos = new Vector3();

/** Inside the canvas: projects the labels each rendered frame and writes their place and fade to the DOM. */
export function LabelTracker({ items, layer, liftRef, fade }: LabelTrackerProps): null {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => invalidate(), [items, invalidate]);
  useFrame(({ camera, size }) => placeLabels(items, layer.current, liftRef?.current, fade, camera, size));
  return null;
}

/**
 * One frame of label placement: projects each label's anchor (the one furthest right on screen for a side label),
 * fades it by distance, drops labels off screen or faded out, lays the rest out without overlap and writes the result
 * to the label elements.
 */
function placeLabels(items: SpaceLabel[], layer: LabelLayer, lifts: Map<string, number> | undefined, fade: [number, number], camera: Camera, size: { width: number; height: number }) {
  const { elements, sizes } = layer;
  camera.getWorldPosition(camPos);
  const boxes: LabelBox[] = [];
  const opacity = new Map<string, number>();
  const pointed: { id: string; ax: number; ay: number; depth: number; pinned: boolean }[] = [];
  for (const l of items) {
    const s = sizes.get(l.id);
    if (!elements.has(l.id) || !s) continue;
    const lift = lifts?.get(l.id) ?? 0;
    let best: { x: number; y: number; depth: number } | null = null;
    for (const p of l.anchors?.length ? l.anchors : [l.position]) {
      projected.set(p[0], p[1] + lift, p[2]);
      const depth = camPos.distanceTo(projected);
      projected.project(camera);
      if (projected.z > 1) continue;
      if (!best || projected.x > best.x) best = { x: projected.x, y: projected.y, depth };
    }
    if (!best) continue;
    const ax = ((best.x + 1) / 2) * size.width;
    const ay = ((1 - best.y) / 2) * size.height;
    const side = (l.placement ?? "side") === "side";
    const distance = camPos.distanceTo(projected.set(l.position[0], l.position[1] + lift, l.position[2]));
    const o = l.selected || l.hovered ? 1 : (l.dimmed ? DIMMED : 1) * (1 - smoothstep(fade[0], fade[1], distance));
    const cx = side ? ax + LEADER_PX + s.w / 2 : ax;
    const cy = side ? ay : ay - s.h / 2 - 8;
    // Labels faded out, or off screen, take no room.
    if (o < 0.05 || cx + s.w / 2 < 0 || cx - s.w / 2 > size.width || cy + s.h / 2 < 0 || cy - s.h / 2 > size.height) continue;
    const boost = l.selected ? 1_000 : l.hovered ? 500 : 0;
    boxes.push({ id: l.id, x: cx, y: cy, w: s.w + 6, h: s.h + 4, priority: l.priority + boost });
    opacity.set(l.id, o);
    if (side) pointed.push({ id: l.id, ax, ay, depth: best.depth, pinned: !!(l.selected || l.hovered) });
  }
  // Side labels pointing at the same spot on screen point at stacked things seen end on (levels from the top): only
  // the nearest one is in view, so the others give way.
  // Compared with every nearer point, hidden or not, so a whole stack hides behind its top.
  const hidden = new Set<string>();
  const nearer: typeof pointed = [];
  for (const p of pointed.sort((a, b) => a.depth - b.depth)) {
    if (!p.pinned && nearer.some((q) => Math.hypot(q.ax - p.ax, q.ay - p.ay) < STACKED_PX)) hidden.add(p.id);
    nearer.push(p);
  }
  const shown = boxes.filter((b) => !hidden.has(b.id));
  const placed = new Map(layoutLabels(shown).map((p, i) => [p.id, { ...p, priority: shown[i]!.priority }]));
  for (const [id, el] of elements) {
    const p = placed.get(id);
    const s = sizes.get(id);
    if (!p || !s || !p.visible) {
      el.style.opacity = "0";
      el.dataset.shown = "0";
      continue;
    }
    el.dataset.shown = "1";
    el.style.opacity = opacity.get(id)!.toFixed(3);
    el.style.transform = `translate3d(${Math.round(p.x - s.w / 2)}px, ${Math.round(p.y - s.h / 2)}px, 0)`;
    el.style.zIndex = String(Math.round(p.priority));
  }
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
