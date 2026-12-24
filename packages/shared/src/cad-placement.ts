/**
 * Placing a drawing on a level (ADR 0039, plan slice 5): the transform from a drawing's units to the local metres of
 * the 3D space, found from two reference points, each known in the drawing and in the project's frame (east, north in
 * metres from the project origin, `space-frame.ts`). Scale is locked to 1: the drawing's unit says how big it is, and two
 * points that disagree by more than half a percent say the unit is probably wrong instead of stretching the plan.
 * The API checks it and stores the result; the browser previews and draws with the same code.
 */
import { z } from "zod";

/** The drawing point to world metres: scale by `metresPerUnit`, turn by `rotation` radians anticlockwise, then move. */
export interface PlanTransform {
  metresPerUnit: number;
  /** Radians, anticlockwise seen from above (east to north). */
  rotation: number;
  /** Where the drawing's (0, 0) lands, metres east and north of the project origin. */
  east: number;
  north: number;
}

export type Pt = readonly [number, number];

/** A scale that differs from 1 by more than this is a wrong unit (or wrong points), not a stretched plan. */
export const PLACEMENT_SCALE_TOLERANCE = 0.005;

export type PlacementFit =
  | { ok: true; transform: PlanTransform; scale: number }
  | { ok: false; reason: "same_points" | "unit_mismatch"; message: string; scale?: number; suggestedMetresPerUnit?: number };

/**
 * The transform that takes drawing points `d1`, `d2` to world points `w1`, `w2` (metres), with the drawing's unit
 * `metresPerUnit`. The distance between the two points must agree in both within PLACEMENT_SCALE_TOLERANCE; if not, the
 * answer names the unit that would make them agree.
 */
export function fitPlacement(metresPerUnit: number, d1: Pt, d2: Pt, w1: Pt, w2: Pt): PlacementFit {
  const dm = Math.hypot((d2[0] - d1[0]) * metresPerUnit, (d2[1] - d1[1]) * metresPerUnit);
  const wm = Math.hypot(w2[0] - w1[0], w2[1] - w1[1]);
  if (!(dm > 1e-9) || !(wm > 1e-9)) return { ok: false, reason: "same_points", message: "The two reference points must be in different places." };
  const scale = wm / dm;
  if (Math.abs(scale - 1) > PLACEMENT_SCALE_TOLERANCE) {
    return {
      ok: false,
      reason: "unit_mismatch",
      scale,
      suggestedMetresPerUnit: metresPerUnit * scale,
      message: `The two points are ${wm.toFixed(2)} m apart on the building but ${dm.toFixed(2)} m apart in the drawing at this unit. The drawing's unit is probably wrong.`,
    };
  }
  const rotation = Math.atan2(w2[1] - w1[1], w2[0] - w1[0]) - Math.atan2(d2[1] - d1[1], d2[0] - d1[0]);
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const m1x = d1[0] * metresPerUnit;
  const m1y = d1[1] * metresPerUnit;
  return { ok: true, scale, transform: { metresPerUnit, rotation, east: w1[0] - (c * m1x - s * m1y), north: w1[1] - (s * m1x + c * m1y) } };
}

/** A drawing point in world metres (east, north of the project origin). */
export function applyPlacement(t: PlanTransform, x: number, y: number): [number, number] {
  const c = Math.cos(t.rotation);
  const s = Math.sin(t.rotation);
  const mx = x * t.metresPerUnit;
  const my = y * t.metresPerUnit;
  return [c * mx - s * my + t.east, s * mx + c * my + t.north];
}

/** A world point (east, north) back to the drawing's units. */
export function unapplyPlacement(t: PlanTransform, east: number, north: number): [number, number] {
  const c = Math.cos(t.rotation);
  const s = Math.sin(t.rotation);
  const dx = east - t.east;
  const dy = north - t.north;
  return [(c * dx + s * dy) / t.metresPerUnit, (-s * dx + c * dy) / t.metresPerUnit];
}

// ---------- Contracts ----------

const finite = z.number().refine(Number.isFinite, "A number");
const point = z.tuple([finite, finite]);
const uuid = z.string().uuid();

/** A reference point as sent: its name on the column and where it is in the drawing; `world` only the first time the name is used. */
export const referencePointInput = z.object({
  name: z.string().trim().min(1, "Name the reference point").max(40),
  /** In the drawing document's coordinates (CadDrawing, offset already subtracted). */
  drawing: point,
  /** Metres east and north of the project origin. Needed when the column has no point of this name yet. */
  world: point.optional(),
});
export type ReferencePointInput = z.infer<typeof referencePointInput>;

export const placementInput = z.object({
  fileId: uuid,
  versionId: uuid,
  columnNodeId: uuid,
  /** The levels of that column that show this plan: one typical plan can serve levels 1 to 9. */
  levelNodeIds: z.array(uuid).min(1).max(200),
  metresPerUnit: z.number().positive().max(1000),
  /** The part of a multi-plan sheet that is this plan, in drawing units: [minX, minY, maxX, maxY]. */
  clip: z.tuple([finite, finite, finite, finite]).nullable().optional(),
  references: z.tuple([referencePointInput, referencePointInput]),
});
export type PlacementInput = z.infer<typeof placementInput>;

/** A placement as the API lists it for the 3D space. */
export interface PlacementView {
  id: string;
  fileId: string;
  fileName: string;
  versionId: string;
  version: number;
  versionStatus: string;
  /** The newest approved or latest version of the file, so the screen can say "placed from V2". */
  latestVersion: number;
  columnNodeId: string;
  levelNodeIds: string[];
  transform: PlanTransform;
  clip: [number, number, number, number] | null;
  /** Layers the mapping marked as hidden: not drawn in the 3D view. */
  hiddenLayers: string[];
  /** The two reference points as picked in the drawing, to open the placement again where it was left. */
  references: { name: string; drawing: [number, number] }[];
}

export interface ReferencePointView {
  id: string;
  columnNodeId: string;
  name: string;
  east: number;
  north: number;
}

export interface PlansResponse {
  placements: PlacementView[];
  referencePoints: ReferencePointView[];
}
