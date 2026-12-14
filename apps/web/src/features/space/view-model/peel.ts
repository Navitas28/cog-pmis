/** The gap between two peeled layers, in scene metres, when the caller gives none. */
export const PEEL_GAP_M = 3;

/**
 * How far each road layer lifts when the layers are peeled apart, in scene metres, by layer key. 0 at factor 0; at factor
 * 1 each layer floats `gapM` above the one below, the bottom layer stays put. Layers are given bottom up. The factor is
 * eased (smoothstep), so a factor animated linearly starts and lands softly.
 */
export function peelOffsets(layers: string[], factor: number, gapM: number = PEEL_GAP_M): Map<string, number> {
  const t = Math.min(1, Math.max(0, factor));
  const eased = t * t * (3 - 2 * t);
  return new Map(layers.map((layer, k) => [layer, k * gapM * eased]));
}
