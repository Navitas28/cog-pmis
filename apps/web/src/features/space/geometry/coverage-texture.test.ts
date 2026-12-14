import { describe, expect, it } from "vitest";
import { coverageTexture } from "./coverage-texture";

/** The texture as a string, one character a texel: # covered, . not. */
const draw = (t: Uint8Array) => Array.from(t, (x) => (x === 255 ? "#" : x === 0 ? "." : "?")).join("");

describe("coverageTexture", () => {
  it("covers the texels whose chainage centre lies in a range", () => {
    // 10 texels of 100 m over 0+000 to 1+000; centres at 50, 150, ... 950.
    expect(draw(coverageTexture([[0, 300]], 0, 1000, 10))).toBe("###.......");
    // 160 covers no centre before 250; 249 stops before the centre at 250.
    expect(draw(coverageTexture([[160, 249]], 0, 1000, 10))).toBe("..........");
    expect(draw(coverageTexture([[140, 251]], 0, 1000, 10))).toBe(".##.......");
  });

  it("treats a range as from inclusive, to exclusive", () => {
    expect(draw(coverageTexture([[50, 150]], 0, 1000, 10))).toBe("#.........");
  });

  it("merges unsorted and overlapping ranges, as the gap left by a range correction shows", () => {
    // The left lane of the road fixture: 0+000 to 1+800 and 2+100 to 3+000 done, given out of order and overlapping.
    const t = coverageTexture([[2100, 3000], [0, 1000], [500, 1800]], 0, 5000, 50);
    expect(draw(t)).toBe(`${"#".repeat(18)}${".".repeat(3)}${"#".repeat(9)}${".".repeat(20)}`);
  });

  it("measures from the start chainage and clips ranges outside the line", () => {
    expect(draw(coverageTexture([[-500, 10_160], [10_900, 12_000]], 10_000, 11_000, 10))).toBe("##.......#");
  });

  it("gives an empty texture when there is nothing to cover", () => {
    expect(draw(coverageTexture([], 0, 1000, 4))).toBe("....");
    expect(coverageTexture([[0, 10]], 0, 1000, 0)).toHaveLength(0);
    expect(draw(coverageTexture([[0, 10]], 500, 500, 3))).toBe("...");
  });
});
