import type { ScheduleDocument, ScheduleProject } from "@pmis/shared";
import { describe, expect, it } from "vitest";
import { scheduleDocumentToActivityTable, scheduleSheets } from "./schedule-activity-table";

const empty = { calendars: [], wbs: [], relationships: [], activityCodes: [], udfDefinitions: [], resources: [], assignments: [], baselines: [] };

/** A P6 project: a 10-hour day calendar, a 24-hour one, WBS nodes that both activities share, codes and UDFs. */
const plant: ScheduleProject = {
  ...empty,
  id: "4711",
  code: "PLANT-1",
  name: "Water treatment plant",
  defaultCalendarId: "c10",
  calendars: [
    { id: "c10", name: "10 hour day", hoursPerDay: 10, week: [], exceptions: [] },
    { id: "c24", name: "24 Hour Calendar", hoursPerDay: 24, week: [], exceptions: [] },
  ],
  wbs: [{ id: "w1", code: "CIV", path: "PLANT-1.CIV", name: "Civil works" }],
  activities: [
    { id: "101", activityId: "A1000", wbsId: "w1", name: "Excavation", summary: false, milestone: false, calendarId: "c10", start: "2027-01-04T08:00:00", finish: "2027-01-20T18:00:00", codes: [{ typeId: "t1", valueId: "v1" }], udfs: [{ udfId: "u1", value: "Clarifier" }, { udfId: "u2", value: 12.5 }] },
    { id: "102", activityId: "A1010", wbsId: "w1", name: "PCC", summary: false, milestone: false, calendarId: "c10", start: "2027-01-15T08:00:00", finish: "2027-01-28T18:00:00", codes: [{ typeId: "t1", valueId: "v2" }] },
    { id: "103", activityId: "A1020", wbsId: "w1", name: "Curing", summary: false, milestone: false, calendarId: "c24", start: "2027-01-29T00:00", finish: "2027-02-04T00:00" },
  ],
  relationships: [
    // 25 hours on the 10-hour predecessor calendar: 2.5 days, rounded to 3 (P6 counts lags on the predecessor's calendar by default).
    { predecessorId: "101", successorId: "102", type: "SS", lagHours: 25, lagCalendar: "predecessor" },
    // 48 elapsed hours: 2 days.
    { predecessorId: "102", successorId: "103", type: "FS", lagHours: 48, lagCalendar: "elapsed" },
    // No lag calendar: the project default (10-hour day), -20 hours is a 2-day lead.
    { predecessorId: "101", successorId: "103", type: "FF", lagHours: -20 },
  ],
  activityCodes: [{ id: "t1", name: "Area", values: [{ id: "v1", code: "CLR", description: "Clarifier" }, { id: "v2", code: "FLT" }] }],
  udfDefinitions: [
    { id: "u1", subject: "activity", name: "Structure", dataType: "text" },
    { id: "u2", subject: "activity", name: "Concrete m3", dataType: "number" },
    { id: "u3", subject: "activity", name: "Never set", dataType: "text" },
    { id: "u4", subject: "resource", name: "Grade", dataType: "text" },
  ],
  resources: [{ id: "r1", name: "Civil crew" }],
  assignments: [{ activityId: "102", resourceId: "r1" }],
};

const p6: ScheduleDocument = { version: 1, source: { format: "xer", fileName: "plant.xer" }, projects: [plant, { ...empty, id: "4712", code: "PLANT-2", name: "Pump house", activities: [{ id: "1", activityId: "B1", name: "Survey", summary: false, milestone: false, start: "2027-03-01T08:00", finish: "2027-03-02T17:00" }] }], warnings: [] };

