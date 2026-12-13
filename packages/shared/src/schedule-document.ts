/**
 * ScheduleDocument, version 1: the one neutral schedule format inside PMIS (ADR 0025, plan S1). The schedule
 * converter (Java, MPXJ) writes it from MPP, MPX, MSPDI, XER and PMXML files; the API's own MS Project XML reader
 * writes the same shape; one builder in the API reads it. It is a faithful copy of the file, with no business rules:
 * no outline roles, no locations, no BoQ.
 *
 * Contract for the converter's mapper:
 * - The JSON must satisfy `packages/shared/schedule-document.schema.json` (generated from this file; run
 *   `npm run schema:write -w @pmis/shared` after a change). That file rejects unknown keys so a misspelt field fails
 *   the contract test; the API itself ignores keys it does not know.
 * - Every project in the file comes through (`readAll`); the user picks one later. Each project is self-contained:
 *   its ids only need to be unique within that project, and every reference (parent, WBS node, calendar, code value,
 *   UDF, resource, relationship end) points inside it. Drop a relationship to another project and add a warning.
 * - Ids are strings: MPXJ's unique ID as text (`Task.getUniqueID()`, `Resource.getUniqueID()` and so on).
 * - Durations, lags and float are in hours, as decimal numbers (MPXJ `Duration` converted with the project's
 *   properties; "elapsed" units are converted at 24 hours a day). Each calendar carries its hours per day, so the API
 *   turns hours into working days once.
 * - Dates are local wall-clock time without a zone: "2026-01-05T08:00:00" (seconds optional); calendar exception
 *   days are plain dates "2026-01-26".
 * - Quantities and money are decimal strings ("1250.50"), never binary floating point numbers.
 * - Leave a field out when the file does not supply it; never write a made-up default. Collections are always
 *   present, empty when the file has none.
 * - MS Project: every task is an activity (summary tasks with `summary: true`), the outline comes from `parentId`,
 *   `outlineNumber` and `outlineLevel`, the task's WBS field goes to `wbsCode`, `wbs` is usually empty, and custom
 *   fields (extended attributes) go to `udfDefinitions` named by their alias, or by the field name when there is none.
 * - Primavera P6: WBS elements go to `wbs`, never to `activities` (MPXJ shows them as summary tasks; skip those).
 *   Activities carry `wbsId`, their Activity ID (`task_code`) in `activityId`, and their codes and UDFs.
 * - Reader warnings (MPXJ `getIgnoredErrors()`) and anything the mapper had to drop go to `warnings`.
 */
import { z } from "zod";

export const SCHEDULE_DOCUMENT_VERSION = 1;

/** File formats the converter accepts (ADR 0025 allowlist), plus the API's own MS Project XML reader ("mspdi"). */
export const SCHEDULE_SOURCE_FORMATS = ["mpp", "mpx", "mspdi", "xer", "pmxml"] as const;
export type ScheduleSourceFormat = (typeof SCHEDULE_SOURCE_FORMATS)[number];

export const SCHEDULE_LINK_TYPES = ["FS", "SS", "FF", "SF"] as const;
export type ScheduleLinkType = (typeof SCHEDULE_LINK_TYPES)[number];

/**
 * The calendar a lag is counted on: the predecessor's, the successor's, the project default, or elapsed (every hour
 * of every day, MS Project "elapsed days", P6 "24 Hour Calendar"). Left out when the file does not say, which means
 * the project default.
 */
export const SCHEDULE_LAG_CALENDARS = ["predecessor", "successor", "project", "elapsed"] as const;

/** P6 activity types; MS Project tasks leave the type out and use `summary` and `milestone`. */
export const SCHEDULE_ACTIVITY_TYPES = ["task", "resource_dependent", "level_of_effort", "start_milestone", "finish_milestone", "wbs_summary"] as const;

/** Constraint types of both MS Project and P6 (MPXJ `ConstraintType`). */
export const SCHEDULE_CONSTRAINT_TYPES = [
  "as_soon_as_possible",
  "as_late_as_possible",
  "must_start_on",
  "must_finish_on",
  "start_no_earlier_than",
  "start_no_later_than",
  "finish_no_earlier_than",
  "finish_no_later_than",
  "start_on",
  "finish_on",
  "mandatory_start",
  "mandatory_finish",
] as const;

/** What percent complete measures (P6 "percent complete type"; MS Project's percent complete is by duration). */
export const SCHEDULE_PERCENT_COMPLETE_TYPES = ["duration", "physical", "units"] as const;

