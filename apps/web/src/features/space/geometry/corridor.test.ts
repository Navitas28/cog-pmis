import { ROAD_PACK, type CrossSection } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { roadModel } from "../fixtures";
import { sweepCorridor, sweepMedian, type Ribbon } from "./corridor";
import { toLocal, type LocalPoint } from "./frame";

/** The road fixture: 7 m carriageway each way, 1.5 m median and shoulders, the pack's five layers (1.04 m in all). */
const section = roadModel.crossSection!;
const alignment = roadModel.alignment!;
const fixtureLine = alignment.geometry.coordinates.map((p) => toLocal(roadModel.origin!, p));
const straight: LocalPoint[] = [
  [0, 0],
  [1000, 0],
];

/** Signed volume of a closed mesh (divergence theorem): positive and true only when it is closed and faces point out. */
function volume({ positions: p, indices }: Ribbon): number {
  let v = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
    v += p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) - p[a + 1]! * (p[b]! * p[c + 2]! - p[b + 2]! * p[c]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!);
  }
  return v / 6;
}

/** Every vertex as { x, y, z, u, v }. */
const vertices = ({ positions: p, uvs }: Ribbon) =>
  Array.from({ length: p.length / 3 }, (_, i) => ({ x: p[i * 3]!, y: p[i * 3 + 1]!, z: p[i * 3 + 2]!, u: uvs[i * 2]!, v: uvs[i * 2 + 1]! }));

/** Triangles of the top face (all corners at the ribbon's top) that face down: the top folded over itself there. */
function flippedTopTriangles({ positions: p, indices }: Ribbon): number {
  let top = -Infinity;
  for (let i = 1; i < p.length; i += 3) top = Math.max(top, p[i]!);
  let flipped = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
    if (![a, b, c].every((i) => Math.abs(p[i + 1]! - top) < 1e-6)) continue;
    // y of (b - a) x (c - a): negative faces down.
    const ny = (p[b + 2]! - p[a + 2]!) * (p[c]! - p[a]!) - (p[b]! - p[a]!) * (p[c + 2]! - p[a + 2]!);
    if (ny < -1e-6) flipped++;
  }
  return flipped;
}

const range = (xs: number[]) => [Math.min(...xs), Math.max(...xs)];

