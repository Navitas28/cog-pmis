import type { CadBox } from "@pmis/shared";
import type { LayerBatch } from "@/features/cad";
import { silhouette } from "@/features/cad";

/** The layers of a drawing whose names match the pack's words for a building's outer lines, by index. */
export function outlineLayerSet(layers: readonly { name: string }[], words: readonly string[]): Set<number> {
  const match = new RegExp(words.join("|") || "(?!)", "i");
  return new Set(layers.flatMap((l, i) => (match.test(l.name) ? [i] : [])));
}

export interface Trace {
  /** Outline in drawing units, x and y pairs, not closed. */
  ring: [number, number][];
  areaM2: number;
  /** The box itself, since no outline was found or the person chose it. */
  isBox: boolean;
}

export const boxOf = (a: readonly [number, number], b: readonly [number, number]): CadBox => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];

export function boxTrace(box: CadBox, metresPerUnit: number): Trace {
  const [x0, y0, x1, y1] = box;
  return { ring: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], areaM2: Math.round((x1 - x0) * (y1 - y0) * metresPerUnit * metresPerUnit), isBox: true };
}

/** The outline of what is drawn inside the box on the chosen layers; the box itself when nothing can be traced. */
export function traceBlock(batches: readonly LayerBatch[], layers: ReadonlySet<number>, box: CadBox, metresPerUnit: number): Trace {
  const found = layers.size ? silhouette(batches, layers, box, { unitsPerMetre: 1 / metresPerUnit, cellM: 0.2, closeM: 1.2 }) : null;
  // The API takes up to 500 corners.
  if (!found || found.ring.length < 6 || found.ring.length > 1000) return boxTrace(box, metresPerUnit);
  const ring: [number, number][] = [];
  for (let i = 0; i < found.ring.length; i += 2) ring.push([found.ring[i]!, found.ring[i + 1]!]);
  return { ring, areaM2: Math.round(found.areaM2), isBox: false };
}
