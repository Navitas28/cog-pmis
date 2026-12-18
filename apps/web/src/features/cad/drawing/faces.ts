import { ringArea } from "@pmis/shared";
import type { LayerBatch } from "./build";

/**
 * "Pick inside" (plan slice 6b, ADR 0039): the room a click is in, found from the wall lines around it. Client plans
 * draw rooms as loose lines that never close, so there is no outline to take; instead the lines of the chosen layers
 * are drawn on a grid around the click, the grid is flood-filled from the click, and the edge of what the fill reached
 * is the room. A door opening is closed by dilating the lines by half of `gap` first and growing the room back after.
 * Precision is one grid cell; the outline is simplified to within a cell and a half.
 */
export interface FaceOptions {
  /** Drawing units in one metre of the building (1 / metresPerUnit): sizes below are in metres. */
  unitsPerMetre: number;
  /** Half the width of the window searched around the click, in metres. */
  radiusM?: number;
  /** Cell size in metres. */
  cellM?: number;
  /** Openings up to this wide (metres) in the walls are closed. */
  gapM?: number;
}

export type FaceResult = { ok: true; ring: number[]; areaM2: number } | { ok: false; reason: "on_wall" | "not_enclosed" | "too_big"; message: string };

const MAX_CELLS = 1500;

export function faceAt(batches: readonly LayerBatch[], layers: ReadonlySet<number>, x: number, y: number, o: FaceOptions): FaceResult {
  const upm = o.unitsPerMetre;
  const radius = (o.radiusM ?? 30) * upm;
  let cell = (o.cellM ?? 0.05) * upm;
  let n = Math.ceil((2 * radius) / cell);
  if (n > MAX_CELLS) {
    n = MAX_CELLS;
    cell = (2 * radius) / n;
  }
  const x0 = x - radius;
  const y0 = y - radius;
  const g = Math.max(0, Math.ceil(((o.gapM ?? 0) * upm) / 2 / cell));

  const wall = new Uint8Array(n * n);
  const inGrid = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n;
  for (const b of batches) {
    if (!layers.has(b.layer)) continue;
    const p = b.linePositions;
    for (let s = 0; s + 3 < p.length; s += 4) {
      const ax = p[s]!;
      const ay = p[s + 1]!;
      const bx = p[s + 2]!;
      const by = p[s + 3]!;
      // Segments wholly outside the window do not matter.
      if ((ax < x0 && bx < x0) || (ax > x0 + 2 * radius && bx > x0 + 2 * radius) || (ay < y0 && by < y0) || (ay > y0 + 2 * radius && by > y0 + 2 * radius)) continue;
      line(wall, n, (ax - x0) / cell, (ay - y0) / cell, (bx - x0) / cell, (by - y0) / cell, inGrid);
    }
  }

  const si = Math.floor((x - x0) / cell);
  const sj = Math.floor((y - y0) / cell);
  let blocked = g > 0 ? dilate(wall, n, g) : wall;
  if (blocked[sj * n + si]) {
    // A click on the line itself, or in an opening narrower than the gap: try with the lines as drawn.
    blocked = wall;
    if (wall[sj * n + si]) return { ok: false, reason: "on_wall", message: "That point is on a wall line. Click inside the room." };
  }

  const filled = new Uint8Array(n * n);
  const stack: number[] = [sj * n + si];
  filled[sj * n + si] = 1;
  let touchesEdge = false;
  let count = 0;
  while (stack.length) {
    const c = stack.pop()!;
    count++;
    const i = c % n;
    const j = (c - i) / n;
    if (i === 0 || j === 0 || i === n - 1 || j === n - 1) {
      touchesEdge = true;
      break;
    }
    for (const nb of [c - 1, c + 1, c - n, c + n]) {
      if (!filled[nb] && !blocked[nb]) {
        filled[nb] = 1;
        stack.push(nb);
      }
    }
  }
  if (touchesEdge) return { ok: false, reason: "not_enclosed", message: "The room is not closed by the walls of the chosen layers. Choose the wall layers, or allow a wider opening." };

  // Grow the room back to the wall lines after dilating them.
  let room: Uint8Array = filled;
  if (blocked !== wall && g > 0) {
    const grown = dilate(filled, n, g);
    room = new Uint8Array(n * n);
    for (let c = 0; c < room.length; c++) room[c] = grown[c] && !wall[c] ? 1 : 0;
    // Only the part connected to the click is the room.
    room = component(room, n, si, sj);
  }
  const loop = outline(room, n);
  if (!loop) return { ok: false, reason: "not_enclosed", message: "The room could not be outlined." };
  const ring = simplify(loop, 1.5).map(([i, j]) => [x0 + i * cell, y0 + j * cell] as const);
  const flat = ring.flatMap(([a, b]) => [Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000]);
  const areaM2 = Math.abs(ringArea(flat)) / (upm * upm);
  if (count > n * n * 0.6) return { ok: false, reason: "too_big", message: "That is most of the window: the walls around it are probably not all drawn on the chosen layers." };
  return { ok: true, ring: flat, areaM2: Math.round(areaM2 * 100) / 100 };
}

