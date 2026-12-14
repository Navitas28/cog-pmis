import type { LocalPoint } from "./frame";
import type { LevelPrism } from "./massing";

/** A pit dug around a column's levels below ground: its rim on the ground, its floor and its margin round the footprint. */
export interface Pit {
  columnId: string;
  /** The rim at ground level: the footprint grown by the margin, in local metres. */
  rim: LocalPoint[];
  /** The column's footprint, where the grade line runs round the building. */
  footprint: LocalPoint[];
  /** The pit floor, a little under the lowest level, in metres (negative). */
  floorM: number;
  marginM: number;
}

/** The pit floor sits this far under the lowest level. */
const FLOOR_GAP_M = 0.15;
/** The rim stands back from the footprint by this share of the pit's depth, and at least MIN_MARGIN_M. */
const MARGIN_SHARE = 0.9;
const MIN_MARGIN_M = 2;

/**
 * The pits that make levels below ground read as below grade: one per column that has any, around its footprint,
 * deep enough for its lowest level and wide enough that a three-quarter view looks down into it.
 */
export function excavation(prisms: LevelPrism[]): Pit[] {
  const lowest = new Map<string, LevelPrism>();
  for (const p of prisms) if (p.baseM < 0 && (!lowest.has(p.columnId) || p.baseM < lowest.get(p.columnId)!.baseM)) lowest.set(p.columnId, p);
  return [...lowest.values()].map((p) => {
    const floorM = p.baseM - FLOOR_GAP_M;
    const marginM = Math.max(MIN_MARGIN_M, -floorM * MARGIN_SHARE);
    return { columnId: p.columnId, rim: offsetRing(p.ring, marginM), footprint: p.ring, floorM, marginM };
  });
}

/**
 * A ring grown outward by a margin: each corner moves out along the bisector of its two edges, so straight sides stay
 * the margin away (mitred corners, capped at three margins on very sharp ones). Works whichever way the ring winds.
 */
export function offsetRing(ring: LocalPoint[], marginM: number): LocalPoint[] {
  const pts = ring.length > 1 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  const n = pts.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = pts[i]!;
    const [x2, y2] = pts[(i + 1) % n]!;
    area += x1 * y2 - x2 * y1;
  }
  // Counter-clockwise rings have their outside on the right of each edge.
  const side = area > 0 ? 1 : -1;
  const normal = (a: LocalPoint, b: LocalPoint): LocalPoint => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [(side * dy) / l, (-side * dx) / l];
  };
  return pts.map((p, i) => {
    const n1 = normal(pts[(i - 1 + n) % n]!, p);
    const n2 = normal(p, pts[(i + 1) % n]!);
    const bx = n1[0] + n2[0];
    const by = n1[1] + n2[1];
    const bl = Math.hypot(bx, by);
    if (bl < 1e-9) return [p[0] + n1[0] * marginM, p[1] + n1[1] * marginM];
    // Along the bisector, as far as keeps both sides the margin away.
    const cos = (n1[0] * bx + n1[1] * by) / bl;
    const reach = Math.min(3, 1 / Math.max(cos, 1e-6)) * marginM;
    return [p[0] + (bx / bl) * reach, p[1] + (by / bl) * reach];
  });
}
