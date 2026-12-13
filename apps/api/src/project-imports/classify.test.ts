import { readFileSync } from "node:fs";
import path from "node:path";
import { BUILDING_PACK, parseScheduleDocument, ROAD_PACK } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { classifyOutline, toImportTables } from "./classify";
import { CONCRETE, EXCAVATION, msProjectDocument, reducedSample, type TaskSpec } from "./classify.fixtures";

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

  it("places floors named in task names under the building, keeping typos with no likely match as written and merging spellings", () => {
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

  it("takes a lone top task over every branch as the project itself, not a BOQ group", () => {
    const wrapped = msProjectDocument([["1", "Flora"], ...[...EXCAVATION, ...CONCRETE.slice(0, 11)].map(([n, name, extra]): TaskSpec => [`1.${n}`, name, extra])]);
    const result = classify(wrapped);
    expect(result.levels.map((l) => [l.level, l.role])).toEqual([
      [1, "activity_only"],
      [2, "boq_group"],
      [3, "boq_item"],
      [4, "location"],
      [5, "sub_item"],
    ]);
    expect(result.boqItems.map((b) => b.code).slice(0, 4)).toEqual(["1.1", "1.1.1", "1.1.1.1", "1.1.1.2"]);
    expect(result.boqItems.find((b) => b.code === "1")).toBeUndefined();
  });

  it("takes a task at a location level that names no location as a sub-item of its item", () => {
    const result = classify(
      msProjectDocument([
        ["1", "Concrete"],
        ["1.1", "Slabs"],
        ["1.1.1", "Ground floor"],
        ["1.1.2", "First floor"],
        ["1.1.3", "Porch slab"],
        ["1.2", "PCC"],
        ["1.2.1", "Second floor"],
        ["1.2.2", "1:4:8"],
      ]),
    );
    expect(result.levels.map((l) => [l.level, l.role])).toEqual([
      [1, "boq_group"],
      [2, "boq_item"],
      [3, "location"],
    ]);
    expect(result.boqItems.map((b) => [b.code, b.name, b.parentCode])).toEqual([
      ["1", "Concrete", null],
      ["1.1", "Slabs", "1"],
      ["1.1.3", "Porch slab", "1.1"],
      ["1.2", "PCC", "1"],
      ["1.2.2", "1:4:8", "1.2"],
    ]);
    expect(result.outline.find((n) => n.outlineNumber === "1.1.3")).toMatchObject({ role: "sub_item", roleSource: "proposed" });
    expect(result.activities.find((a) => a.outlineNumber === "1.1.3")).toMatchObject({ location: "S1", boqItems: ["1.1.3"] });
    expect(result.issues.filter((i) => i.kind === "no_location")).toEqual([]);
  });

  it("places a task naming several floors without a range at the highest one", () => {
    const result = classify(
      msProjectDocument([
        ["1", "Slabs"],
        ["1.1", "Terrace floor"],
        ["1.2", "Above Terrace (LMR, etc.)"],
        ["1.3", "Ground floor to First Floor"],
      ]),
    );
    const at = (n: string) => result.activities.find((a) => a.outlineNumber === n)!.location;
    expect([at("1.1"), at("1.2"), at("1.3")]).toEqual(["FT", "FLMR", "FG"]);
    expect(result.issues.map((i) => [i.kind, i.message])).toEqual(
      expect.arrayContaining([
        ["several_locations", '"Above Terrace (LMR, etc.)" names more than one floor; it is placed at the highest, LMR.'],
        ["range", '"Ground floor to First Floor" names more than one floor; it is placed at the lowest, Ground floor.'],
      ]),
    );
  });

  it("places a misspelt location at the location it likely means when another line names that one", () => {
    const result = classify(
      msProjectDocument([
        ["1", "Slabs"],
        ["1.1", "Second floor"],
        ["1.2", "Third floor"],
        ["1.3", "Tird floor"],
        ["1.4", "Eleven floor"],
      ]),
    );
    const at = (n: string) => result.activities.find((a) => a.outlineNumber === n)!.location;
    expect([at("1.2"), at("1.3"), at("1.4")]).toEqual(["F3", "F3", "FELEVEN"]);
    expect(result.locations.map((l) => l.name)).toEqual(["MPP as per BoQ", "Building", "Second floor", "Third floor", "Eleven floor"]);
    expect(result.issues.map((i) => [i.kind, i.message])).toEqual([
      ["possible_typo", '"Tird floor" may be a misspelling of "Third floor"; it was placed at Third floor.'],
      ["possible_typo", '"Eleven floor" may be a misspelling of "Eleventh floor"; it was kept as written.'],
    ]);
  });

  it("checks both ends of a range for misspellings", () => {
    const result = classify(
      msProjectDocument([
        ["1", "Slabs"],
        ["1.1", "Tenth floor to Eleven floor"],
        ["1.2", "Tenth floor"],
      ]),
    );
    expect(result.activities.find((a) => a.outlineNumber === "1.1")!.location).toBe("F10");
    expect(result.issues.map((i) => [i.kind, i.message])).toEqual(
      expect.arrayContaining([["possible_typo", '"Eleven floor" in "Tenth floor to Eleven floor" may be a misspelling of "Eleventh floor".']]),
    );
  });

  it("reports an issue once, with every line it applies to", () => {
    const result = classify(
      msProjectDocument([
        ["1", "Slabs"],
        ["1.1", "Above Terrace (LMR, etc.)"],
        ["2", "Beams"],
        ["2.1", "Above Terrace (LMR, etc.)"],
      ]),
    );
    const idOf = (wbs: string) => result.activities.find((a) => a.outlineNumber === wbs)!.activityId;
    expect(result.issues.filter((i) => i.kind === "several_locations")).toEqual([
      { kind: "several_locations", severity: "note", message: '"Above Terrace (LMR, etc.)" names more than one floor; it is placed at the highest, LMR.', activityIds: [idOf("1.1"), idOf("2.1")] },
    ]);
  });

  it("classifies the sample project.mpp as converted: trades, items, towers and floors, sub-items", () => {
    const doc = parseScheduleDocument(JSON.parse(readFileSync(path.join(__dirname, "../../test/fixtures/project-from-mpp.json"), "utf8")));
    const result = classify(doc);
    expect(result.levels.map((l) => [l.level, l.role])).toEqual([
      [1, "activity_only"],
      [2, "boq_group"],
      [3, "boq_item"],
      [4, "location"],
      [5, "sub_item"],
    ]);
    const names = result.locations.map((l) => l.name);
    expect(names).toEqual(expect.arrayContaining(["Tower A", "Tower B", "Tower C", "Tower D", "Tower E", "Basement", "Ground floor", "Eleventh floor", "Terrace", "LMR"]));
    expect(result.locations).toHaveLength(22);
    // "Tird floor" is placed at Third floor, which other lines name; "Eleven floor" is checked inside its range.
    expect(names).not.toContain("Tird floor");
    expect(result.activities.find((a) => a.name === "Tird floor")?.location).toBe("F3");
    expect(result.issues.filter((i) => i.kind === "possible_typo").map((i) => [i.message, i.activityIds.length])).toEqual([
      ['"Eleven floor" in "Tenth floor to Eleven floor" may be a misspelling of "Eleventh floor".', 2],
      ['"Tird floor" may be a misspelling of "Third floor"; it was placed at Third floor.', 1],
    ]);
    // Lines of the same name give one issue each.
    expect(result.issues.filter((i) => i.kind === "several_locations").map((i) => i.activityIds.length)).toEqual([2]);
    // 2 trades, 26 items and 31 sub-items; floor lines are where an item is done, not items of their own.
    expect(result.boqItems.filter((b) => b.role === "boq_group")).toHaveLength(2);
    expect(result.boqItems.filter((b) => b.role === "boq_item")).toHaveLength(26);
    expect(result.boqItems).toHaveLength(59);
    expect(result.activities).toHaveLength(166);
    expect(result.activities.find((a) => a.name === "Above Terrace (LMR, etc.)")?.location).toBe("FLMR");
    expect(result.issues.filter((i) => i.kind === "no_location")).toEqual([]);
  });
});
