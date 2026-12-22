/**
 * Boxes proposed from the names written on a drawing (docs/plans/drawing-driven-3d.md, phase 1), and the mistakes in boxes
 * that are worth saying. A proposal is a starting point: the person checks every box before anything is built.
 */
import type { CadBox } from "@pmis/shared";
import type { LayerBatch } from "@/features/cad/drawing/build";

// All in metres.
const SAMPLE = 0.5;
/** Buildings are dense with wall lines; boundaries and parking outlines are not. A cell needs this many samples to count. */
const CELL = 4;
const CELL_SAMPLES = 25;
/** How far from its building a name is written, at most. */
const REACH = 40;
/** Cells for keeping the one connected patch of a building, so a detail drawn to one side is left out. */
const PATCH = 2.5;
const PAD = 1;
/** Neighbouring buildings' boxes touch; more of the smaller box than this is a mistake. */
const OVERLAP = 0.4;

interface Text {
  s: string;
  x: number;
  y: number;
}
interface Named {
  id: string;
  name: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** A box for each name written exactly once on the drawing and with walls beside it. */
export function proposeBoxes(batches: readonly LayerBatch[], layers: ReadonlySet<number>, texts: readonly Text[], names: readonly Named[], metresPerUnit: number): Record<string, CadBox> {
  const unit = 1 / metresPerUnit;
  const labels = names.flatMap((n) => {
    const found = texts.filter((t) => norm(t.s) === norm(n.name));
    const first = found[0];
    // Written in two places, there is no telling which building is meant.
    return first && found.every((t) => Math.hypot(t.x - first.x, t.y - first.y) < 5 * unit) ? [{ id: n.id, x: first.x, y: first.y }] : [];
  });
  if (!labels.length) return {};

  const all: [number, number][] = [];
  for (const b of batches) {
    if (!layers.has(b.layer)) continue;
    const p = b.linePositions;
    for (let i = 0; i + 3 < p.length; i += 4) {
      const [ax, ay, bx, by] = [p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!];
      const n = Math.min(400, Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / (SAMPLE * unit))));
      for (let k = 0; k < n; k++) all.push([ax + ((bx - ax) * (k + 0.5)) / n, ay + ((by - ay) * (k + 0.5)) / n]);
    }
  }
  const cellOf = (x: number, y: number, size: number) => `${Math.floor(x / (size * unit))},${Math.floor(y / (size * unit))}`;
  const count = new Map<string, number>();
  for (const [x, y] of all) count.set(cellOf(x, y, CELL), (count.get(cellOf(x, y, CELL)) ?? 0) + 1);
  const points = all.filter(([x, y]) => count.get(cellOf(x, y, CELL))! >= CELL_SAMPLES && labels.some((l) => Math.hypot(x - l.x, y - l.y) < 1.5 * REACH * unit));

  // Each point goes to the nearest centre, and each centre moves to the middle of its points, starting at the names.
  const centres = labels.map((l): [number, number] => [l.x, l.y]);
  let owner: number[] = [];
  for (let round = 0; round < 30; round++) {
    owner = points.map(([x, y]) => {
      let best = -1;
      let near = REACH * unit;
      centres.forEach(([cx, cy], i) => {
        const d = Math.hypot(x - cx, y - cy);
        if (d < near) [best, near] = [i, d];
      });
      return best;
    });
    const sum = centres.map(() => [0, 0, 0] as [number, number, number]);
    points.forEach(([x, y], k) => {
      const s = sum[owner[k]!];
      if (s) [s[0], s[1], s[2]] = [s[0] + x, s[1] + y, s[2] + 1];
    });
    sum.forEach(([x, y, n], i) => {
      if (n) centres[i] = [x / n, y / n];
    });
  }

  const out: Record<string, CadBox> = {};
  labels.forEach((label, i) => {
    const cells = new Map<string, [number, number][]>();
    points.forEach((p, k) => {
      if (owner[k] !== i) return;
      const key = cellOf(p[0], p[1], PATCH);
      const cell = cells.get(key);
      if (cell) cell.push(p);
      else cells.set(key, [p]);
    });
    const seen = new Set<string>();
    let patch: [number, number][] = [];
    for (const start of cells.keys()) {
      if (seen.has(start)) continue;
      seen.add(start);
      const stack = [start];
      const got: [number, number][] = [];
      while (stack.length) {
        const key = stack.pop()!;
        for (const p of cells.get(key)!) got.push(p);
        const [a, b] = key.split(",").map(Number) as [number, number];
        for (let dx = -2; dx <= 2; dx++) {
          for (let dy = -2; dy <= 2; dy++) {
            const next = `${a + dx},${b + dy}`;
            if (cells.has(next) && !seen.has(next)) {
              seen.add(next);
              stack.push(next);
            }
          }
        }
      }
      if (got.length > patch.length) patch = got;
    }
    if (patch.length < CELL_SAMPLES * 4) return;
    const xs = patch.map((p) => p[0]).sort((a, b) => a - b);
    const ys = patch.map((p) => p[1]).sort((a, b) => a - b);
    const at = (v: number[], f: number) => v[Math.floor((v.length - 1) * f)]!;
    const pad = PAD * unit;
    out[label.id] = [at(xs, 0.005) - pad, at(ys, 0.005) - pad, at(xs, 0.995) + pad, at(ys, 0.995) + pad];
  });
  return out;
}

export interface BoxProblem {
  /** Other names written inside this box. */
  holds: string[];
  /** Names whose boxes cover much the same ground. */
  overlaps: string[];
}

/** For each boxed name, what suggests its box is round more than its own building. */
export function boxProblems(blocks: Readonly<Record<string, { box: CadBox; texts: readonly Text[] }>>, names: readonly Named[]): Record<string, BoxProblem> {
  const area = ([x0, y0, x1, y1]: CadBox) => (x1 - x0) * (y1 - y0);
  const out: Record<string, BoxProblem> = {};
  const held = new Map(
    Object.entries(blocks).map(([id, block]) => {
      const written = new Set(block.texts.map((t) => norm(t.s)));
      return [id, names.filter((n) => n.id !== id && written.has(norm(n.name))).map((n) => n.name)];
    }),
  );
  for (const [id, block] of Object.entries(blocks)) {
    const inside = held.get(id)!;
    const overlaps = names
      .filter((n) => {
        const other = blocks[n.id];
        // A box holding other names is the wrong one; the boxes it swallows are not.
        if (n.id === id || !other || (!inside.length && held.get(n.id)!.length)) return false;
        const [a, b] = [block.box, other.box];
        const shared = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
        return shared > OVERLAP * Math.min(area(a), area(b));
      })
      .map((n) => n.name);
    // Its own name need not be inside, so one other name is already a sign.
    if (inside.length || overlaps.length) out[id] = { holds: inside, overlaps };
  }
  return out;
}
