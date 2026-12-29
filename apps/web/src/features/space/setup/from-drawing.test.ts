import { describe, expect, it } from "vitest";
import { boxOf, boxTrace, traceBlock } from "./from-drawing";

describe("tracing a building on a drawing", () => {
  it("makes a box from two corners clicked in any order", () => {
    expect(boxOf([5000, 1000], [1000, 4000])).toEqual([1000, 1000, 5000, 4000]);
  });

  it("falls back to the box when there is nothing to trace", () => {
    const box = boxOf([0, 0], [20000, 30000]);
    expect(traceBlock([], new Set(), box, 0.001)).toEqual(boxTrace(box, 0.001));
    expect(boxTrace(box, 0.001).areaM2).toBe(600);
  });
});
