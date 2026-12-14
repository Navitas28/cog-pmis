import type { SpaceRange } from "@pmis/shared";

/**
 * Coverage of one layer and lane as a 1D texture of `size` texels from `startChainage` to `endChainage`: 255 where a
 * texel's chainage lies in a range, 0 elsewhere. The road shader samples it by the ribbon's `u` (chainage).
 */
export function coverageTexture(_ranges: SpaceRange[], _startChainage: number, _endChainage: number, _size: number): Uint8Array {
  throw new Error("not implemented");
}
