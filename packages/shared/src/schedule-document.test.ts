import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { type ScheduleCalendar, type ScheduleDocument, type ScheduleProject, parseScheduleDocument, scheduleDocumentJsonSchema, scheduleDocumentSchema } from "./schedule-document.js";

const fiveDayWeek: ScheduleCalendar["week"] = [
  { day: "monday", hours: [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }] },
  { day: "tuesday", hours: [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }] },
  { day: "wednesday", hours: [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }] },
  { day: "thursday", hours: [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }] },
  { day: "friday", hours: [{ from: "08:00", to: "12:00" }, { from: "13:00", to: "17:00" }] },
  { day: "saturday", hours: [] },
  { day: "sunday", hours: [] },
];

/** Shaped like MPXJ's reading of docs/samples/project.mpp: an outline of tasks, no WBS nodes, a baseline. */
const msProject = (): ScheduleDocument => ({
  version: 1,
  source: { format: "mpp", fileName: "project.mpp", application: "Microsoft Project", converter: { name: "mpxj", version: "16.12.0" } },
  projects: [
    {
      id: "1",
      name: "MPP as per BoQ",
      start: "2026-01-05T08:00:00",
      finish: "2026-06-30T17:00:00",
      defaultCalendarId: "1",
      calendars: [{ id: "1", name: "Standard", hoursPerDay: 8, hoursPerWeek: 40, week: fiveDayWeek, exceptions: [{ from: "2026-01-26", to: "2026-01-26", name: "Republic Day", working: false }] }],
      wbs: [],
      activities: [
        { id: "1", name: "Earthwork", outlineNumber: "1", outlineLevel: 1, summary: true, milestone: false, start: "2026-01-05T08:00:00", finish: "2026-02-13T17:00:00", durationHours: 240 },
        {
          id: "2",
          guid: "6f1c2a8e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
          parentId: "1",
          wbsCode: "1.1",
          outlineNumber: "1.1",
          outlineLevel: 2,
          name: "Excavation Tower A",
          summary: false,
          milestone: false,
          calendarId: "1",
          start: "2026-01-05T08:00:00",
          finish: "2026-01-16T17:00:00",
          durationHours: 80,
          constraint: { type: "as_soon_as_possible" },
          percentComplete: 0,
          percentCompleteType: "duration",
          udfs: [{ udfId: "188743731", value: "Tower A" }],
        },
        { id: "3", parentId: "1", outlineNumber: "1.2", outlineLevel: 2, name: "Excavation Tower B", summary: false, milestone: false, start: "2026-01-19T08:00:00", finish: "2026-02-13T17:00:00", durationHours: 160 },
      ],
      relationships: [{ predecessorId: "2", successorId: "3", type: "FS", lagHours: 0 }],
      activityCodes: [],
      udfDefinitions: [{ id: "188743731", subject: "activity", name: "Location", dataType: "text" }],
      resources: [{ id: "1", name: "Excavator", type: "equipment" }],
      assignments: [{ activityId: "2", resourceId: "1", plannedUnits: "80" }],
      baselines: [{ index: 0, activities: [{ activityId: "2", start: "2026-01-05T08:00:00", finish: "2026-01-16T17:00:00", durationHours: 80 }] }],
    },
  ],
  warnings: [],
});