/**
 * The outer outline of the building drawn inside `box` (drawing units), from the lines of the chosen layers: they are
 * drawn on a grid and thickened by `closeM` so small gaps close, the outside is flood-filled from the box's edge, and
 * what is not outside (walls and rooms alike) is taken back in by the same width. Returns the outline as x, y pairs,
 * simplified to within two cells, or null when nothing is drawn there.
 */
export function silhouette(batches: readonly LayerBatch[], layers: ReadonlySet<number>, box: readonly [number, number, number, number], o: { unitsPerMetre: number; cellM?: number; closeM?: number }): { ring: number[]; areaM2: number } | null {
  const upm = o.unitsPerMetre;
  let cell = (o.cellM ?? 0.2) * upm;
  // Room round the box for the thickened lines, so the outside can always be reached from the grid's edge.
  const pad = (o.closeM ?? 1.2) * upm * 1.5 + 2 * cell;
  const w = box[2] - box[0] + 2 * pad;
  const h = box[3] - box[1] + 2 * pad;
  let n = Math.ceil(Math.max(w, h) / cell);
  if (n > MAX_CELLS) {
    cell *= n / MAX_CELLS;
    n = MAX_CELLS;
  }
  const x0 = box[0] - pad;
  const y0 = box[1] - pad;
  const wall = new Uint8Array(n * n);
  const inGrid = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n;
  let any = false;
  for (const b of batches) {
    if (!layers.has(b.layer)) continue;
    const p = b.linePositions;
    for (let s = 0; s + 3 < p.length; s += 4) {
      const ax = p[s]!;
      const ay = p[s + 1]!;
      const bx = p[s + 2]!;
      const by = p[s + 3]!;
      if ((ax < box[0] && bx < box[0]) || (ax > box[2] && bx > box[2]) || (ay < box[1] && by < box[1]) || (ay > box[3] && by > box[3])) continue;
      line(wall, n, (ax - x0) / cell, (ay - y0) / cell, (bx - x0) / cell, (by - y0) / cell, inGrid);
      any = true;
    }
  }
  if (!any) return null;
  const g = Math.max(1, Math.ceil((o.closeM ?? 1.2) * upm / cell));
  const closed = dilate(wall, n, g);
  // Outside: flood from the border over cells the thickened lines do not cover.
  const outside = new Uint8Array(n * n);
  const stack: number[] = [];
  for (let i = 0; i < n; i++) for (const c of [i, (n - 1) * n + i, i * n, i * n + n - 1]) if (!closed[c] && !outside[c]) { outside[c] = 1; stack.push(c); }
  while (stack.length) {
    const c = stack.pop()!;
    const i = c % n;
    for (const [ok, nb] of [[i > 0, c - 1], [i < n - 1, c + 1], [c >= n, c - n], [c < n * (n - 1), c + n]] as const) {
      if (ok && !closed[nb] && !outside[nb]) {
        outside[nb] = 1;
        stack.push(nb);
      }
    }
  }
  // Take the thickening back: a cell stays in when it is farther than g from the outside.
  const near = dilate(outside, n, g);
  const inside = new Uint8Array(n * n);
  let count = 0;
  for (let c = 0; c < inside.length; c++) {
    inside[c] = near[c] ? 0 : 1;
    count += inside[c]!;
  }
  if (!count) return null;
  const loop = outline(inside, n);
  if (!loop) return null;
  const flat = simplify(loop, 2).flatMap(([i, j]) => [Math.round((x0 + i * cell) * 1000) / 1000, Math.round((y0 + j * cell) * 1000) / 1000]);
  return { ring: flat, areaM2: Math.round((Math.abs(ringArea(flat)) / (upm * upm)) * 100) / 100 };
}

