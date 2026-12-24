/**
 * Walls raised from a plan's wall lines (docs/plans/drawing-driven-3d.md, phase 3): every line on a wall layer becomes an
 * upright face. Cut at waist height like an architect's model, so the rooms stay in view. A picture of the plan, not a
 * building model: there are no door heights or thicknesses to read.
 */
import type { LayerBatch } from "../drawing/build";

export const WALL_LAYERS = /wall|col.?hatch|column/i;
export const WALL_HEIGHT_M = 1.2;
/** More lines than this would be a whole site rather than a floor. */
const MAX_SEGMENTS = 60_000;
/** Shorter than this is a tick or a hatch stroke, not a wall. */
const MIN_M = 0.1;

/** Triangle positions in drawing units (x, y on the plan, z up), or null when the plan has no wall lines. */
export function wallPositions(batches: readonly LayerBatch[], layerNames: readonly string[], metresPerUnit: number, heightM = WALL_HEIGHT_M): Float32Array | null {
  const h = heightM / metresPerUnit;
  const min = MIN_M / metresPerUnit;
  const out: number[] = [];
  let count = 0;
  for (const b of batches) {
    if (!WALL_LAYERS.test(layerNames[b.layer] ?? "")) continue;
    const p = b.linePositions;
    for (let i = 0; i + 3 < p.length && count < MAX_SEGMENTS; i += 4) {
      const [ax, ay, bx, by] = [p[i]!, p[i + 1]!, p[i + 2]!, p[i + 3]!];
      if (Math.hypot(bx - ax, by - ay) < min) continue;
      out.push(ax, ay, 0, bx, by, 0, bx, by, h, ax, ay, 0, bx, by, h, ax, ay, h);
      count++;
    }
  }
  return out.length ? new Float32Array(out) : null;
}