/** What a UDF belongs to. */
export const SCHEDULE_UDF_SUBJECTS = ["activity", "wbs", "resource", "assignment", "project"] as const;
/** How a UDF value is written: text, number (a JSON number), cost (a decimal string), date, flag (true or false). */
export const SCHEDULE_UDF_TYPES = ["text", "number", "integer", "cost", "date", "flag", "duration"] as const;

export const SCHEDULE_RESOURCE_TYPES = ["labor", "material", "equipment", "cost"] as const;

export const SCHEDULE_WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

const id = z.string().min(1).max(100);
const text = z.string().max(2000);
const dateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/, "Write a local date and time such as 2026-01-05T08:00:00");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Write a date such as 2026-01-26");
const clock = z.string().regex(/^([01]\d|2[0-4]):[0-5]\d$/, "Write a time of day such as 08:00");
const hours = z.number().finite().min(0);
const decimalText = z.string().regex(/^-?\d+(\.\d+)?$/, "Write a decimal number as text, such as 1250.50");

const workingHours = z.object({ from: clock, to: clock });

export const scheduleCalendarSchema = z.object({
  id,
  name: text,
  /** The base calendar it was derived from (P6, MS Project); `week` and `exceptions` are already resolved. */
  parentId: id.optional(),
  /** Hours in a working day, used to turn durations and lags into days. */
  hoursPerDay: z.number().finite().positive().max(24),
  hoursPerWeek: z.number().finite().positive().max(168).optional(),
  daysPerMonth: z.number().finite().positive().max(31).optional(),
  /** The working week, one entry per day; a day with no hours is not worked. */
  week: z.array(z.object({ day: z.enum(SCHEDULE_WEEKDAYS), hours: z.array(workingHours) })).max(7),
  /** Holidays (working: false) and extra working days (working: true, with their hours), inclusive date ranges. */
  exceptions: z.array(z.object({ from: date, to: date, name: text.optional(), working: z.boolean(), hours: z.array(workingHours).optional() })),
});

export const scheduleWbsNodeSchema = z.object({
  id,
  parentId: id.optional(),
  /** The node's own short code (P6 `wbs_short_name`); `path` is the full dotted code when the file gives it. */
  code: text.optional(),
  path: text.optional(),
  name: text,
  sequence: z.number().int().optional(),
});

const constraint = z.object({ type: z.enum(SCHEDULE_CONSTRAINT_TYPES), date: dateTime.optional() });

const udfValue = z.object({ udfId: id, value: z.union([z.string().max(2000), z.number().finite(), z.boolean()]) });

export const scheduleActivitySchema = z.object({
  /** Unique ID in the file (MS Project UID, P6 `task_id`), as text. */
  id,
  guid: text.optional(),
  /** The Activity ID people see in P6 (`task_code`), for example "A1010". MS Project has none. */
  activityId: text.optional(),
  /** The WBS node it sits under (P6). */
  wbsId: id.optional(),
  /** The summary task it sits under (MS Project outline). */
  parentId: id.optional(),
  /** MS Project's WBS field of the task, when the file has one. */
  wbsCode: text.optional(),
  outlineNumber: text.optional(),
  outlineLevel: z.number().int().min(1).optional(),
  name: text,
  summary: z.boolean(),
  milestone: z.boolean(),
  type: z.enum(SCHEDULE_ACTIVITY_TYPES).optional(),
  calendarId: id.optional(),
  /** The scheduled (current) start and finish. */
  start: dateTime.optional(),
  finish: dateTime.optional(),
  /** P6 planned dates, when they differ from the scheduled ones. */
  plannedStart: dateTime.optional(),
  plannedFinish: dateTime.optional(),
  actualStart: dateTime.optional(),
  actualFinish: dateTime.optional(),
  /** Original (planned) duration in working hours. */
  durationHours: hours.optional(),
  remainingDurationHours: hours.optional(),
  actualDurationHours: hours.optional(),
  totalFloatHours: z.number().finite().optional(),
  constraint: constraint.optional(),
  secondaryConstraint: constraint.optional(),
  percentComplete: z.number().finite().min(0).max(100).optional(),
  percentCompleteType: z.enum(SCHEDULE_PERCENT_COMPLETE_TYPES).optional(),
  notes: z.string().max(20000).optional(),
  /** Activity code values assigned to it, at most one per code type. */
  codes: z.array(z.object({ typeId: id, valueId: id })).optional(),
  /** UDF (custom field) values. */
  udfs: z.array(udfValue).optional(),
});

