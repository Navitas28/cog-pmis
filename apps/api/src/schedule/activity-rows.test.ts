import { resolveLabel } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { type ActivityRowIn, compareWbs, outlineParents, parsePredecessor, prepareActivities } from "./activity-rows";

const label = (key: string, form: "one" | "many") => resolveLabel(key, { vertical: "building" }, form);

/** File rows from [wbs, name, start, finish, predecessors?] with row numbers from 2. */
function rows(data: Record<string, unknown>[]): ActivityRowIn[] {
  return data.map((row, i) => ({ rowNumber: i + 2, row: { ...row }, issues: [] }));
}
const act = (wbs: string, name: string, plannedStart: string | null, plannedFinish: string | null, predecessors: string | null = null) => ({ wbs, name, plannedStart, plannedFinish, predecessors });
const issues = (rs: ActivityRowIn[]) => rs.flatMap((r) => r.issues.map((i) => [r.rowNumber, i.field, i.message]));

describe("activity rows of a schedule import", () => {
  it("reads predecessors MS Project style and orders codes by outline", () => {
    expect(parsePredecessor("1.1FS+2d")).toEqual({ wbs: "1.1", kind: "fs", lagDays: 2 });
    expect(parsePredecessor("1.1 ss - 1 day")).toEqual({ wbs: "1.1", kind: "ss", lagDays: -1 });
    expect(parsePredecessor("A-12FF")).toEqual({ wbs: "A-12", kind: "ff", lagDays: 0 });
    expect(["1.10", "2", "1.2", "1"].sort(compareWbs)).toEqual(["1", "1.2", "1.10", "2"]);
  });

  it("derives summaries from codes, spans their dates over their activities and writes predecessors in one form", () => {
    const rs = rows([
      act("1", "Substructure", null, null),
      act("1.1", "Excavation", "2026-10-01", "2026-10-20"),
      act("1.2", "Footings", "2026-10-21", "2026-11-10", "1.1FS+2d"),
      act("2", "Floor 1 slab", "2026-11-12", "2026-11-25", "1.2; 1.1ss; 1.2SS"),
    ]);
    expect(prepareActivities(rs, [], { label })).toEqual([]);
    expect(issues(rs)).toEqual([]);
    expect(rs.map((r) => [r.row.wbs, r.row.plannedStart, r.row.plannedFinish, r.row.predecessors])).toEqual([
      ["1", "2026-10-01", "2026-11-10", null],
      ["1.1", "2026-10-01", "2026-10-20", null],
      ["1.2", "2026-10-21", "2026-11-10", "1.1FS+2d"],
      // Outline order, and the first link of a pair wins.
      ["2", "2026-11-12", "2026-11-25", "1.1SS, 1.2"],
    ]);
  });

  it("places activities under the parents they name unless their codes say otherwise, and refuses unknown, own and looping parents", () => {
    const nodes = (list: [string, string | null][]) => new Map(list.map(([wbs, parent]) => [wbs.toLowerCase(), { wbs, parent }]));
    // A P6 Activity ID with a dot still sits under its WBS node; a parent that is a dotted ancestor follows the code.
    const { parents, loops } = outlineParents(nodes([["WBS:1", null], ["CIV", "WBS:1"], ["CIV.10", "WBS:1"], ["1", null], ["1.2", null], ["1.2.3", "1"]]));
    expect(Object.fromEntries(parents)).toEqual({ "wbs:1": null, civ: "wbs:1", "civ.10": "wbs:1", "1": null, "1.2": "1", "1.2.3": "1.2" });
    expect(loops).toEqual([]);
    expect(outlineParents(nodes([["X", "Y"], ["Y", "X"], ["Z", "X"]])).loops.sort()).toEqual(["x", "y"]);

    const rs = rows([
      { ...act("WBS:7", "Civil", null, null), parent: null },
      { ...act("A10", "Dig", "2026-10-01", "2026-10-05"), parent: "wbs:7" },
      { ...act("A20", "Pour", "2026-10-06", "2026-10-09"), parent: "WBS:9" },
      { ...act("A30", "Cure", "2026-10-10", "2026-10-12"), parent: "A30" },
    ]);
    prepareActivities(rs, [], { label });
    expect(issues(rs)).toEqual([
      [4, "parent", "Parent WBS:9 of activity A20 is neither in the file nor in the schedule."],
      [5, "parent", "Activity A30 cannot be its own parent."],
    ]);
    // The parent is written as its code; the WBS node spans its activity.
    expect(rs.slice(0, 2).map((r) => [r.row.wbs, r.row.parent, r.row.plannedStart, r.row.plannedFinish])).toEqual([
      ["WBS:7", null, "2026-10-01", "2026-10-05"],
      ["A10", "WBS:7", "2026-10-01", "2026-10-05"],
    ]);

    const loop = rows([
      { ...act("P", "One", "2026-10-01", "2026-10-05"), parent: "Q" },
      { ...act("Q", "Two", "2026-10-01", "2026-10-05"), parent: "P" },
    ]);
    prepareActivities(loop, [], { label });
    expect(issues(loop)).toEqual([
      [2, "parent", "Activities P, Q are under each other in a loop. Change one of their parents."],
      [3, "parent", "Activities P, Q are under each other in a loop. Change one of their parents."],
    ]);
  });

  it("reports row errors and warnings without stopping at the first one", () => {
    const rs = rows([
      { ...act("1", "Mobilisation", "2026-10-01", null), duration: "10 days" },
      act("2", "Backwards", "2026-10-20", "2026-10-10", "1"),
      act("3", "No dates", null, null, "9FS, ???+, 3"),
      { ...act("4", "Bad duration", "2026-10-01", null), duration: "soon" },
    ]);
    const warnings = prepareActivities(rs, [], { label });
    expect(rs[0]!.row).toMatchObject({ plannedFinish: "2026-10-10", duration: "10" });
    expect(issues(rs)).toEqual([
      [3, "plannedFinish", "Activity 2 finishes before it starts."],
      [4, "plannedStart", "Activity 3 needs a start and a finish date."],
      [5, "duration", 'Duration "soon" is not a number of days, such as 10, 10 days or 2w.'],
    ]);
    // Failed rows keep the values of the file.
    expect(rs[1]!.row.plannedFinish).toBe("2026-10-10");
    expect(warnings).toEqual([]);

    const ok = rows([act("1", "A", "2026-10-01", "2026-10-02"), act("3", "B", "2026-10-03", "2026-10-04", "9FS, ???+, 3, 1")]);
    expect(prepareActivities(ok, [], { label })).toEqual([
      "Row 3: predecessor 9 of 3 is neither in the file nor in the schedule; the link is skipped.",
      "Row 3: predecessor ???+ of 3 is neither in the file nor in the schedule; the link is skipped.",
      "Row 3: activity 3 depends on itself; the link is skipped.",
    ]);
    expect(ok[1]!.row.predecessors).toBe("1");
  });

  it("refuses dependency loops, which the schedule calculation cannot order, also through activities already saved", () => {
    const rs = rows([
      act("1", "Shuttering", "2026-10-01", "2026-10-05", "3"),
      act("2", "Steel", "2026-10-06", "2026-10-10", "1"),
      act("4", "Curing", "2026-10-13", "2026-10-20", "3"),
    ]);
    const saved = [{ id: "x", values: { ...act("3", "Concrete", "2026-10-11", "2026-10-12", "2SS+1d") } }];
    prepareActivities(rs, saved, { label });
    const loop = "Activities 1, 2, 3 depend on each other in a loop. Remove one of their links.";
    expect(issues(rs)).toEqual([
      [2, "predecessors", loop],
      [3, "predecessors", loop],
    ]);
    // Curing's predecessor is saved, so it stays.
    expect(rs[2]!.row.predecessors).toBe("3");
  });

  it("places rows under saved activities and keeps saved values for fields the file does not give", () => {
    const saved = [
      { id: "a", values: { ...act("1", "Structure", "2026-09-01", "2026-09-30") } },
      { id: "b", values: { ...act("1.1", "Floor 1", "2026-09-01", "2026-09-30") } },
    ];
    const rs = rows([{ wbs: "1.2", name: "Floor 2", plannedStart: "2026-10-01", plannedFinish: "2026-10-31" }, { wbs: "1", name: "Structure" }]);
    prepareActivities(rs, saved, { label });
    expect(issues(rs)).toEqual([]);
    // The summary in the file spans its saved and new activities.
    expect(rs[1]!.row).toEqual({ wbs: "1", name: "Structure", plannedStart: "2026-09-01", plannedFinish: "2026-10-31" });
    // An update that gives no dates keeps the saved ones.
    const rename = rows([{ wbs: "1.1", name: "Floor one" }]);
    prepareActivities(rename, saved, { label });
    expect(issues(rename)).toEqual([]);
    expect(rename[0]!.row).toEqual({ wbs: "1.1", name: "Floor one" });
  });

  it("checks links of leaves and drops a summary's links with a warning", () => {
    const rs = rows([
      { ...act("1", "Tower", null, null), location: "Tower 1", boqItems: null },
      { ...act("1.1", "Slab", "2026-10-01", "2026-10-10"), location: "Tower 9", boqItems: "2.2" },
      { ...act("1.2", "Steel", "2026-10-01", "2026-10-10"), location: null, boqItems: " 2.3 ; 2.4 " },
    ]);
    const seen: unknown[] = [];
    const warnings = prepareActivities(rs, [], {
      label,
      links: (location, items, wbs) => {
        seen.push([location, items, wbs]);
        return location === "Tower 9" ? { error: { field: "location", message: 'Location "Tower 9" not found.' } } : { warning: `activity ${wbs} has no value` };
      },
    });
    expect(seen).toEqual([
      ["Tower 9", ["2.2"], "1.1"],
      [null, ["2.3", "2.4"], "1.2"],
      [null, ["2.3", "2.4"], "1.2"],
    ]);
    expect(issues(rs)).toEqual([[3, "location", 'Location "Tower 9" not found.']]);
    expect(warnings).toEqual(["Row 2: summary 1 has location or BOQ item links; link the activities under it instead.", "Row 4: activity 1.2 has no value"]);
    expect(rs[0]!.row.location).toBeNull();
    expect(rs[2]!.row.boqItems).toBe("2.3, 2.4");
  });

  it("warns once about activities planned before the project starts or after it ends, naming the furthest", () => {
    const rs = rows([
      act("1", "Site", null, null),
      act("1.1", "Excavation", "2026-09-01", "2026-09-30"),
      act("1.2", "PCC", "2026-09-26", "2026-10-11"),
      act("2", "Handover", "2028-07-01", "2028-08-15"),
      act("3", "Finishes", "2027-01-01", "2027-02-01"),
    ]);
    const projectDates = { start: "2026-10-01", finish: "2028-07-31" };
    const warnings = prepareActivities(rs, [], { label, projectDates, formatDate: (d) => d.split("-").reverse().join("-") });
    expect(warnings).toEqual([
      "2 activities start before the project starts on 01-10-2026; the earliest is 1.1 on 01-09-2026. Check the dates in the file or the project's dates.",
      "1 activity finishes after the project ends on 31-07-2028; the latest is 2 on 15-08-2028. Check the dates in the file or the project's dates.",
    ]);
    expect(prepareActivities(rows([act("1", "A", "2026-09-01", "2026-09-02")]), [], { label, projectDates: { start: null, finish: null } })).toEqual([]);
  });
});