/** Draws a line on the grid, one cell wide (DDA). */
function line(grid: Uint8Array, n: number, ax: number, ay: number, bx: number, by: number, inGrid: (i: number, j: number) => boolean) {
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2));
  // A very long line crosses the window in at most this many steps.
  const limit = Math.min(steps, n * 4);
  const dx = (bx - ax) / steps;
  const dy = (by - ay) / steps;
  const start = steps > limit ? Math.max(0, Math.min(steps, Math.floor(steps / 2) - limit / 2)) : 0;
  for (let s = start; s <= (steps > limit ? start + limit : steps); s++) {
    const i = Math.floor(ax + dx * s);
    const j = Math.floor(ay + dy * s);
    if (inGrid(i, j)) grid[j * n + i] = 1;
  }
}

/** Grows every set cell by `r` cells in each direction (a square). */
function dilate(src: Uint8Array, n: number, r: number): Uint8Array {
  const tmp = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) {
    // Spread along the row: a cell is set when a source cell is within r.
    let near = -Infinity;
    for (let i = 0; i < n; i++) {
      if (src[j * n + i]) near = i;
      if (i - near <= r) tmp[j * n + i] = 1;
    }
    near = Infinity;
    for (let i = n - 1; i >= 0; i--) {
      if (src[j * n + i]) near = i;
      if (near - i <= r) tmp[j * n + i] = 1;
    }
  }
  const out = new Uint8Array(n * n);
  for (let i = 0; i < n; i++) {
    let near = -Infinity;
    for (let j = 0; j < n; j++) {
      if (tmp[j * n + i]) near = j;
      if (j - near <= r) out[j * n + i] = 1;
    }
    near = Infinity;
    for (let j = n - 1; j >= 0; j--) {
      if (tmp[j * n + i]) near = j;
      if (near - j <= r) out[j * n + i] = 1;
    }
  }
  return out;
}

/** The cells connected (4-way) to (si, sj) in `mask`. */
function component(mask: Uint8Array, n: number, si: number, sj: number): Uint8Array {
  const out = new Uint8Array(n * n);
  if (!mask[sj * n + si]) return mask;
  const stack = [sj * n + si];
  out[sj * n + si] = 1;
  while (stack.length) {
    const c = stack.pop()!;
    const i = c % n;
    for (const [ok, nb] of [[i > 0, c - 1], [i < n - 1, c + 1], [c >= n, c - n], [c < n * (n - 1), c + n]] as const) {
      if (ok && mask[nb] && !out[nb]) {
        out[nb] = 1;
        stack.push(nb);
      }
    }
  }
  return out;
}

/**
 * The outer boundary of a filled region as a loop of grid corners, counter-clockwise: every boundary edge between a
 * filled cell and an empty one is directed with the room on its left, and chained end to start. The longest loop is the
 * outside; loops inside it are holes (columns) and are left out.
 */
