import { BUILDING_PACK, INVALID_FOOTPRINT, ROAD_PACK, type SpaceModel, type SpaceNode } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { buildingModel, roadModel } from "../fixtures";
import {
  buildingAnswersFor,
  columnsOf,
  crossSectionAnswersFor,
  defaultGroundLevel,
  footprintRefused,
  levelsOf,
  levelStack,
  toBuildingInput,
  toCrossSectionInput,
  sectionTotals,
} from "./answers";

const TOWER_ID = buildingModel.nodes.find((n) => n.nodeType === "tower")!.id;
const level = (id: string, name: string, sort: number): SpaceNode => ({
  id,
  parentId: TOWER_ID,
  nodeType: "floor",
  code: id,
  name,
  depth: 3,
  sort,
  fromChainage: null,
  toChainage: null,
  side: null,
  shape: null,
  resolvedFootprint: null,
});
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const square = {
  type: "Polygon" as const,
  coordinates: [
    [
      [77.748006123456, 12.970309],
      [77.748374, 12.970309],
      [77.748374, 12.970471],
      [77.748006123456, 12.970309],
    ] as [number, number][],
  ],
};

const WORDS = { level: "Floor", footprint: "Footprint" };

describe("building answers", () => {
  it("the ground level is the first level whose name holds the pack's ground word, whatever its case", () => {
    const levels = [level(uuid(1), "Basement 2", 0), level(uuid(2), "Basement 1", 1), level(uuid(3), "UPPER GROUND", 2), level(uuid(4), "Ground floor", 3)];
    expect(defaultGroundLevel(levels, "Ground")).toBe(uuid(3));
  });

  it("a level named exactly for the ground wins over one that only holds the word", () => {
    const levels = [level(uuid(1), "Upper ground", 0), level(uuid(2), " ground ", 1), level(uuid(3), "Ground floor", 2)];
    expect(defaultGroundLevel(levels, "Ground")).toBe(uuid(2));
  });

  it("the word as a whole word wins over the word inside another one", () => {
    const levels = [level(uuid(1), "Underground parking", 0), level(uuid(2), "Ground floor", 1), level(uuid(3), "Floor 1", 2)];
    expect(defaultGroundLevel(levels, "Ground")).toBe(uuid(2));
    expect(defaultGroundLevel([level(uuid(1), "Underground parking", 0), level(uuid(2), "Floor 1", 1)], "Ground")).toBe(uuid(1));
  });

  it("a save refused for its footprint is told by the error code or a footprint issue, never by the message", () => {
    expect(footprintRefused(400, { message: "Anything at all", code: INVALID_FOOTPRINT })).toBe(true);
    expect(footprintRefused(400, { message: "Invalid input", issues: [{ path: "footprint.coordinates.0", message: "A ring closes" }] })).toBe(true);
    expect(footprintRefused(400, { message: "The footprint word in a message", issues: [{ path: "groundLevelHeightM", message: "Too tall" }] })).toBe(false);
    expect(footprintRefused(409, { code: INVALID_FOOTPRINT })).toBe(false);
    expect(footprintRefused(400, null)).toBe(false);
  });

  it("without a level named for the ground, the first level is the ground level", () => {
    expect(defaultGroundLevel([level(uuid(1), "Level 0", 0), level(uuid(2), "Level 1", 1)], "Ground")).toBe(uuid(1));
    expect(defaultGroundLevel([], "Ground")).toBeNull();
  });

  it("columns and their levels come from the pack's space config, levels in sort order", () => {
    expect(columnsOf(buildingModel).map((n) => n.name)).toEqual(["Tower 1"]);
    const shuffled: SpaceModel = { ...buildingModel, nodes: [...buildingModel.nodes].reverse() };
    expect(levelsOf(shuffled, TOWER_ID).map((n) => n.name).slice(0, 3)).toEqual(["Basement", "Ground floor", "Floor 1"]);
  });

  it("a fresh column starts with no footprint, the default ground level and default heights", () => {
    const fresh: SpaceModel = { ...buildingModel, nodes: buildingModel.nodes.map((n) => ({ ...n, shape: null, resolvedFootprint: null })) };
    const a = buildingAnswersFor(fresh, TOWER_ID);
    expect(a.footprint).toBeNull();
    expect(a.groundLevelNodeId).toBe(levelsOf(fresh, TOWER_ID).find((n) => n.name === "Ground floor")!.id);
    expect(a).toMatchObject({ groundLevelHeightM: "3.6", typicalLevelHeightM: "3", belowGroundLevelHeightM: "3.3" });
  });

  it("a column shaped before starts from its footprint and the heights its levels were given", () => {
    const shaped: SpaceModel = {
      ...buildingModel,
      nodes: buildingModel.nodes.map((n) =>
        n.nodeType !== "floor" || !n.shape ? n : { ...n, shape: { ...n.shape, heightM: n.name === "Basement" ? 4 : n.name === "Ground floor" ? 4.5 : 3.15 } },
      ),
    };
    const a = buildingAnswersFor(shaped, TOWER_ID);
    expect(a.footprint?.coordinates[0]).toHaveLength(5);
    expect(a).toMatchObject({ groundLevelHeightM: "4.5", typicalLevelHeightM: "3.15", belowGroundLevelHeightM: "4" });
    expect(a.groundLevelNodeId).toBe(levelsOf(shaped, TOWER_ID)[1]!.id);
  });

  it("answers become the building input: heights to the millimetre, a comma read as a decimal point, positions to 7 decimals", () => {
    const r = toBuildingInput({ footprint: square, groundLevelNodeId: uuid(3), groundLevelHeightM: "3,6", typicalLevelHeightM: " 3.0004 ", belowGroundLevelHeightM: "3.3" }, WORDS);
    expect(r).toEqual({
      ok: true,
      input: {
        footprint: { type: "Polygon", coordinates: [[[77.7480061, 12.970309], [77.748374, 12.970309], [77.748374, 12.970471], [77.7480061, 12.970309]]] },
        groundLevelNodeId: uuid(3),
        groundLevelHeightM: 3.6,
        typicalLevelHeightM: 3,
        belowGroundLevelHeightM: 3.3,
      },
    });
  });

  it("each missing or out-of-range answer gets its own message", () => {
    const r = toBuildingInput({ footprint: null, groundLevelNodeId: null, groundLevelHeightM: "", typicalLevelHeightM: "12", belowGroundLevelHeightM: "abc" }, WORDS);
    expect(r).toEqual({
      ok: false,
      errors: {
        footprint: "Draw the footprint on the map",
        groundLevelNodeId: "Pick the floor at ground level",
        groundLevelHeightM: "Enter a height in metres",
        typicalLevelHeightM: "Between 2 and 10 m",
        belowGroundLevelHeightM: "Enter a height in metres",
      },
    });
  });

  it("levels before the ground level stack down below ground, the rest stack up from it", () => {
    const levels = [level(uuid(1), "Basement 2", 0), level(uuid(2), "Basement 1", 1), level(uuid(3), "Ground", 2), level(uuid(4), "First", 3), level(uuid(5), "Second", 4)];
    const stack = levelStack(levels, uuid(3), { groundLevelHeightM: 3.6, typicalLevelHeightM: 3, belowGroundLevelHeightM: 3.3 });
    expect(stack.map((l) => [l.name, l.baseElevationM, l.heightM])).toEqual([
      ["Basement 2", -6.6, 3.3],
      ["Basement 1", -3.3, 3.3],
      ["Ground", 0, 3.6],
      ["First", 3.6, 3],
      ["Second", 6.6, 3],
    ]);
  });

  it("an imported level keeps its shape and the generated ones sit flush against it", () => {
    const imported = { ...level(uuid(4), "First", 3), shape: { source: "dxf" as const, footprint: null, baseElevationM: 4, heightM: 5 } };
    const levels = [level(uuid(3), "Ground", 2), imported, level(uuid(5), "Second", 4)];
    const stack = levelStack(levels, uuid(3), { groundLevelHeightM: 3.6, typicalLevelHeightM: 3, belowGroundLevelHeightM: 3.3 });
    expect(stack.map((l) => [l.baseElevationM, l.heightM, l.imported])).toEqual([
      [0, 3.6, false],
      [4, 5, true],
      [9, 3, false],
    ]);
  });
});

