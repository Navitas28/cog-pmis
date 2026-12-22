import { describe, expect, it } from "vitest";
import type { LayerBatch } from "@/features/cad/drawing/build";
import { boxProblems, proposeBoxes } from "./propose-boxes";

/** Two 20 m buildings, 10 m apart, drawn in millimetres as walls every 2 m, and a lone fence line. */
const walls = (x0: number) => {
  const out: number[] = [];
  for (let d = 0; d <= 20_000; d += 2000) out.push(x0 + d, 0, x0 + d, 20_000, x0, d, x0 + 20_000, d);
  return out;
};
const batches = [{ layer: 0, linePositions: new Float32Array([...walls(0), ...walls(30_000), 0, -20_000, 50_000, -20_000]) }] as unknown as LayerBatch[];
const names = [
  { id: "a", name: "Block A" },
  { id: "b", name: "Block B" },
];
const texts = [
  { s: "BLOCK A", x: 10_000, y: -4000 },
  { s: "Block-B", x: 40_000, y: -4000 },
];

describe("proposeBoxes", () => {
  it("boxes each named building and leaves thin lines out", () => {
    const boxes = proposeBoxes(batches, new Set([0]), texts, names, 0.001);
    for (const [id, x0] of [["a", 0], ["b", 30_000]] as const) {
      const [l, b, r, t] = boxes[id]!;
      expect(Math.abs(l - x0)).toBeLessThan(2000);
      expect(Math.abs(r - x0 - 20_000)).toBeLessThan(2000);
      expect(b).toBeGreaterThan(-3000);
      expect(t).toBeLessThan(22_000);
    }
  });

  it("proposes nothing for a name written in two places", () => {
    const twice = [...texts, { s: "BLOCK A", x: 90_000, y: 0 }];
    expect(Object.keys(proposeBoxes(batches, new Set([0]), twice, names, 0.001))).toEqual(["b"]);
  });
});

describe("boxProblems", () => {
  it("says when a box holds another name or covers another box", () => {
    const whole = { box: [0, -5000, 50_000, 20_000] as [number, number, number, number], texts };
    const problems = boxProblems({ a: whole, b: whole }, names);
    expect(problems.a).toEqual({ holds: ["Block B"], overlaps: ["Block B"] });
  });

  it("blames the box that swallowed the others, not them", () => {
    const whole = { box: [0, -5000, 50_000, 20_000] as [number, number, number, number], texts };
    const own = { box: [30_000, 0, 50_000, 20_000] as [number, number, number, number], texts: [] };
    expect(Object.keys(boxProblems({ a: whole, b: own }, names))).toEqual(["a"]);
  });

  it("says nothing for neighbours that only touch", () => {
    expect(boxProblems({ a: { box: [0, 0, 21, 20], texts: [] }, b: { box: [19, 0, 40, 20], texts: [] } }, names)).toEqual({});
  });
});
