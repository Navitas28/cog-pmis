import { useFrame, useThree } from "@react-three/fiber";
import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { type Camera, Vector3 } from "three";
import { cn } from "@/lib/cn";
import { useLabels } from "@/lib/labels";
import type { Vec3 } from "./geometry/frame";
import { type Box, type LabelBox, layoutLabels } from "./labels/layout";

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
/**
 * Controls floating over the canvas mark themselves with this attribute: labels give way to them rather than peek out
 * from under them. They are looked up inside the nearest element with LABEL_ROOT.
 */
export const LABEL_OBSTACLE = "data-label-obstacle";
export const LABEL_ROOT = "data-label-root";
/** Room kept between a label and the canvas edge or an obstacle, in pixels. */
const EDGE_PX = 4;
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
            // The leader from the point to the pill: LabelTracker tilts it when the pill was nudged off its point.
            <span data-leader className="absolute right-full top-1/2 flex h-1.5 origin-right -translate-y-1/2 items-center" style={{ width: LEADER_PX }}>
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
            // Under the pill, ending at its right edge: beside it, or running on to the right, it would go under the panel.
            <span
              className={cn(
                "absolute top-full mt-1.5 whitespace-nowrap rounded-full bg-ink/90 px-2.5 py-1 text-[0.6875rem] font-medium leading-4 text-white shadow-lg tabular",
                (l.placement ?? "side") === "side" ? "right-0" : "left-1/2 -translate-x-1/2",
              )}
            >
              {l.hint}
            </span>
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
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => invalidate(), [items, invalidate]);
  // The controls over the canvas, measured only when one appears, goes or changes size (not every frame); a control
  // appearing moves the labels out of its way.
  const obstacles = useRef<Box[]>([]);
  useEffect(() => {
    const root = canvas.closest(`[${LABEL_ROOT}]`);
    if (!root) return;
    const measure = () => {
      obstacles.current = obstaclesOf(root, canvas);
      invalidate();
    };
    const resized = new ResizeObserver(measure);
    const watch = () => {
      resized.disconnect();
      for (const el of root.querySelectorAll(`[${LABEL_OBSTACLE}]`)) resized.observe(el);
      measure();
    };
    const added = new MutationObserver(watch);
    added.observe(root, { childList: true, subtree: true });
    // Controls also move without changing size (the chrome easing aside for the panel): measure once that settles.
    const moved = (e: Event) => e.target instanceof Element && root.contains(e.target) && measure();
    root.addEventListener("transitionend", moved);
    watch();
    return () => {
      added.disconnect();
      resized.disconnect();
      root.removeEventListener("transitionend", moved);
    };
  }, [canvas, invalidate]);
  useFrame(({ camera, size }) => placeLabels(items, layer.current, liftRef?.current, fade, camera, size, obstacles.current));
  return null;
}

/** The controls over the canvas, as boxes in canvas pixels (only those shown). */
function obstaclesOf(root: Element, canvas: HTMLCanvasElement): Box[] {
  const origin = canvas.getBoundingClientRect();
  const out: Box[] = [];
  for (const el of root.querySelectorAll<HTMLElement>(`[${LABEL_OBSTACLE}]`)) {
    // checkVisibility is missing on older Safari (iPads): a hidden control has no box there anyway.
    if (typeof el.checkVisibility === "function" && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    out.push({ x: r.left - origin.left + r.width / 2, y: r.top - origin.top + r.height / 2, w: r.width + 2 * EDGE_PX, h: r.height + 2 * EDGE_PX });
  }
  return out;
}

/**
 * One frame of label placement: projects each label's anchor (the one furthest right on screen for a side label),
 * fades it by distance, drops labels off screen or faded out, lays the rest out without overlap and writes the result
 * to the label elements.
 */
function placeLabels(
  items: SpaceLabel[],
  layer: LabelLayer,
  lifts: Map<string, number> | undefined,
  fade: [number, number],
  camera: Camera,
  size: { width: number; height: number },
  obstacles: Box[],
) {
  const { elements, sizes } = layer;
  camera.getWorldPosition(camPos);
  const boxes: LabelBox[] = [];
  const opacity = new Map<string, number>();
  const pointed: { id: string; ax: number; ay: number; depth: number; pinned: boolean }[] = [];
  const anchorY = new Map<string, number>();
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
    // Labels faded out, or not wholly on screen (never cut by the edge), take no room.
    if (o < 0.05 || cx - s.w / 2 < EDGE_PX || cx + s.w / 2 > size.width - EDGE_PX || cy - s.h / 2 < EDGE_PX || cy + s.h / 2 > size.height - EDGE_PX) continue;
    const boost = l.selected ? 1_000 : l.hovered ? 500 : 0;
    boxes.push({ id: l.id, x: cx, y: cy, w: s.w + 6, h: s.h + 4, priority: l.priority + boost });
    opacity.set(l.id, o);
    if (side) {
      pointed.push({ id: l.id, ax, ay, depth: best.depth, pinned: !!(l.selected || l.hovered) });
      anchorY.set(l.id, ay);
    }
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
  const placed = new Map(layoutLabels(shown, obstacles).map((p, i) => [p.id, { ...p, priority: shown[i]!.priority }]));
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
    // A pill nudged off its point keeps its dot on the point: the leader tilts to reach it.
    const leader = el.firstElementChild instanceof HTMLElement && el.firstElementChild.dataset.leader !== undefined ? el.firstElementChild : null;
    const ay = anchorY.get(id);
    if (leader && ay !== undefined) {
      const dy = ay - p.y;
      leader.style.width = `${Math.hypot(LEADER_PX, dy).toFixed(1)}px`;
      leader.style.transform = `rotate(${(-Math.atan2(dy, LEADER_PX)).toFixed(4)}rad)`;
    }
  }
}

function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