/** Shaped like MPXJ's readAll of an XER: two projects, WBS nodes, Activity IDs, activity codes, UDFs and an SS lag. */
const p6 = (): ScheduleDocument => ({
  version: 1,
  source: { format: "xer", fileName: "towers.xer", application: "Primavera P6", applicationVersion: "23.12" },
  projects: [
    {
      id: "4501",
      code: "TWR-A",
      name: "Tower A",
      statusDate: "2026-03-01T08:00:00",
      currency: "INR",
      defaultCalendarId: "597",
      calendars: [{ id: "597", name: "6 day, 9 hours", hoursPerDay: 9, week: fiveDayWeek, exceptions: [] }],
      wbs: [
        { id: "w1", code: "TWR-A", name: "Tower A" },
        { id: "w2", parentId: "w1", code: "SUB", path: "TWR-A.SUB", name: "Substructure", sequence: 10 },
      ],
      activities: [
        {
          id: "9001",
          activityId: "A1010",
          wbsId: "w2",
          name: "Excavation",
          summary: false,
          milestone: false,
          type: "task",
          calendarId: "597",
          start: "2026-02-02T08:00:00",
          finish: "2026-02-20T17:00:00",
          plannedStart: "2026-02-02T08:00:00",
          plannedFinish: "2026-02-18T17:00:00",
          actualStart: "2026-02-02T08:00:00",
          durationHours: 135,
          remainingDurationHours: 54,
          actualDurationHours: 81,
          totalFloatHours: -9,
          constraint: { type: "start_no_earlier_than", date: "2026-02-02T08:00:00" },
          secondaryConstraint: { type: "finish_no_later_than", date: "2026-02-27T17:00:00" },
          percentComplete: 60,
          percentCompleteType: "physical",
          codes: [{ typeId: "c1", valueId: "c1-2" }],
          udfs: [
            { udfId: "u1", value: "BOQ 2.1" },
            { udfId: "u2", value: 1250.5 },
            { udfId: "u3", value: true },
          ],
        },
        { id: "9002", activityId: "A1020", wbsId: "w2", name: "PCC", summary: false, milestone: false, type: "task", durationHours: 27, codes: [{ typeId: "c1", valueId: "c1-2" }] },
        { id: "9003", activityId: "M100", wbsId: "w1", name: "Substructure done", summary: false, milestone: true, type: "finish_milestone", durationHours: 0 },
      ],
      relationships: [
        { predecessorId: "9001", successorId: "9002", type: "SS", lagHours: 18, lagCalendar: "predecessor" },
        { predecessorId: "9002", successorId: "9003", type: "FS", lagHours: 0 },
      ],
      activityCodes: [
        {
          id: "c1",
          name: "Floor",
          scope: "project",
          values: [
            { id: "c1-1", code: "B1", description: "Basement 1", sequence: 1 },
            { id: "c1-2", code: "GF", description: "Ground floor", sequence: 2 },
          ],
        },
      ],
      udfDefinitions: [
        { id: "u1", subject: "activity", name: "BOQ item", dataType: "text" },
        { id: "u2", subject: "activity", name: "Quantity", dataType: "number" },
        { id: "u3", subject: "activity", name: "Client hold", dataType: "flag" },
      ],
      resources: [{ id: "r1", code: "CONC", name: "Concrete M25", type: "material", unit: "cum" }],
      assignments: [{ id: "a1", activityId: "9002", resourceId: "r1", plannedUnits: "42.5", plannedCost: "212500.00" }],
      baselines: [],
    },
    {
      id: "4502",
      code: "TWR-B",
      name: "Tower B",
      calendars: [],
      wbs: [{ id: "w9", name: "Tower B" }],
      activities: [{ id: "9101", activityId: "B1010", wbsId: "w9", name: "Excavation", summary: false, milestone: false }],
      relationships: [],
      activityCodes: [],
      udfDefinitions: [],
      resources: [],
      assignments: [],
      baselines: [],
    },
  ],
  warnings: [{ message: "Relationship from A1020 to project TWR-C left out: it is in another project", projectId: "4501" }],
});

/** The first project of a document, for changing one thing. */
const tower = (doc: ScheduleDocument): ScheduleProject => doc.projects[0]!;