export const scheduleRelationshipSchema = z.object({
  predecessorId: id,
  successorId: id,
  type: z.enum(SCHEDULE_LINK_TYPES),
  /** Lag in hours; negative is a lead. */
  lagHours: z.number().finite(),
  lagCalendar: z.enum(SCHEDULE_LAG_CALENDARS).optional(),
});

export const scheduleActivityCodeTypeSchema = z.object({
  id,
  name: text,
  /** P6 code scope; MS Project outline codes are "project". */
  scope: z.enum(["global", "enterprise", "project"]).optional(),
  values: z.array(z.object({ id, parentId: id.optional(), code: text, description: text.optional(), sequence: z.number().int().optional() })),
});

export const scheduleUdfDefinitionSchema = z.object({ id, subject: z.enum(SCHEDULE_UDF_SUBJECTS), name: text, dataType: z.enum(SCHEDULE_UDF_TYPES) });

export const scheduleResourceSchema = z.object({
  id,
  code: text.optional(),
  name: text,
  type: z.enum(SCHEDULE_RESOURCE_TYPES).optional(),
  /** Unit of a material resource, as the file writes it ("cum", "MT"). */
  unit: text.optional(),
  calendarId: id.optional(),
  udfs: z.array(udfValue).optional(),
});

export const scheduleAssignmentSchema = z.object({
  id: id.optional(),
  activityId: id,
  resourceId: id,
  plannedUnits: decimalText.optional(),
  actualUnits: decimalText.optional(),
  remainingUnits: decimalText.optional(),
  plannedCost: decimalText.optional(),
  actualCost: decimalText.optional(),
});

export const scheduleBaselineSchema = z.object({
  /** 0 is the baseline MS Project calls "Baseline"; 1 to 10 are Baseline1 to Baseline10. P6 numbers them in order. */
  index: z.number().int().min(0).max(10),
  name: text.optional(),
  savedAt: dateTime.optional(),
  activities: z.array(z.object({ activityId: id, start: dateTime.optional(), finish: dateTime.optional(), durationHours: hours.optional(), cost: decimalText.optional() })),
});

const projectShape = z.object({
  /** Id of the project in the file (P6 `proj_id`; "1" for files with one project). */
  id,
  /** P6 project ID (`proj_short_name`). */
  code: text.optional(),
  name: text,
  start: dateTime.optional(),
  finish: dateTime.optional(),
  /** The data date (P6) or status date (MS Project). */
  statusDate: dateTime.optional(),
  /** ISO 4217 code of costs in the file, when it says. */
  currency: z.string().length(3).optional(),
  defaultCalendarId: id.optional(),
  calendars: z.array(scheduleCalendarSchema),
  wbs: z.array(scheduleWbsNodeSchema),
  activities: z.array(scheduleActivitySchema),
  relationships: z.array(scheduleRelationshipSchema),
  activityCodes: z.array(scheduleActivityCodeTypeSchema),
  udfDefinitions: z.array(scheduleUdfDefinitionSchema),
  resources: z.array(scheduleResourceSchema),
  assignments: z.array(scheduleAssignmentSchema),
  baselines: z.array(scheduleBaselineSchema),
});

export const scheduleProjectSchema = projectShape.superRefine(checkReferences);

export const scheduleDocumentSchema = z.object({
  version: z.literal(SCHEDULE_DOCUMENT_VERSION),
  source: z.object({
    format: z.enum(SCHEDULE_SOURCE_FORMATS),
    fileName: text,
    /** The application that wrote the file, when it says ("Microsoft Project", "Primavera P6"). */
    application: text.optional(),
    applicationVersion: text.optional(),
    /** The program that made this document. */
    converter: z.object({ name: text, version: text }).optional(),
  }),
  projects: z.array(scheduleProjectSchema).min(1),
  /** Reader warnings and anything left out; `projectId` when one project is concerned. */
  warnings: z.array(z.object({ message: text, projectId: id.optional() })),
});

