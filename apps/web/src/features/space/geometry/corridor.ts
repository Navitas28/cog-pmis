import type { CrossSection, SpaceLane } from "@pmis/shared";
import type { LocalPoint } from "./frame";

/**
 * One pavement layer on one lane side, swept along the alignment as a closed ribbon (top, bottom and sides), ready for a
 * BufferGeometry. Positions are scene metres (x east, y up, z south), with the layer at its true thickness: vertical
 * exaggeration and peel are applied by the view. `u` of each vertex is its chainage in metres, so the coverage
 * texture can colour it; `v` runs across the ribbon from the median (0) to the outer edge (1).
 */
export interface LayerRibbon {
  layer: string;
  lane: SpaceLane;
  positions: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
}

/**
 * Sweeps the cross-section along the alignment (in local metres, in chainage order from `startChainage` to
 * `endChainage`, chainage in proportion along the line): one ribbon per layer and lane, layers stacked bottom up from
 * the formation level at y = 0, lhs left of the direction of travel.
 */
export function sweepCorridor(_alignmentLocal: LocalPoint[], _startChainage: number, _endChainage: number, _crossSection: CrossSection): LayerRibbon[] {
  throw new Error("not implemented");
}