describe("sweepCorridor", () => {
  it("gives one ribbon per layer and lane, layers bottom up in pack order, lhs before rhs", () => {
    const ribbons = sweepCorridor(fixtureLine, alignment.startChainage, alignment.endChainage, section);
    expect(ribbons.map((r) => `${r.layer}:${r.lane}`)).toEqual(ROAD_PACK.layers.flatMap((l) => [`${l.key}:lhs`, `${l.key}:rhs`]));
  });

  it("stacks the layers from the formation at their thickness, scaled by the exaggeration", () => {
    const heights = (exaggeration?: number) =>
      sweepCorridor(straight, 0, 1000, section, { exaggeration })
        .filter((r) => r.lane === "lhs")
        .map((r) => range(vertices(r).map((p) => p.y)).map((y) => Math.round(y * 1000) / 1000));
    expect(heights()).toEqual([
      [0, 0.5],
      [0.5, 0.7],
      [0.7, 0.95],
      [0.95, 1],
      [1, 1.04],
    ]);
    expect(heights(10).at(-1)).toEqual([10, 10.4]);
  });

  it("puts lhs left of the direction of travel and rhs right, from the median edge out over carriageway and shoulder", () => {
    // Travelling east, left is north, which is -z in the scene.
    const [lhs, rhs] = sweepCorridor(straight, 0, 1000, section);
    expect(range(vertices(lhs!).map((p) => p.z))).toEqual([-9.25, -0.75]);
    expect(range(vertices(rhs!).map((p) => p.z))).toEqual([0.75, 9.25]);
    // v runs from the median edge (0) to the outer edge (1); the shoulder starts at 7 / 8.5.
    for (const r of [lhs!, rhs!]) for (const p of vertices(r)) expect(p.v).toBeCloseTo((Math.abs(p.z) - 0.75) / 8.5, 6);
    expect(lhs!.carriagewayV).toBeCloseTo(7 / 8.5, 9);
  });

  it("is a closed box facing outwards: the volume is length x width x thickness", () => {
    const [subgradeLhs, subgradeRhs] = sweepCorridor(straight, 0, 1000, section);
    expect(volume(subgradeLhs!)).toBeCloseTo(1000 * 8.5 * 0.5, 3);
    expect(volume(subgradeRhs!)).toBeCloseTo(1000 * 8.5 * 0.5, 3);
  });

  it("sets u to chainage in proportion along the line, from the start chainage to the end chainage", () => {
    // An L of 300 m east then 400 m north, chained 10+000 to 11+400: 2 m of chainage per metre of line.
    const l: LocalPoint[] = [
      [0, 0],
      [300, 0],
      [300, 400],
    ];
    const [lhs] = sweepCorridor(l, 10_000, 11_400, section);
    const vs = vertices(lhs!);
    expect(range(vs.map((p) => p.u))).toEqual([10_000, 11_400]);
    // Vertices at the bend (x near 300 m, before the climb north) sit at chainage 10+600.
    const atBend = vs.filter((p) => Math.abs(-p.z) < 10 && Math.abs(p.x - 300) < 10);
    expect(atBend.length).toBeGreaterThan(0);
    for (const p of atBend) expect(p.u).toBe(10_600);
    // The L has three distinct points, so only their three chainages occur.
    expect(new Set(vs.map((p) => p.u))).toEqual(new Set([10_000, 10_600, 11_400]));
  });

  it("maps chainage on the 5 km fixture so a texel of the coverage texture lands where the API puts that chainage", () => {
    const [lhs] = sweepCorridor(fixtureLine, alignment.startChainage, alignment.endChainage, section);
    const vs = vertices(lhs!);
    expect(range(vs.map((p) => p.u))).toEqual([0, 5000]);
    // The line is 5 km long, so chainage is metres walked along the centreline: the alignment vertex nearest 2+500 is
    // the local origin (the fixture's origin is the point at chainage 2+500).
    const nearest = vs.reduce((best, p) => (Math.hypot(p.x, p.z) < Math.hypot(best.x, best.z) ? p : best));
    expect(Math.abs(nearest.u - 2500)).toBeLessThan(150);
  });

  it("joins segments with a miter, and clamps it on sharp bends so no corner spikes out", () => {
    // A right-angle bend: the corner of each rail sits at the full miter, its offset x sqrt 2 from the centreline corner.
    const l: LocalPoint[] = [
      [0, 0],
      [300, 0],
      [300, 400],
    ];
    const corner = (r: Ribbon) => range(vertices(r).flatMap((p) => (Math.abs(p.x - 300) < 20 && Math.abs(p.z) < 20 ? [Math.hypot(p.x - 300, p.z)] : [])));
    const [lhs, rhs] = sweepCorridor(l, 0, 700, section);
    for (const r of [lhs!, rhs!]) {
      const [inner, outer] = corner(r);
      expect(inner).toBeCloseTo(0.75 * Math.SQRT2, 3);
      expect(outer).toBeCloseTo(9.25 * Math.SQRT2, 3);
    }
    // Turning left, the lhs corner lies inside the bend (west of the corner, north of the first leg), rhs outside.
    expect(vertices(lhs!).some((p) => p.x < 300 && p.x > 280 && p.z < 0 && p.z > -20)).toBe(true);
    expect(vertices(rhs!).some((p) => p.x > 300 && p.z > 0 && p.z < 20)).toBe(true);

    // A hairpin: 100 m out and straight back. The miter would be hundreds of metres; it is held to twice the offset.
    const hairpin: LocalPoint[] = [
      [0, 0],
      [100, 0],
      [0, 1],
    ];
    for (const r of sweepCorridor(hairpin, 0, 200, section)) for (const p of vertices(r)) expect(Math.hypot(p.x - 100, p.z)).toBeLessThan(110 + 2 * 9.25);
  });

  it("keeps every vertex of the 5 km fixture within the clamped miter of the centreline, and each ribbon a closed solid", () => {
    const ribbons = sweepCorridor(fixtureLine, 0, 5000, section);
    for (const r of ribbons) {
      for (const p of vertices(r)) {
        const off = Math.min(...fixtureLine.map(([x, y]) => Math.hypot(p.x - x, -p.z - y)));
        expect(off).toBeLessThanOrEqual(2 * 9.25 + 1e-3);
      }
    }
    // Volume of the subgrade on both sides: about length x width x thickness (bends add and take a little), less the
    // 100 m spike the line doubles back along at 2+050 to 2+160 (left out, 2 x 100 m of line).
    const lhs = volume(ribbons[0]!);
    const rhs = volume(ribbons[1]!);
    const swept = 5000 - 200;
    expect(Math.abs(lhs + rhs - 2 * swept * 8.5 * 0.5) / (2 * swept * 8.5 * 0.5)).toBeLessThan(0.02);
  });

  it("gives each vertex the centreline point it is offset from, so a view can widen the road about its line", () => {
    const [lhs] = sweepCorridor(straight, 0, 1000, section);
    const { positions: p, centres: c } = lhs!;
    for (let i = 0; i < p.length / 3; i++) {
      expect(c[i * 2]).toBeCloseTo(p[i * 3]!);
      expect(c[i * 2 + 1]).toBeCloseTo(0);
    }
  });

  it("never folds the top over itself on a hairpin tighter than the road is wide", () => {
    // North 100 m, a U-turn of 4 m radius, back south: far tighter than the 9.25 m each lane side spans.
    const turn: LocalPoint[] = Array.from({ length: 13 }, (_, k) => [4 - 4 * Math.cos((Math.PI * k) / 12), 100 + 4 * Math.sin((Math.PI * k) / 12)]);
    const hairpin: LocalPoint[] = [[0, 0], ...turn, [8, 0]];
    for (const ribbon of sweepCorridor(hairpin, 0, 220, section)) expect(flippedTopTriangles(ribbon)).toBe(0);
  });

  it("does not fold the 5 km fixture where its line doubles back near 2+050 either", () => {
    for (const ribbon of sweepCorridor(fixtureLine, alignment.startChainage, alignment.endChainage, section)) expect(flippedTopTriangles(ribbon)).toBe(0);
  });

  it("leaves out a point where the line doubles back on itself, keeping the chainage of the points either side", () => {
    // East 100 m, 50 m back west, then on east 150 m: the tip at 100 m (chainage 100) is left out, the point after it
    // keeps chainage 150.
    const spike: LocalPoint[] = [
      [0, 0],
      [100, 0],
      [50, 1],
      [200, 0],
    ];
    const [lhs] = sweepCorridor(spike, 0, 300, section);
    const vs = vertices(lhs!);
    expect(vs.some((p) => p.u === 100)).toBe(false);
    expect([...new Set(vs.map((p) => Math.round(p.u)))].sort((a, b) => a - b)).toEqual([0, 150, 300]);
  });

  it("skips repeated points and gives nothing for a line without length", () => {
    const repeated: LocalPoint[] = [
      [0, 0],
      [0, 0],
      [500, 0],
      [500, 0],
      [1000, 0],
    ];
    const [lhs] = sweepCorridor(repeated, 0, 1000, section);
    expect(volume(lhs!)).toBeCloseTo(1000 * 8.5 * 0.5, 3);
    expect(vertices(lhs!).every((p) => Number.isFinite(p.x) && Number.isFinite(p.z))).toBe(true);
    expect(sweepCorridor([[5, 5]], 0, 1000, section)).toEqual([]);
    expect(sweepCorridor([[5, 5], [5, 5]], 0, 1000, section)).toEqual([]);
  });

  it("sweeps a 40 km line of 8 000 vertices quickly", () => {
    const long: LocalPoint[] = Array.from({ length: 8000 }, (_, i) => [i * 5, Math.sin(i / 40) * 200]);
    const t0 = performance.now();
    const ribbons = sweepCorridor(long, 0, 40_000, section);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(ribbons).toHaveLength(10);
    expect(vertices(ribbons[9]!).at(-1)!.u).toBe(40_000);
  });
});

describe("sweepMedian", () => {
  const thickness = section.layers.reduce((s, l) => s + l.thicknessM, 0);

  it("is a neutral solid strip between the lanes, the full height of the layer stack", () => {
    const median = sweepMedian(straight, 0, 1000, section, { exaggeration: 2 })!;
    const vs = vertices(median);
    expect(range(vs.map((p) => p.z))).toEqual([-0.75, 0.75]);
    expect(range(vs.map((p) => p.y))[1]).toBeCloseTo(2 * thickness, 6);
    expect(volume(median)).toBeCloseTo(1000 * 1.5 * 2 * thickness, 2);
  });

  it("is null for an undivided road", () => {
    const undivided: CrossSection = { ...section, medianWidthM: 0 };
    expect(sweepMedian(straight, 0, 1000, undivided)).toBeNull();
  });
});
