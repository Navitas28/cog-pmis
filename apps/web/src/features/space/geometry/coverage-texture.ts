import type { SpaceRange } from "@pmis/shared";

/**
 * Coverage of one layer and lane as a 1D texture of `size` texels from `startChainage` to `endChainage`: 255 where a
 * texel's chainage lies in a range, 0 elsewhere. The road shader samples it by the ribbon's `u` (chainage).
 *
 * Texel k stands for chainage start + (k + 0.5) x step, its centre; a range [from, to) covers it when
 * from <= centre < to, the same half-open stretch the API keeps. Ranges may overlap and come in any order.
 */
export function coverageTexture(ranges: SpaceRange[], startChainage: number, endChainage: number, size: number): Uint8Array {
  const texels = new Uint8Array(Math.max(0, Math.floor(size)));
  const step = (endChainage - startChainage) / texels.length;
  if (!(step > 0)) return texels;
  // First texel whose centre is at or after a chainage: the smallest k with start + (k + 0.5) step >= c.
  const firstAtOrAfter = (c: number) => Math.min(texels.length, Math.max(0, Math.ceil((c - startChainage) / step - 0.5)));
  for (const [from, to] of ranges) texels.fill(255, firstAtOrAfter(from), firstAtOrAfter(to));
  return texels;
}
