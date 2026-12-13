import { BUILDING_PACK, parseScheduleDocument, ROAD_PACK } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { classifyOutline, toImportTables } from "./classify";
import { EXCAVATION, msProjectDocument, reducedSample } from "./classify.fixtures";

const classify = (doc: ReturnType<typeof msProjectDocument>, overrides = {}) => classifyOutline({ project: doc.projects[0]!, pack: BUILDING_PACK, overrides });

describe("classifyOutline", () => {
  it("reads trade > BOQ item > tower > sub-item as group, item, location and sub-item", () => {
    const result = classify(msProjectDocument(EXCAVATION));
    expect(result.levels.map((l) => [l.level, l.role])).toEqual([
      [1, "boq_group"],
      [2, "boq_item"],
      [3, "location"],
      [4, "sub_item"],
    ]);
    expect(result.locations.map((l) => [l.code, l.name, l.nodeType, l.parentCode])).toEqual([
      ["S1", "MPP as per BoQ", "site", null],
      ["B1", "Building", "building", "S1"],
      ["TA", "Tower A", "tower", "B1"],
      ["TB", "Tower B", "tower", "B1"],
      ["TC", "Tower C", "tower", "B1"],
      ["TD", "Tower D", "tower", "B1"],
      ["TE", "Tower E", "tower", "B1"],
    ]);
    expect(result.boqItems.map((b) => [b.code, b.name, b.parentCode])).toEqual([
      ["1", "Excavation", null],
      ["1.1", "Earthwork excavation in all kinds of soil", "1"],
      ["1.1.1", "Excavation 0 to 1.5 m depth", "1.1"],
      ["1.1.2", "Excavation 1.5 to 3 m depth", "1.1"],
    ]);
    const byWbs = new Map(result.activities.map((a) => [a.outlineNumber, a]));
    expect(result.activities).toHaveLength(EXCAVATION.length);
    expect(byWbs.get("1.1.2.2")).toMatchObject({ name: "Excavation 1.5 to 3 m depth", location: "TB", boqItems: ["1.1.2"] });
    expect(byWbs.get("1.1.2")).toMatchObject({ summary: true, location: null, boqItems: [] });
  });

  it("places floors named in task names under the building, keeping typos as written and merging spellings", () => {
    const result = classify(reducedSample());
    expect(result.locations.map((l) => [l.code, l.name, l.parentCode])).toEqual([
      ["S1", "MPP as per BoQ", null],
      ["B1", "Building", "S1"],
      ["FB", "Basement", "B1"],
      ["FG", "Ground floor", "B1"],
      ["FTIRD", "Tird floor", "B1"],
      ["FELEVEN", "Eleven floor", "B1"],
      ["FT", "Terrace", "B1"],
      ["FLMR", "LMR", "B1"],
      ["TA", "Tower A", "B1"],
      ["TB", "Tower B", "B1"],
      ["TC", "Tower C", "B1"],
      ["TD", "Tower D", "B1"],
      ["TE", "Tower E", "B1"],
    ]);
    const link = (wbs: string) => {
      const a = result.activities.find((x) => x.outlineNumber === wbs)!;
      return [a.location, a.boqItems];
    };
    expect(link("2.1.1")).toEqual(["FB", ["2.1"]]);
    expect(link("2.1.3")).toEqual(["FG", ["2.1"]]);
    // A floor range sits at the lower floor; an item with no location in its branch at the root.
    expect(link("2.1.4")).toEqual(["FG", ["2.1"]]);
    expect(link("3.1")).toEqual(["S1", ["3.1"]]);
    expect(result.boqItems.map((b) => b.code)).toEqual(["1", "1.1", "1.1.1", "1.1.2", "2", "2.1", "2.2", "3", "3.1"]);
    expect(result.activities).toHaveLength(EXCAVATION.length + 13);
  });

  it("reports duplicate group names, merged spellings, likely typos, floor ranges and BOQ-only lines", () => {
    const result = classify(reducedSample());
    const idOf = (wbs: string) => result.activities.find((a) => a.outlineNumber === wbs)!.activityId;
    const issues = result.issues.map((i) => [i.kind, i.activityIds.sort()]);
    expect(issues).toEqual(
      expect.arrayContaining([
        ["duplicate_name", [idOf("2"), idOf("3")].sort()],
        ["merged_names", [idOf("2.1.2"), idOf("2.1.3"), idOf("2.1.4")].sort()],
        ["possible_typo", [idOf("2.1.5")]],
        ["possible_typo", [idOf("2.1.6")]],
        ["range", [idOf("2.1.4")]],
        ["boq_only_line", [idOf("2.2")]],
      ]),
    );
    expect(result.issues).toHaveLength(6);
    expect(result.issues.find((i) => i.activityIds.includes(idOf("2.1.5")))?.message).toBe('"Tird floor" may be a misspelling of "Third floor"; it was kept as written.');
    expect(result.issues.find((i) => i.activityIds.includes(idOf("2.1.6")))?.message).toContain('"Eleventh floor"');
  });

  it("takes a level role from the user, and a branch role over it", () => {
    const doc = msProjectDocument(EXCAVATION);
    const flat = classify(doc, { levels: { 1: "activity_only" } });
    expect(flat.boqItems.map((b) => [b.code, b.parentCode])).toEqual([
      ["1.1", null],
      ["1.1.1", "1.1"],
      ["1.1.2", "1.1"],
    ]);
    expect(flat.outline.find((n) => n.outlineNumber === "1")).toMatchObject({ role: "activity_only", roleSource: "level" });

    const noSubItems = classify(doc, { levels: { 4: "boq_item" }, branches: [{ under: "1.1", level: 4, role: "activity_only" }] });
    expect(noSubItems.boqItems.map((b) => b.code)).toEqual(["1", "1.1"]);
    expect(noSubItems.activities.find((a) => a.outlineNumber === "1.1.3.1")).toMatchObject({ location: "TC", boqItems: ["1.1"] });
    expect(noSubItems.outline.find((n) => n.outlineNumber === "1.1.3.1")).toMatchObject({ role: "activity_only", roleSource: "branch" });

    const oneNode = classify(doc, { branches: [{ under: "1.1.1", role: "boq_item" }] });
    expect(oneNode.outline.filter((n) => n.roleSource === "branch").map((n) => n.outlineNumber)).toEqual(["1.1.1"]);
  });

  it("finds locations in P6 activity codes named after a node type, under WBS nodes", () => {
    const doc = parseScheduleDocument({
      version: 1,
      source: { format: "xer", fileName: "sample.xer" },
      warnings: [],
      projects: [
        {
          id: "10",
          name: "P6 tower job",
          calendars: [],
          wbs: [
            { id: "w1", code: "1", path: "P.1", name: "Substructure", sequence: 1 },
            { id: "w2", code: "2", path: "P.2", name: "Superstructure", sequence: 2 },
          ],
          activities: [
            { id: "a1", activityId: "A1000", wbsId: "w1", name: "Footing", summary: false, milestone: false, durationHours: 40, codes: [{ typeId: "t", valueId: "ta" }] },
            { id: "a2", activityId: "A1010", wbsId: "w2", name: "Slab casting", summary: false, milestone: false, durationHours: 40, codes: [{ typeId: "t", valueId: "tb" }, { typeId: "f", valueId: "f1" }] },
          ],
          relationships: [{ predecessorId: "a1", successorId: "a2", type: "SS", lagHours: 16 }],
          activityCodes: [
            { id: "t", name: "Tower", values: [{ id: "ta", code: "A" }, { id: "tb", code: "B" }] },
            { id: "f", name: "Floor", values: [{ id: "f1", code: "1", description: "First" }] },
          ],
          udfDefinitions: [],
          resources: [],
          assignments: [],
          baselines: [],
        },
      ],
    });
    const result = classify(doc);
    expect(result.levels.map((l) => [l.level, l.role])).toEqual([
      [1, "boq_item"],
      [2, "location"],
    ]);
    expect(result.locations.map((l) => [l.code, l.name])).toEqual([
      ["S1", "P6 tower job"],
      ["B1", "Building"],
      ["TA", "Tower A"],
      ["TB", "Tower B"],
      ["TB-F1", "First floor"],
    ]);
    expect(result.boqItems.map((b) => [b.code, b.name])).toEqual([
      ["P.1", "Substructure"],
      ["P.2", "Superstructure"],
    ]);
    expect(result.activities.map((a) => [a.activityId, a.location, a.boqItems])).toEqual([
      ["a1", "TA", ["P.1"]],
      ["a2", "TB-F1", ["P.2"]],
    ]);
  });

  it("places under an existing root location, and finds no locations in a pack without location words", () => {
    const result = classifyOutline({ project: msProjectDocument(EXCAVATION).projects[0]!, pack: ROAD_PACK, root: { code: "P1", name: "Package 1", nodeType: "package" } });
    expect(result.locations).toEqual([]);
    expect(result.levels.map((l) => l.role)).toEqual(["boq_group", "boq_item", "sub_item", "activity_only"]);
    expect(result.activities.find((a) => a.outlineNumber === "1.1.1.1")).toMatchObject({ location: "P1", boqItems: ["1.1.1"] });
  });

  it("turns the result into the rows the location, BOQ item and activity imports take", () => {
    const tables = toImportTables(classify(msProjectDocument(EXCAVATION)));
    expect(tables.location_node[2]).toEqual({ code: "TA", name: "Tower A", nodeType: "tower", parentCode: "B1" });
    expect(tables.boq_item[2]).toEqual({ code: "1.1.1", name: "Excavation 0 to 1.5 m depth", parentCode: "1.1" });
    expect(tables.activity.find((a) => a.activityId === "4")).toEqual({ activityId: "4", wbs: "1.1.1.1", location: "TA", boqItems: "1.1.1" });
    expect(tables.activity.find((a) => a.activityId === "1")).toEqual({ activityId: "1", wbs: "1", location: null, boqItems: null });
  });

  it("reads location words only where they name a location", () => {
    const result = classify(
      msProjectDocument([
        ["1", "Finishes"],
        ["1.1", "First coat of plaster"],
        ["1.2", "Vitrified floor tiles - 3rd floor"],
        ["1.3", "Tower crane erection"],
        ["1.4", "Lift machine room walls"],
        ["1.5", "Block work in Tower-B, floor 12"],
        ["1.6", "Skirting"],
        ["1.7", "Painting"],
      ]),
    );
    expect(result.activities.map((a) => [a.outlineNumber, a.location])).toEqual([
      ["1", null],
      ["1.1", "S1"],
      ["1.2", "F3"],
      ["1.3", "S1"],
      ["1.4", "FLMR"],
      ["1.5", "TB-F12"],
      ["1.6", "S1"],
      ["1.7", "S1"],
    ]);
    expect(result.locations.map((l) => l.name)).toEqual(["MPP as per BoQ", "Building", "Third floor", "LMR", "Tower B", "Twelfth floor"]);
    expect(result.issues).toEqual([]);
  });
});