describe("cross-section answers", () => {
  it("a road without a cross-section starts from the pack: every layer, its default thickness in millimetres", () => {
    const a = crossSectionAnswersFor({ ...roadModel, crossSection: null }, ROAD_PACK);
    expect(a.layers).toEqual([
      { layer: "subgrade", included: true, thicknessMm: "500" },
      { layer: "gsb", included: true, thicknessMm: "200" },
      { layer: "wmm", included: true, thicknessMm: "250" },
      { layer: "dbm", included: true, thicknessMm: "50" },
      { layer: "bc", included: true, thicknessMm: "40" },
    ]);
    expect(a).toMatchObject({ carriagewayWidthM: "3.5", medianWidthM: "0", shoulderWidthM: "1.5" });
  });

  it("a saved cross-section is edited as it is, layers it left out shown off with the pack default", () => {
    const a = crossSectionAnswersFor(
      {
        ...roadModel,
        crossSection: { carriagewayWidthM: 7, medianWidthM: 1.2, shoulderWidthM: 2, layers: [{ layer: "gsb", thicknessM: 0.15 }, { layer: "bc", thicknessM: 0.03 }] },
      },
      ROAD_PACK,
    );
    expect(a).toMatchObject({ carriagewayWidthM: "7", medianWidthM: "1.2", shoulderWidthM: "2" });
    expect(a.layers.map((l) => [l.layer, l.included, l.thicknessMm])).toEqual([
      ["subgrade", false, "500"],
      ["gsb", true, "150"],
      ["wmm", false, "250"],
      ["dbm", false, "50"],
      ["bc", true, "30"],
    ]);
  });

  it("answers become the cross-section input: included layers bottom up in pack order, millimetres to metres", () => {
    const r = toCrossSectionInput({
      carriagewayWidthM: "7.0",
      medianWidthM: "1,5",
      shoulderWidthM: "0",
      layers: [
        { layer: "subgrade", included: true, thicknessMm: "500" },
        { layer: "gsb", included: false, thicknessMm: "" },
        { layer: "bc", included: true, thicknessMm: "40" },
      ],
    });
    expect(r).toEqual({
      ok: true,
      input: { carriagewayWidthM: 7, medianWidthM: 1.5, shoulderWidthM: 0, layers: [{ layer: "subgrade", thicknessM: 0.5 }, { layer: "bc", thicknessM: 0.04 }] },
    });
  });

  it("each wrong answer gets its own message, a layer's under its key", () => {
    const r = toCrossSectionInput({
      carriagewayWidthM: "0",
      medianWidthM: "-1",
      shoulderWidthM: "25",
      layers: [{ layer: "gsb", included: true, thicknessMm: "6000" }, { layer: "bc", included: true, thicknessMm: "" }],
    });
    expect(r).toEqual({
      ok: false,
      errors: {
        carriagewayWidthM: "More than 0 and at most 50 m",
        medianWidthM: "Between 0 and 50 m",
        shoulderWidthM: "Between 0 and 20 m",
        "layer:gsb": "More than 0 and at most 5000 mm",
        "layer:bc": "Enter a thickness in millimetres",
      },
    });
    expect(toCrossSectionInput({ carriagewayWidthM: "3.5", medianWidthM: "0", shoulderWidthM: "1", layers: [{ layer: "gsb", included: false, thicknessMm: "200" }] })).toEqual({
      ok: false,
      errors: { layers: "Keep at least one layer" },
    });
  });

  it("totals: the full width across both sides and the depth of the layers", () => {
    expect(sectionTotals({ carriagewayWidthM: 7, medianWidthM: 1.5, shoulderWidthM: 1.5, layers: [{ layer: "gsb", thicknessM: 0.2 }, { layer: "bc", thicknessM: 0.04 }] })).toEqual({
      fullWidthM: 18.5,
      depthM: 0.24,
    });
  });

  it("only a stack pack has columns", () => {
    expect(columnsOf(roadModel)).toEqual([]);
    expect(BUILDING_PACK.space.kind).toBe("stack");
  });
});
