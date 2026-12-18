import { describe, expect, it } from "vitest";
import { denseAreas, unionBox, arcPoints, boxOf, bulgePoints, pointInRing, ringArea, robustBox } from "./cad-geometry.js";

const near = (a: number, b: number, d = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(d);

describe("bulgePoints", () => {
  it("a quarter turn anticlockwise from (1,0) to (0,1) stays on the unit circle", () => {
    const pts = bulgePoints(1, 0, 0, 1, Math.tan(Math.PI / 8));
    for (let i = 0; i < pts.length; i += 2) near(Math.hypot(pts[i]!, pts[i + 1]!), 1);
    near(pts[pts.length - 2]!, 0);
    near(pts[pts.length - 1]!, 1);
  });
  it("a negative bulge bends the other way", () => {
    const ccw = bulgePoints(0, 0, 2, 0, 1);
    const cw = bulgePoints(0, 0, 2, 0, -1);
    expect(Math.min(...ccw.filter((_, i) => i % 2 === 1))).toBeLessThan(0);
    expect(Math.max(...cw.filter((_, i) => i % 2 === 1))).toBeGreaterThan(0);
  });
  it("a bulge of 1 is a half circle through (1, -1)", () => {
    const pts = bulgePoints(0, 0, 2, 0, 1);
    const lowest = Math.min(...pts.filter((_, i) => i % 2 === 1));
    near(lowest, -1, 0.01);
  });
  it("no bulge is a straight segment", () => {
    expect(bulgePoints(0, 0, 3, 4, 0)).toEqual([3, 4]);
  });
});

describe("arcPoints", () => {
  it("covers the span and stays on the circle", () => {
    const pts = arcPoints(10, 10, 5, 0, Math.PI);
    near(pts[0]!, 15);
    near(pts[pts.length - 2]!, 5);
    for (let i = 0; i < pts.length; i += 2) near(Math.hypot(pts[i]! - 10, pts[i + 1]! - 10), 5);
  });
  it("an arc that wraps past 360 degrees still goes anticlockwise", () => {
    const pts = arcPoints(0, 0, 1, (350 * Math.PI) / 180, (10 * Math.PI) / 180);
    expect(pts.length / 2).toBeGreaterThan(2);
    near(pts[0]!, Math.cos((350 * Math.PI) / 180));
  });
});

describe("rings", () => {
  const sq = [0, 0, 4, 0, 4, 4, 0, 4];
  it("area is signed by direction", () => {
    near(ringArea(sq), 16);
    near(ringArea([...sq].reverse().flatMap((_, i, a) => (i % 2 ? [] : [a[i + 1]!, a[i]!]))), -16);
  });
  it("finds points inside and outside", () => {
    expect(pointInRing(2, 2, sq)).toBe(true);
    expect(pointInRing(5, 2, sq)).toBe(false);
  });
});

describe("robustBox", () => {
  it("is null for no points", () => expect(robustBox([])).toBeNull());
  it("ignores a few stray far-away points", () => {
    const pts: number[] = [];
    for (let i = 0; i < 1000; i++) pts.push(100 + (i % 50), 200 + Math.floor(i / 50));
    pts.push(0, 0, 1e7, 1e7); // two strays among 1002 points
    const box = robustBox(pts)!;
    const all = boxOf(pts)!;
    expect(all[2]).toBe(1e7);
    expect(box[2]).toBeLessThan(200);
    expect(box[0]).toBeGreaterThan(50);
  });
  it("gives a single point some size", () => {
    const b = robustBox([5, 5])!;
    expect(b[2] - b[0]).toBeGreaterThan(0);
  });
});

describe("denseAreas", () => {
  const cluster = (cx: number, cy: number, n: number) => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) out.push(cx + (i % 20), cy + Math.floor(i / 20) % 20);
    return out;
  };
  it("finds separate plans far apart, biggest first, and drops strays", () => {
    const pts = [...cluster(0, 0, 600), ...cluster(1_000_000, 0, 300), 5e7, 5e7, -9e6, 9e6];
    const areas = denseAreas(pts);
    expect(areas).toHaveLength(2);
    expect(areas[0]![2]).toBeLessThan(100);
    expect(areas[1]![0]).toBeGreaterThan(900_000);
    expect(unionBox(areas)![2]).toBeLessThan(1_100_000);
  });
  it("is empty for no points and one box for a handful", () => {
    expect(denseAreas([])).toEqual([]);
    expect(denseAreas([1, 1, 2, 2])).toHaveLength(1);
  });
});