export type ScheduleDocument = z.infer<typeof scheduleDocumentSchema>;
export type ScheduleProject = z.infer<typeof scheduleProjectSchema>;
export type ScheduleActivity = z.infer<typeof scheduleActivitySchema>;
export type ScheduleCalendar = z.infer<typeof scheduleCalendarSchema>;
export type ScheduleWbsNode = z.infer<typeof scheduleWbsNodeSchema>;
export type ScheduleRelationship = z.infer<typeof scheduleRelationshipSchema>;
export type ScheduleActivityCodeType = z.infer<typeof scheduleActivityCodeTypeSchema>;
export type ScheduleUdfDefinition = z.infer<typeof scheduleUdfDefinitionSchema>;
export type ScheduleResource = z.infer<typeof scheduleResourceSchema>;
export type ScheduleAssignment = z.infer<typeof scheduleAssignmentSchema>;
export type ScheduleBaseline = z.infer<typeof scheduleBaselineSchema>;

/**
 * Every id is unique within its kind and every reference points inside the same project. JSON Schema cannot say this,
 * so the converter's contract tests also parse their output with this schema (or repeat these checks).
 */
function checkReferences(project: z.infer<typeof projectShape>, ctx: z.RefinementCtx) {
  const problem = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });
  const ids = <T extends { id: string }>(list: T[], key: string, what: string) => {
    const seen = new Set<string>();
    list.forEach((item, i) => {
      if (seen.has(item.id)) problem([key, i, "id"], `Another ${what} already has the id ${item.id}`);
      seen.add(item.id);
    });
    return seen;
  };
  const refer = (known: Set<string>, value: string | undefined, path: (string | number)[], what: string) => {
    if (value !== undefined && !known.has(value)) problem(path, `No ${what} with the id ${value} in this project`);
  };

  const calendars = ids(project.calendars, "calendars", "calendar");
  const wbs = ids(project.wbs, "wbs", "WBS node");
  const activities = ids(project.activities, "activities", "activity");
  const resources = ids(project.resources, "resources", "resource");
  const udfs = new Set(project.udfDefinitions.map((u) => u.id));
  const codeValues = new Map(project.activityCodes.map((t) => [t.id, new Set(t.values.map((v) => v.id))]));

  refer(calendars, project.defaultCalendarId, ["defaultCalendarId"], "calendar");
  project.calendars.forEach((c, i) => refer(calendars, c.parentId, ["calendars", i, "parentId"], "calendar"));
  project.wbs.forEach((n, i) => refer(wbs, n.parentId, ["wbs", i, "parentId"], "WBS node"));
  project.activities.forEach((a, i) => {
    refer(wbs, a.wbsId, ["activities", i, "wbsId"], "WBS node");
    refer(activities, a.parentId, ["activities", i, "parentId"], "activity");
    refer(calendars, a.calendarId, ["activities", i, "calendarId"], "calendar");
    a.codes?.forEach((c, j) => refer(codeValues.get(c.typeId) ?? new Set(), c.valueId, ["activities", i, "codes", j, "valueId"], `value of code ${c.typeId}`));
    a.udfs?.forEach((u, j) => refer(udfs, u.udfId, ["activities", i, "udfs", j, "udfId"], "UDF"));
  });
  project.relationships.forEach((r, i) => {
    refer(activities, r.predecessorId, ["relationships", i, "predecessorId"], "activity");
    refer(activities, r.successorId, ["relationships", i, "successorId"], "activity");
  });
  project.resources.forEach((r, i) => {
    refer(calendars, r.calendarId, ["resources", i, "calendarId"], "calendar");
    r.udfs?.forEach((u, j) => refer(udfs, u.udfId, ["resources", i, "udfs", j, "udfId"], "UDF"));
  });
  project.assignments.forEach((a, i) => {
    refer(activities, a.activityId, ["assignments", i, "activityId"], "activity");
    refer(resources, a.resourceId, ["assignments", i, "resourceId"], "resource");
  });
  project.baselines.forEach((b, i) => b.activities.forEach((a, j) => refer(activities, a.activityId, ["baselines", i, "activities", j, "activityId"], "activity")));
}

/** Reads a ScheduleDocument, throwing a ZodError that names every problem when it does not follow the contract. */
export function parseScheduleDocument(input: unknown): ScheduleDocument {
  return scheduleDocumentSchema.parse(input);
}

/**
 * The contract as JSON Schema (draft 2020-12), committed as `packages/shared/schedule-document.schema.json` for the
 * converter's contract tests. It rejects unknown keys; the reference checks above are not in it.
 */
export function scheduleDocumentJsonSchema() {
  return {
    ...z.toJSONSchema(scheduleDocumentSchema, { target: "draft-2020-12", io: "output" }),
    title: "ScheduleDocument",
    description: "Neutral schedule format, version 1. Generated from packages/shared/src/schedule-document.ts; do not edit.",
  };
}
