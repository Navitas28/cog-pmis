import { describe, expect, it } from "vitest";
import type { LocalPoint } from "./frame";
import { excavation, offsetRing } from "./pit";
import type { LevelPrism } from "./massing";

const square: LocalPoint[] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];

describe("offsetRing", () => {
  it("grows a ring outward by the margin on every side, whichever way it winds", () => {
    const grown = [
      [-2, -2],
      [12, -2],
      [12, 12],
      [-2, 12],
    ];
    expect(offsetRing(square, 2).map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual(grown);
    expect(offsetRing([...square].reverse(), 2).map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual([...grown].reverse());
  });

  it("drops a closing point that repeats the first", () => {
    expect(offsetRing([...square, [0, 0]], 1)).toHaveLength(4);
  });
});

describe("excavation", () => {
  const level = (columnId: string, baseM: number, topM: number): LevelPrism => ({ nodeId: `${columnId}${baseM}`, columnId, ring: square, baseM, topM });

  it("digs one pit per column with levels below ground, to under its lowest level, wider the deeper it goes", () => {
    const pits = excavation([level("a", -6.6, -3.3), level("a", -3.3, 0), level("a", 0, 3.6), level("b", 0, 3.6)]);
    expect(pits).toHaveLength(1);
    expect(pits[0]!.columnId).toBe("a");
    expect(pits[0]!.floorM).toBeCloseTo(-6.75);
    // The rim stands back from the footprint by most of the depth, so a three-quarter view sees into the pit.
    expect(pits[0]!.rim[0]![0]).toBeCloseTo(-pits[0]!.marginM);
    expect(pits[0]!.marginM).toBeGreaterThan(5);
  });

  it("digs nothing for a building with no level below ground", () => {
    expect(excavation([level("a", 0, 3.6)])).toEqual([]);
  });
});
