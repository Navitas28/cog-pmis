import { BufferAttribute, BufferGeometry, Sphere, Vector3 } from "three";
import type { LayerBatch } from "../drawing/build";

/** Set by hand: three would work the bounds of a 2 component position out wrongly (it reads the next vertex as z). */
const EVERYWHERE = new Sphere(new Vector3(), Infinity);

interface Made {
  lines: BufferGeometry | null;
  fills: BufferGeometry | null;
}
const made = new WeakMap<LayerBatch, Made>();

/**
 * The GPU geometry of a layer batch, made once per batch and shared by every place that draws it: the 3D space draws a
 * typical plan on nine levels from one upload. Positions are x, y pairs; z is left to the GPU's default of 0.
 */
export function geometryOf(batch: LayerBatch): Made {
  let m = made.get(batch);
  if (!m) {
    let lines: BufferGeometry | null = null;
    let fills: BufferGeometry | null = null;
    if (batch.linePositions.length) {
      lines = new BufferGeometry();
      lines.setAttribute("position", new BufferAttribute(batch.linePositions, 2));
      lines.setAttribute("color", new BufferAttribute(batch.lineColors, 3, true));
      lines.boundingSphere = EVERYWHERE.clone();
    }
    if (batch.fillIndices.length) {
      fills = new BufferGeometry();
      fills.setAttribute("position", new BufferAttribute(batch.fillPositions, 2));
      fills.setAttribute("color", new BufferAttribute(batch.fillColors, 3, true));
      fills.setIndex(new BufferAttribute(batch.fillIndices, 1));
      fills.boundingSphere = EVERYWHERE.clone();
    }
    m = { lines, fills };
    made.set(batch, m);
  }
  return m;
}

/** Frees the GPU memory of batches nobody draws any more (their drawing was released). */
export function disposeGeometry(batches: LayerBatch[]) {
  for (const b of batches) {
    const m = made.get(b);
    m?.lines?.dispose();
    m?.fills?.dispose();
    made.delete(b);
  }
}
