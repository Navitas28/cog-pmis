import { BUILDING_PACK, ROAD_PACK, type SpaceNode, type SpacePolygon } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { buildingModel, roadModel } from "../fixtures";
import type { LocalPoint } from "./frame";
import { buildMassing } from "./massing";

const origin = buildingModel.origin!;
const tower = buildingModel.nodes.find((n) => n.nodeType === "tower")!;
const floors = buildingModel.nodes.filter((n) => n.nodeType === "floor");

/** Twice the signed area of a ring: positive when counter-clockwise. */
const signedArea2 = (ring: LocalPoint[]) => ring.reduce((s, [x, y], i) => s + x * ring[(i + 1) % ring.length]![1] - ring[(i + 1) % ring.length]![0] * y, 0);

describe("buildMassing", () => {
  it("gives one prism per floor of the seeded tower, basement below ground, bottom up", () => {
    const prisms = buildMassing(buildingModel.nodes, BUILDING_PACK.space, origin);
    expect(prisms.map((p) => [p.nodeId, p.columnId, p.baseM, p.topM])).toEqual([
      [floors[0]!.id, tower.id, -3.3, 0],
      [floors[1]!.id, tower.id, 0, 3.6],
      [floors[2]!.id, tower.id, 3.6, 6.6],
      ...floors.slice(3).map((f, i) => [f.id, tower.id, 6.6 + i * 3, expect.closeTo(9.6 + i * 3, 9)]),
    ]);
    expect(prisms.at(-1)!.topM).toBeCloseTo(30.6, 9);
  });

  it("takes the tower footprint in local metres, counter-clockwise, without repeating the first corner", () => {
    const [prism] = buildMassing(buildingModel.nodes, BUILDING_PACK.space, origin);
    expect(prism!.ring).toHaveLength(4);
    expect(signedArea2(prism!.ring) / 2).toBeCloseTo(39.92 * 17.92, -1);
    const xs = prism!.ring.map(([x]) => x);
    const ys = prism!.ring.map(([, y]) => y);
    // The footprint sits on the origin (the site centre), about 40 m by 18 m.
    expect(Math.min(...xs)).toBeCloseTo(-20, 0);
    expect(Math.max(...xs)).toBeCloseTo(20, 0);
    expect(Math.min(...ys)).toBeCloseTo(-9, 0);
    expect(Math.max(...ys)).toBeCloseTo(9, 0);
  });

  it("turns a clockwise footprint counter-clockwise", () => {
    const cw: SpacePolygon = { type: "Polygon", coordinates: [[...tower.resolvedFootprint!.coordinates[0]!].reverse()] };
    const nodes = buildingModel.nodes.map((n): SpaceNode => (n.nodeType === "floor" ? { ...n, resolvedFootprint: cw } : n));
    for (const prism of buildMassing(nodes, BUILDING_PACK.space, origin)) {
      expect(prism.ring).toHaveLength(4);
      expect(signedArea2(prism.ring)).toBeGreaterThan(0);
    }
  });

  it("skips levels without a height, an elevation or a footprint", () => {
    const nodes = buildingModel.nodes.map((n): SpaceNode => {
      if (n.id === floors[0]!.id) return { ...n, shape: null };
      if (n.id === floors[1]!.id) return { ...n, shape: { ...n.shape!, heightM: null } };
      if (n.id === floors[2]!.id) return { ...n, resolvedFootprint: null };
      return n;
    });
    const prisms = buildMassing(nodes, BUILDING_PACK.space, origin);
    expect(prisms.map((p) => p.nodeId)).toEqual(floors.slice(3).map((f) => f.id));
  });

  it("groups by column in tree order, then by base, whatever order the levels come in", () => {
    const tower2 = { ...tower, id: "00000000-0000-4000-8000-000000009000", code: "B1-T2", name: "Tower 2", sort: 2 };
    const t2Floors = floors.slice(0, 3).map((f, i) => ({ ...f, id: `00000000-0000-4000-8000-00000000910${i}`, parentId: tower2.id }));
    const nodes = [...buildingModel.nodes.slice(0, 3), tower2, ...[...t2Floors].reverse(), ...[...floors].reverse()];
    const prisms = buildMassing(nodes, BUILDING_PACK.space, origin);
    expect(prisms.map((p) => p.nodeId)).toEqual([...floors.map((f) => f.id), ...t2Floors.map((f) => f.id)]);
    expect(prisms.slice(-3).every((p) => p.columnId === tower2.id)).toBe(true);
  });

  it("finds the column above levels nested deeper, and skips levels outside any column", () => {
    const wing = { ...floors[0]!, id: "00000000-0000-4000-8000-000000009200", nodeType: "wing", parentId: tower.id, shape: null };
    const nested = { ...floors[1]!, parentId: wing.id };
    const loose = { ...floors[2]!, parentId: buildingModel.nodes[1]!.id };
    const prisms = buildMassing([...buildingModel.nodes.slice(0, 3), wing, nested, loose], BUILDING_PACK.space, origin);
    expect(prisms.map((p) => [p.nodeId, p.columnId])).toEqual([[nested.id, tower.id]]);
  });

  it("is empty for a corridor pack", () => {
    expect(buildMassing(roadModel.nodes, ROAD_PACK.space, roadModel.origin!)).toEqual([]);
  });
});
