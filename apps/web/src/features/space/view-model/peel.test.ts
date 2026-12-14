import { describe, expect, it } from "vitest";
import { peelOffsets } from "./peel";

const LAYERS = ["subgrade", "gsb", "wmm", "dbm", "bc"];

describe("peelOffsets", () => {
  it("keeps every layer in place when not peeled", () => {
    expect([...peelOffsets(LAYERS, 0, 3).values()]).toEqual([0, 0, 0, 0, 0]);
  });

  it("floats each layer a gap above the one below when fully peeled, the bottom one staying put", () => {
    expect(Object.fromEntries(peelOffsets(LAYERS, 1, 3))).toEqual({ subgrade: 0, gsb: 3, wmm: 6, dbm: 9, bc: 12 });
  });

  it("eases in and out: a quarter of the way lifts less than a quarter, half way lifts half", () => {
    // smoothstep(0.25) = 0.15625, smoothstep(0.5) = 0.5
    expect(peelOffsets(LAYERS, 0.25, 4).get("gsb")).toBeCloseTo(0.625);
    expect(peelOffsets(LAYERS, 0.5, 4).get("wmm")).toBeCloseTo(4);
  });

  it("holds a factor outside 0-1 to the ends", () => {
    expect(peelOffsets(LAYERS, 1.7, 2).get("bc")).toBe(8);
    expect(peelOffsets(LAYERS, -1, 2).get("bc")).toBe(0);
  });

  it("follows the layers it is given, so a hidden layer leaves no empty gap", () => {
    expect(Object.fromEntries(peelOffsets(["subgrade", "wmm", "bc"], 1, 3))).toEqual({ subgrade: 0, wmm: 3, bc: 6 });
  });
});