describe("ScheduleDocument", () => {
  it("accepts an MS Project shaped document and keeps its outline, calendar and baseline", () => {
    const doc = parseScheduleDocument(msProject());
    const project = doc.projects[0]!;
    expect(project.activities.map((a) => a.outlineNumber)).toEqual(["1", "1.1", "1.2"]);
    expect(project.calendars[0]!.hoursPerDay).toBe(8);
    expect(project.baselines[0]!.activities[0]!.durationHours).toBe(80);
    expect(scheduleDocumentSchema.safeParse(msProject()).success).toBe(true);
  });

  it("accepts a P6 shaped document with two projects, Activity IDs, activity codes, UDFs and an SS lag", () => {
    const doc = parseScheduleDocument(p6());
    expect(doc.projects.map((p) => p.code)).toEqual(["TWR-A", "TWR-B"]);
    const tower = doc.projects[0]!;
    expect(tower.activities[0]).toMatchObject({ activityId: "A1010", wbsId: "w2", codes: [{ typeId: "c1", valueId: "c1-2" }] });
    expect(tower.activities[0]!.udfs?.map((u) => u.value)).toEqual(["BOQ 2.1", 1250.5, true]);
    expect(tower.relationships[0]).toEqual({ predecessorId: "9001", successorId: "9002", type: "SS", lagHours: 18, lagCalendar: "predecessor" });
    expect(tower.calendars[0]!.hoursPerDay).toBe(9);
  });

  describe("rejects", () => {
    /** The issue paths of a document that must fail, as dotted text. */
    const problems = (doc: unknown) => {
      const result = scheduleDocumentSchema.safeParse(doc);
      expect(result.success).toBe(false);
      return result.error!.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    };

    it("another version", () => {
      expect(problems({ ...p6(), version: 2 })[0]).toMatch(/^version/);
    });

    it("a format outside the allowlist", () => {
      expect(problems({ ...p6(), source: { format: "asta", fileName: "x.pp" } })[0]).toMatch(/^source.format/);
    });

    it("a document with no project", () => {
      expect(problems({ ...p6(), projects: [] })[0]).toMatch(/^projects/);
    });

    it("a negative duration, a date with a zone and an unknown link type", () => {
      const doc = p6();
      tower(doc).activities[0]!.durationHours = -8;
      tower(doc).activities[1]!.start = "2026-02-02T08:00:00Z";
      (tower(doc).relationships[0] as { type: string }).type = "XX";
      expect(problems(doc)).toEqual([
        expect.stringMatching(/^projects.0.activities.0.durationHours/),
        expect.stringMatching(/^projects.0.activities.1.start/),
        expect.stringMatching(/^projects.0.relationships.0.type/),
      ]);
    });

    it("a quantity written as a number instead of decimal text", () => {
      const doc = p6();
      (tower(doc).assignments[0] as { plannedUnits: unknown }).plannedUnits = 42.5;
      expect(problems(doc)[0]).toMatch(/^projects.0.assignments.0.plannedUnits/);
    });

    it("a calendar with no hours per day", () => {
      const doc = p6();
      tower(doc).calendars[0]!.hoursPerDay = 0;
      expect(problems(doc)[0]).toMatch(/^projects.0.calendars.0.hoursPerDay/);
    });

    it("two activities with one id", () => {
      const doc = p6();
      tower(doc).activities[1]!.id = "9001";
      expect(problems(doc)).toContainEqual(expect.stringMatching(/^projects.0.activities.1.id: .*9001/));
    });

    it("a relationship to an activity the project does not have, even one in the other project", () => {
      const doc = p6();
      tower(doc).relationships[1]!.successorId = "9101";
      expect(problems(doc)).toEqual([expect.stringMatching(/^projects.0.relationships.1.successorId: .*9101/)]);
    });

    it("references to a missing WBS node, parent, calendar, code value, UDF and resource", () => {
      const doc = p6();
      const a = tower(doc).activities[0]!;
      const b = tower(doc).activities[1]!;
      a.wbsId = "w404";
      a.calendarId = "cal404";
      a.codes = [{ typeId: "c1", valueId: "c2-1" }];
      a.udfs = [{ udfId: "u404", value: "x" }];
      b.parentId = "9404";
      tower(doc).assignments[0]!.resourceId = "r404";
      tower(doc).wbs[1]!.parentId = "w404";
      expect(problems(doc).sort()).toEqual([
          expect.stringMatching(/^projects.0.activities.0.calendarId/),
          expect.stringMatching(/^projects.0.activities.0.codes.0.valueId/),
          expect.stringMatching(/^projects.0.activities.0.udfs.0.udfId/),
          expect.stringMatching(/^projects.0.activities.0.wbsId/),
          expect.stringMatching(/^projects.0.activities.1.parentId/),
          expect.stringMatching(/^projects.0.assignments.0.resourceId/),
          expect.stringMatching(/^projects.0.wbs.1.parentId/),
      ]);
    });
  });

  describe("JSON Schema for the converter's contract tests", () => {
    const committed = JSON.parse(readFileSync(new URL("../schedule-document.schema.json", import.meta.url), "utf8")) as object;
    const validate = new Ajv2020({ strict: false }).compile(committed);

    it("is the committed file (run npm run schema:write -w @pmis/shared after changing the schema)", () => {
      expect(committed).toEqual(scheduleDocumentJsonSchema());
    });

    it("accepts both samples", () => {
      expect(validate(msProject()), JSON.stringify(validate.errors)).toBe(true);
      expect(validate(p6()), JSON.stringify(validate.errors)).toBe(true);
    });

    it("rejects a misspelt field and a wrong version", () => {
      const doc = p6();
      Object.assign(tower(doc).activities[0]!, { duration_hours: 8 });
      expect(validate(doc)).toBe(false);
      expect(validate({ ...p6(), version: 2 })).toBe(false);
    });
  });
});