function outline(mask: Uint8Array, n: number): [number, number][] | null {
  const next = new Map<number, number[]>();
  const key = (i: number, j: number) => j * (n + 1) + i;
  const add = (a: number, b: number) => {
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  };
  const at = (i: number, j: number) => (i >= 0 && j >= 0 && i < n && j < n ? mask[j * n + i]! : 0);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      if (!mask[j * n + i]) continue;
      if (!at(i, j - 1)) add(key(i, j), key(i + 1, j)); // bottom edge, going east
      if (!at(i + 1, j)) add(key(i + 1, j), key(i + 1, j + 1)); // right edge, going north
      if (!at(i, j + 1)) add(key(i + 1, j + 1), key(i, j + 1)); // top edge, going west
      if (!at(i - 1, j)) add(key(i, j + 1), key(i, j)); // left edge, going south
    }
  }
  let best: number[] | null = null;
  const stride = n + 1;
  for (const start of next.keys()) {
    // Every edge is used once, so a loop always ends; at a corner where two loops touch the rightmost turn is taken, which
    // keeps cells that only meet at a corner apart.
    while (next.get(start)?.length) {
      const loop: number[] = [];
      let cur = start;
      let prev = -1;
      do {
        loop.push(cur);
        const outs = next.get(cur)!;
        let pick = 0;
        if (outs.length > 1 && prev >= 0) {
          const inx = (cur % stride) - (prev % stride);
          const iny = Math.floor(cur / stride) - Math.floor(prev / stride);
          let worst = Infinity;
          outs.forEach((o, k) => {
            const cross = inx * (Math.floor(o / stride) - Math.floor(cur / stride)) - iny * ((o % stride) - (cur % stride));
            if (cross < worst) {
              worst = cross;
              pick = k;
            }
          });
        }
        prev = cur;
        cur = outs.splice(pick, 1)[0]!;
      } while (cur !== start);
      if (!best || loop.length > best.length) best = loop;
    }
  }
  return best ? best.map((k) => [k % stride, Math.floor(k / stride)] as [number, number]) : null;
}

/** Douglas-Peucker on a closed loop, then collinear corners dropped; `eps` in cells. */
function simplify(loop: [number, number][], eps: number): [number, number][] {
  if (loop.length < 4) return loop;
  // Split the loop at its two farthest points so each half is a simple chain.
  const a = 0;
  let b = 0;
  let far = -1;
  for (let k = 1; k < loop.length; k++) {
    const d = (loop[k]![0] - loop[0]![0]) ** 2 + (loop[k]![1] - loop[0]![1]) ** 2;
    if (d > far) {
      far = d;
      b = k;
    }
  }
  const chain = (from: number, to: number) => {
    const out: [number, number][] = [];
    for (let k = from; k !== to; k = (k + 1) % loop.length) out.push(loop[k]!);
    out.push(loop[to]!);
    return out;
  };
  const left = dp(chain(a, b), eps);
  const right = dp(chain(b, a), eps);
  const merged = [...left.slice(0, -1), ...right.slice(0, -1)];
  // Drop corners on a straight run.
  return merged.filter((p, k) => {
    const q = merged[(k + merged.length - 1) % merged.length]!;
    const r = merged[(k + 1) % merged.length]!;
    return (p[0] - q[0]) * (r[1] - p[1]) - (p[1] - q[1]) * (r[0] - p[0]) !== 0;
  });
}

function dp(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0]!;
  const [bx, by] = pts[pts.length - 1]!;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  let worst = 0;
  let at = 0;
  for (let k = 1; k < pts.length - 1; k++) {
    const d = Math.abs((bx - ax) * (ay - pts[k]![1]) - (ax - pts[k]![0]) * (by - ay)) / len;
    if (d > worst) {
      worst = d;
      at = k;
    }
  }
  if (worst <= eps) return [pts[0]!, pts[pts.length - 1]!];
  return [...dp(pts.slice(0, at + 1), eps).slice(0, -1), ...dp(pts.slice(at), eps)];
}
