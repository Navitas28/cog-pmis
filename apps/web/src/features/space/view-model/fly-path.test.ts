import { describe, expect, it } from "vitest";
import type { LocalPoint } from "../geometry/frame";
import { flyPath } from "./fly-path";

/** 1 km east, then 1 km north. */
const ELBOW: LocalPoint[] = [
  [0, 0],
  [1000, 0],
  [1000, 1000],
];
const STRAIGHT: LocalPoint[] = [
  [0, 0],
  [2000, 0],
];

describe("flyPath", () => {
  it("takes the length of the road over the speed", () => {
    expect(flyPath(ELBOW, 100).durationS).toBeCloseTo(20);
  });

  it("looks ahead down the road from above and behind the point it has reached", () => {
    const { position, target } = flyPath(STRAIGHT, 100).at(5);
    // 500 m in, going east: the camera trails west of 500 m and the target leads east of it, both over the line (z = 0).
    expect(position[0]).toBeLessThan(500);
    expect(target[0]).toBeGreaterThan(500);
    expect(position[2]).toBeCloseTo(0);
    expect(target[2]).toBeCloseTo(0);
    expect(position[1]).toBeGreaterThan(target[1] + 10);
  });

  it("holds the pose at the ends outside the flight", () => {
    const path = flyPath(STRAIGHT, 100);
    expect(path.at(-3)).toEqual(path.at(0));
    expect(path.at(99)).toEqual(path.at(20));
  });

  it("turns smoothly through a bend instead of snapping round it", () => {
    const path = flyPath(ELBOW, 100);
    const heading = (t: number) => {
      const { position: p, target: q } = path.at(t);
      return Math.atan2(-(q[2] - p[2]), q[0] - p[0]);
    };
    // At the corner the camera looks between east (0) and north (pi / 2).
    expect(heading(10)).toBeGreaterThan(0.2);
    expect(heading(10)).toBeLessThan(Math.PI / 2 - 0.2);
    // A tenth of a second never turns it by more than 6 degrees of the right angle (snapping would turn it all at once).
    for (let t = 0; t < 20; t += 0.1) expect(Math.abs(heading(t + 0.1) - heading(t))).toBeLessThan(0.1);
  });

  it("rides on the ground it is given, in scene axes (north is -z)", () => {
    const { position, target } = flyPath(ELBOW, 100, { groundAt: () => 50 }).at(15);
    expect(target[1]).toBeCloseTo(50);
    expect(target[2]).toBeLessThan(-500);
    expect(position[1]).toBeGreaterThan(60);
  });
});
