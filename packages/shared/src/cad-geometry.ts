/**
 * Small geometry helpers for drawings (ADR 0037, 0038): cutting curves into segments, the robust extents that make
 * a "fit" show the drawing instead of a dot, area and point-in-ring. Used by the converter and the browser, so both
 * agree.
 */
import type { CadBox } from "./cad-drawing.js";

const TAU = Math.PI * 2;

/** Points along an arc from `a0` to `a1` radians, anticlockwise, both ends included. */
export function arcPoints(cx: number, cy: number, r: number, a0: number, a1: number, maxSegmentRad = Math.PI / 24): number[] {
  let span = a1 - a0;
  while (span <= 0) span += TAU;
  while (span > TAU) span -= TAU;
  const steps = Math.max(2, Math.min(720, Math.ceil(span / maxSegmentRad)));
  const out: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (span * i) / steps;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

/** Points of the arc that a bulge describes between two vertices, without the start point (the end point included). */
export function bulgePoints(x0: number, y0: number, x1: number, y1: number, bulge: number): number[] {
  if (!bulge || !Number.isFinite(bulge)) return [x1, y1];
  const dx = x1 - x0;
  const dy = y1 - y0;
  const chord = Math.hypot(dx, dy);
  if (chord === 0) return [x1, y1];
  const theta = 4 * Math.atan(bulge);
  const r = chord / (2 * Math.sin(Math.abs(theta) / 2));
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  // Distance from the chord's middle to the centre; negative for an arc past a half circle, which puts the centre on
  // the other side. A positive bulge sweeps anticlockwise, so its centre is left of the chord; a negative one, right.
  const h = r * Math.cos(Math.abs(theta) / 2);
  const nx = -dy / chord;
  const ny = dx / chord;
  const sign = bulge > 0 ? 1 : -1;
  const cx = mx + sign * h * nx;
  const cy = my + sign * h * ny;
  const a0 = Math.atan2(y0 - cy, x0 - cx);
  const steps = Math.max(2, Math.min(360, Math.ceil(Math.abs(theta) / (Math.PI / 24))));
  const out: number[] = [];
  for (let i = 1; i <= steps; i++) {
    const a = a0 + (theta * i) / steps;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  // The last point is exactly the vertex, not a rounded copy.
  out[out.length - 2] = x1;
  out[out.length - 1] = y1;
  return out;
}

/** Points along an ellipse from parameter `t0` to `t1` radians. `mx, my` is the major axis end relative to the centre. */
export function ellipsePoints(cx: number, cy: number, mx: number, my: number, ratio: number, t0: number, t1: number): number[] {
  let span = t1 - t0;
  while (span <= 0) span += TAU;
  const steps = Math.max(8, Math.min(720, Math.ceil(span / (Math.PI / 36))));
  const out: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = t0 + (span * i) / steps;
    const c = Math.cos(t);
    const s = Math.sin(t);
    out.push(cx + mx * c - my * ratio * s, cy + my * c + mx * ratio * s);
  }
  return out;
}

/** Signed area of a ring given as [x0, y0, x1, y1, ...]; positive when anticlockwise. */
export function ringArea(ring: ArrayLike<number>): number {
  const n = ring.length / 2;
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += ring[j * 2]! * ring[i * 2 + 1]! - ring[i * 2]! * ring[j * 2 + 1]!;
  return a / 2;
}

/** Whether (x, y) lies inside the ring, by ray crossing. */
export function pointInRing(x: number, y: number, ring: ArrayLike<number>): boolean {
  const n = ring.length / 2;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = ring[i * 2]!;
    const yi = ring[i * 2 + 1]!;
    const xj = ring[j * 2]!;
    const yj = ring[j * 2 + 1]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The box of a list of x, y pairs, or null when it is empty. */
export function boxOf(points: ArrayLike<number>): CadBox | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i]!;
    const y = points[i + 1]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return minX <= maxX ? [minX, minY, maxX, maxY] : null;
}

/**
 * The box where nearly everything is. Client drawings often hold a few entities far from the rest (a stray point at
 * the origin, a title block pasted at the other end of the sheet); the plain extents then make a fit show a dot.
 * Takes one representative point per entity (x, y pairs), trims `trim` of them from each side of each axis, and widens
 * the result by `margin` of its own size so nothing near the edge is cut. Returns null for no points.
 */