describe("Schedule document to activity table", () => {
  it("keys P6 activities by Activity ID, never by the WBS code they share, with links by Activity ID and lags in working days of the right calendar", () => {
    const t = scheduleDocumentToActivityTable(p6, "4711");
    expect(t.rows[0]).toEqual(["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", "Parent", "Structure", "Concrete m3", "Activity ID", "Area", "Source fields"]);
    expect(t.rows.slice(1)).toEqual([
      // The WBS node the activities sit under, as their summary: keyed by its id, its WBS code kept to show people.
      [null, "WBS:w1", "Civil works", null, null, null, null, null, null, null, null, null, '{"codes":{},"udfs":{},"wbsCode":"PLANT-1.CIV"}'],
      ["101", "A1000", "Excavation", "2027-01-04", "2027-01-20", null, null, "WBS:w1", "Clarifier", 12.5, "A1000", "CLR", '{"codes":{"Area":"CLR"},"udfs":{"Concrete m3":12.5,"Structure":"Clarifier"}}'],
      ["102", "A1010", "PCC", "2027-01-15", "2027-01-28", "A1000SS+3d", "Civil crew", "WBS:w1", null, null, "A1010", "FLT", '{"codes":{"Area":"FLT"},"udfs":{}}'],
      ["103", "A1020", "Curing", "2027-01-29", "2027-02-04", "A1010FS+2d, A1000FF-2d", null, "WBS:w1", null, null, "A1020", null, null],
    ]);
    expect(t.texts[3]).toEqual(["102", "A1010", "PCC", "2027-01-15", "2027-01-28", "A1000SS+3d", "Civil crew", "WBS:w1", null, null, "A1010", "FLT", '{"codes":{"Area":"FLT"},"udfs":{}}']);
    // Code and UDF columns match fields only by their whole name.
    expect(t.exactColumns).toEqual([8, 9, 11]);
  });

  it("places WBS nodes in outline order by sequence, leaves out nodes with no activities under them, and puts activities under no node first", () => {
    const doc: ScheduleDocument = {
      ...p6,
      projects: [
        {
          ...plant,
          relationships: [],
          wbs: [
            { id: "w2", name: "Structure", sequence: 2 },
            { id: "w1", name: "Earthwork", sequence: 1 },
            { id: "w3", parentId: "w2", name: "Slabs", sequence: 1 },
            { id: "w4", name: "Empty", sequence: 3 },
          ],
          activities: [
            { id: "1", activityId: "S1", wbsId: "w3", name: "Slab", summary: false, milestone: false },
            { id: "2", activityId: "E1", wbsId: "w1", name: "Dig", summary: false, milestone: false },
            { id: "3", activityId: "M1", name: "Start", summary: false, milestone: true },
          ],
        },
      ],
    };
    const t = scheduleDocumentToActivityTable(doc);
    expect(t.rows.slice(1).map((r) => [r[1], r[7]])).toEqual([
      ["M1", null],
      ["WBS:w1", null],
      ["E1", "WBS:w1"],
      ["WBS:w2", null],
      ["WBS:w3", "WBS:w2"],
      ["S1", "WBS:w3"],
    ]);
  });

  it("gives each WBS summary its WBS code to show people: the node's path, else its parents' codes and its own joined by dots", () => {
    const node = (wbs: ScheduleProject["wbs"]) =>
      scheduleDocumentToActivityTable({ ...p6, projects: [{ ...plant, relationships: [], activityCodes: [], udfDefinitions: [], wbs, activities: [{ id: "1", activityId: "S1", wbsId: wbs.at(-1)!.id, name: "Slab", summary: false, milestone: false }] }] })
        .rows.map((r, _, all) => [r[1], all[0]!.at(-1) === "Source fields" ? r.at(-1) : "no column"])
        .slice(1);
    expect(node([{ id: "w1", code: "STR", path: "TWR-01.STR", name: "Structure" }])).toEqual([
      ["WBS:w1", '{"codes":{},"udfs":{},"wbsCode":"TWR-01.STR"}'],
      ["S1", null],
    ]);
    expect(node([{ id: "w1", code: "STR", name: "Structure" }, { id: "w2", parentId: "w1", code: "SLB", name: "Slabs" }])).toEqual([
      ["WBS:w1", '{"codes":{},"udfs":{},"wbsCode":"STR"}'],
      ["WBS:w2", '{"codes":{},"udfs":{},"wbsCode":"STR.SLB"}'],
      ["S1", null],
    ]);
    // A node with no code has nothing to show but its name.
    expect(node([{ id: "w1", name: "Structure" }])).toEqual([
      ["WBS:w1", "no column"],
      ["S1", "no column"],
    ]);
  });

  it("needs the project when the file has several, and lists them as sheets to pick from", () => {
    expect(() => scheduleDocumentToActivityTable(p6)).toThrow("The file has 2 projects: PLANT-1 Water treatment plant, PLANT-2 Pump house. Choose one.");
    expect(() => scheduleDocumentToActivityTable(p6, "9")).toThrow('The file has no project "9".');
    expect(scheduleDocumentToActivityTable(p6, "4712").rows[1]).toEqual(["1", "B1", "Survey", "2027-03-01", "2027-03-02", null, null, "B1"]);
    expect(scheduleSheets(p6)).toEqual([
      { sheet: "PLANT-1 Water treatment plant", projectId: "4711", code: "PLANT-1", name: "Water treatment plant", activities: 3 },
      { sheet: "PLANT-2 Pump house", projectId: "4712", code: "PLANT-2", name: "Pump house", activities: 1 },
    ]);
  });

  it("keys MS Project tasks by WBS code, else outline number, leaves out the project summary task, and writes a link to a task it leaves out by UID", () => {
    const ms: ScheduleDocument = {
      version: 1,
      source: { format: "mpp", fileName: "p.mpp" },
      projects: [
        {
          ...empty,
          id: "1",
          name: "Towers",
          defaultCalendarId: "1",
          calendars: [{ id: "1", name: "Standard", hoursPerDay: 8, week: [], exceptions: [] }],
          activities: [
            { id: "0", name: "Towers", summary: true, milestone: false },
            { id: "1", wbsCode: "1", outlineNumber: "1", outlineLevel: 1, name: "Excavation", summary: true, milestone: false, start: "2026-10-01T08:00:00", finish: "2026-10-20T17:00:00" },
            { id: "2", parentId: "1", outlineNumber: "1.1", outlineLevel: 2, name: "Tower A", summary: false, milestone: false, start: "2026-10-01T08:00:00", finish: "2026-10-10T17:00:00" },
            { id: "3", parentId: "1", wbsCode: "1.2", outlineNumber: "1.2", outlineLevel: 2, name: "Tower B", summary: false, milestone: false, start: "2026-10-05T08:00:00", finish: "2026-10-20T17:00:00" },
          ],
          relationships: [
            { predecessorId: "2", successorId: "3", type: "SS", lagHours: 8 },
            { predecessorId: "0", successorId: "3", type: "FS", lagHours: 0 },
          ],
        },
      ],
      warnings: [],
    };
    expect(scheduleDocumentToActivityTable(ms).rows).toEqual([
      ["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names"],
      ["1", "1", "Excavation", "2026-10-01", "2026-10-20", null, null],
      ["2", "1.1", "Tower A", "2026-10-01", "2026-10-10", null, null],
      ["3", "1.2", "Tower B", "2026-10-05", "2026-10-20", "1.1SS+1d, UID 0", null],
    ]);
  });

  it("refuses more activities than a table may hold", () => {
    expect(() => scheduleDocumentToActivityTable(p6, "4711", { maxRows: 2 })).toThrow("The schedule has more than 2 tasks. Split the file and import the parts one after another.");
  });
});
