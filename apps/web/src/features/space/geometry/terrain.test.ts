import { describe, expect, it } from "vitest";
import { decodeTerrarium } from "./terrain";

const tile = (...texels: [number, number, number][]) => new Uint8ClampedArray(texels.flatMap(([r, g, b]) => [r, g, b, 255]));

describe("decodeTerrarium", () => {
  it("decodes sea level, a hill, a fraction of a metre and a depth, texel by texel from the top left", () => {
    // 0 m = 32768 = 128 * 256; 920.5 m (Bengaluru) = 33688.5 = 131 * 256 + 152 + 128 / 256; -10 m = 32758 = 127 * 256 + 246.
    const heights = decodeTerrarium(tile([128, 0, 0], [131, 152, 128], [127, 246, 0], [0, 0, 0]), 2, 2);
    expect(Array.from(heights)).toEqual([0, 920.5, -10, -32768]);
  });

  it("gives one height per texel and ignores alpha", () => {
    const rgba = new Uint8ClampedArray([128, 1, 0, 0, 128, 2, 0, 17, 128, 3, 0, 255]);
    expect(Array.from(decodeTerrarium(rgba, 3, 1))).toEqual([1, 2, 3]);
  });
});
