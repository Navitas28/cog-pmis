import { describe, expect, it } from "vitest";
import type { LevelPrism } from "../geometry/massing";
import { explodeOffsets } from "./explode";

const ring: LevelPrism["ring"] = [
  [0, 0],
  [10, 0],
  [10, 10],
  [0, 10],
];
const level = (nodeId: string, baseM: number, topM: number, columnId = "t1"): LevelPrism => ({ nodeId, columnId, ring, baseM, topM });
// Given out of order: a basement, the ground floor (4 m) and two typical floors (3 m); median height 3 m.
const tower = [level("f2", 7, 10), level("b", -3, 0), level("f1", 4, 7), level("g", 0, 4)];

describe("explodeOffsets", () => {
  it("lifts nothing at factor 0", () => {
    expect([...explodeOffsets(tower, 0).values()]).toEqual([0, 0, 0, 0]);
  });

  it("at factor 1 the lowest level stays and each one above sits a gap of 0.75 of a typical level higher", () => {
    const o = explodeOffsets(tower, 1);
    expect(o.get("b")).toBe(0);
    expect(o.get("g")).toBeCloseTo(2.25);
    expect(o.get("f1")).toBeCloseTo(4.5);
    expect(o.get("f2")).toBeCloseTo(6.75);
  });

  it("moves smoothly in between, and clamps outside 0..1", () => {
    expect(explodeOffsets(tower, 0.5).get("f2")).toBeCloseTo(3.375);
    expect(explodeOffsets(tower, 2).get("f2")).toBeCloseTo(6.75);
    expect(explodeOffsets(tower, -1).get("f2")).toBe(0);
  });

  it("explodes each column on its own", () => {
    const o = explodeOffsets([...tower, level("x0", 0, 5, "t2"), level("x1", 5, 10, "t2")], 1);
    expect(o.get("x0")).toBe(0);
    expect(o.get("x1")).toBeCloseTo(3.75);
    expect(o.get("f2")).toBeCloseTo(6.75);
  });
});