export function robustBox(points: ArrayLike<number>, trim = 0.02, margin = 0.1): CadBox | null {
  const n = Math.floor(points.length / 2);
  if (n === 0) return null;
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    xs[i] = points[i * 2]!;
    ys[i] = points[i * 2 + 1]!;
  }
  xs.sort();
  ys.sort();
  const lo = Math.min(n - 1, Math.floor(n * trim));
  const hi = Math.max(0, n - 1 - lo);
  const w = xs[hi]! - xs[lo]!;
  const h = ys[hi]! - ys[lo]!;
  // A single column or row of points still needs some size to show.
  const pad = Math.max(w, h, 1) * margin;
  return [xs[lo]! - pad, ys[lo]! - pad, xs[hi]! + pad, ys[hi]! + pad];
}

/**
 * Where the drawing really is: the groups of points that lie close together, biggest first. A client sheet can hold
 * several plans metres or kilometres apart and a few stray entities; a plain box then shows nothing useful. Takes one
 * representative point per entity (x, y pairs), drops them on a `grid` x `grid` grid, joins occupied cells that touch
 * (within `reach` cells), and keeps groups with at least `minShare` of all points. Each box is padded by 3%.
 * Returns up to `max` boxes, empty for no points.
 */
export function denseAreas(points: ArrayLike<number>, opts: { grid?: number; reach?: number; minShare?: number; max?: number } = {}): CadBox[] {
  const { grid = 256, reach = 2, minShare = 0.005, max = 12 } = opts;
  const n = Math.floor(points.length / 2);
  if (n === 0) return [];
  const all = boxOf(points)!;
  const w = all[2] - all[0] || 1;
  const h = all[3] - all[1] || 1;
  const size = Math.max(w, h) / grid || 1;
  const cellOf = (x: number, y: number) => `${Math.min(grid - 1, Math.floor((x - all[0]) / size))},${Math.min(grid - 1, Math.floor((y - all[1]) / size))}`;
  const cells = new Map<string, { n: number; box: CadBox }>();
  for (let i = 0; i < n; i++) {
    const x = points[i * 2]!;
    const y = points[i * 2 + 1]!;
    const k = cellOf(x, y);
    const c = cells.get(k);
    if (!c) cells.set(k, { n: 1, box: [x, y, x, y] });
    else {
      c.n++;
      if (x < c.box[0]) c.box[0] = x;
      if (y < c.box[1]) c.box[1] = y;
      if (x > c.box[2]) c.box[2] = x;
      if (y > c.box[3]) c.box[3] = y;
    }
  }
  const seen = new Set<string>();
  const groups: { n: number; box: CadBox }[] = [];
  for (const start of cells.keys()) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [start];
    const g = { n: 0, box: [Infinity, Infinity, -Infinity, -Infinity] as CadBox };
    while (stack.length) {
      const k = stack.pop()!;
      const c = cells.get(k)!;
      g.n += c.n;
      g.box[0] = Math.min(g.box[0], c.box[0]);
      g.box[1] = Math.min(g.box[1], c.box[1]);
      g.box[2] = Math.max(g.box[2], c.box[2]);
      g.box[3] = Math.max(g.box[3], c.box[3]);
      const [cx, cy] = k.split(",").map(Number) as [number, number];
      for (let dx = -reach; dx <= reach; dx++) {
        for (let dy = -reach; dy <= reach; dy++) {
          const nk = `${cx + dx},${cy + dy}`;
          if (!seen.has(nk) && cells.has(nk)) {
            seen.add(nk);
            stack.push(nk);
          }
        }
      }
    }
    groups.push(g);
  }
  const floor = Math.max(3, n * minShare);
  const kept = groups.filter((g) => g.n >= floor).sort((a, b) => b.n - a.n).slice(0, max);
  // A drawing of a few lines has no group that big: then everything counts.
  if (!kept.length) return [padBox(all, 0.03)];
  return kept.map((g) => padBox(g.box, 0.03));
}

function padBox(b: CadBox, share: number): CadBox {
  const pad = Math.max(b[2] - b[0], b[3] - b[1], 1) * share;
  return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad];
}

/** The box that holds all the given boxes. */
export function unionBox(boxes: readonly CadBox[]): CadBox | null {
  if (!boxes.length) return null;
  return boxes.reduce<CadBox>((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])], [Infinity, Infinity, -Infinity, -Infinity]);
}
