import { Injectable } from "@nestjs/common";
import { SCHEDULE_DOCUMENT_VERSION, type ScheduleActivity, type ScheduleCalendar, type ScheduleDocument, type ScheduleProject, type ScheduleRelationship } from "@pmis/shared";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { type ImportFileReader, type ImportWorkbook, RegisterImportReader } from "./reader";
import { scheduleDocumentToActivityTable } from "./schedule-activity-table";
import { calendarOf } from "./schedule-calendar";

/** MS Project link types: 0 finish-to-finish, 1 finish-to-start, 2 start-to-finish, 3 start-to-start. */
const LINK_KIND: Record<string, ScheduleRelationship["type"]> = { "0": "FF", "1": "FS", "2": "SF", "3": "SS" };
/** Lag formats counted in elapsed time (elapsed minutes, hours, days, weeks, months, percent). */
const ELAPSED_LAG_FORMATS = new Set(["4", "6", "8", "10", "12", "20"]);
/** MS Project constraint types by number. */
const CONSTRAINTS = ["as_soon_as_possible", "as_late_as_possible", "must_start_on", "must_finish_on", "start_no_earlier_than", "start_no_later_than", "finish_no_earlier_than", "finish_no_later_than"] as const;
/** MS Project day types 1 to 7, Sunday first. */
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
/** MS Project's standard working times, for a working day that lists none. */
const STANDARD_HOURS = [
  { from: "08:00", to: "12:00" },
  { from: "13:00", to: "17:00" },
];

const SHEET = "Tasks";

type Node = Record<string, unknown>;
const str = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v).trim() || null);
const list = (parent: unknown, child: string) => ((parent as Record<string, Node[] | undefined> | undefined)?.[child] ?? []) as Node[];

/** The start of a file, without a byte order mark and leading space. */
const head = (bytes: Buffer) => bytes.subarray(0, 1024).toString("utf8").replace(/^\uFEFF/, "").trimStart();

/**
 * MS Project XML exports (File > Save As > XML, "MSPDI"), for schedule activities (domain model 11). The file is read
 * in TypeScript, with no converter, into a schedule document (ADR 0025), which the one builder turns into the activity
 * table (schedule-activity-table.ts): Unique ID, WBS (the outline number when a task has no WBS code), Name, Start,
 * Finish, Predecessors written MS Project style with type and lag in working days ("1.1SS+1d"), Resource Names (the
 * first assigned resource), one column per custom field with a value (named by its alias, so a "Location" or "BOQ
 * items" field links activities to work) and the custom fields as Source fields. The project summary task and blank
 * rows are left out. A link to a task the file does not have reads "UID 99", which the import reports.
 */
@Injectable()
@RegisterImportReader()
export class MsProjectReader implements ImportFileReader {
  readonly key = "msproject";
  readonly extensions = [".xml"];
  readonly formatNames = ["MS Project"];
  readonly entities = ["activity"] as const;

  // Any XML but Primavera P6 XML, which goes to the schedule converter.
  accepts({ bytes }: { name: string; bytes: Buffer }) {
    const h = head(bytes);
    return (h.startsWith("<?xml") || h.startsWith("<Project")) && !h.includes("<APIBusinessObjects");
  }

  async open(bytes: Buffer, opts: { maxRows: number }): Promise<ImportWorkbook> {
    const { doc, missing } = readMsProject(bytes, "schedule.xml");
    const table = scheduleDocumentToActivityTable(doc, undefined, { maxRows: opts.maxRows });
    // Links to tasks the file does not have stay in the table, so the import reports them.
    if (missing.size) {
      const col = table.rows[0]!.indexOf("Predecessors");
      for (let r = 1; r < table.rows.length; r++) {
        const more = missing.get(String(table.rows[r]![0]));
        if (!more) continue;
        const cell = [table.rows[r]![col], ...more.map((uid) => `UID ${uid}`)].filter(Boolean).join(", ");
        table.rows[r]![col] = cell;
        table.texts[r]![col] = cell;
      }
    }
    return {
      sheets: [SHEET],
      table: (sheet) => {
        if (sheet !== SHEET) throw new Error(`The file has no sheet "${sheet}".`);
        return table;
      },
      calendar: () => (doc.projects[0] ? calendarOf(doc.projects[0]) : null),
    };
  }
}

/** An MS Project XML file as a schedule document (one project, id "1"). Throws an Error with a message for people. */
export function parseMsProjectXml(bytes: Buffer, fileName: string): ScheduleDocument {
  return readMsProject(bytes, fileName).doc;
}

/** The document, and the links to tasks the file does not have (successor UID to predecessor UIDs), which it leaves out. */
function readMsProject(bytes: Buffer, fileName: string): { doc: ScheduleDocument; missing: Map<string, string[]> } {
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "");
  if (XMLValidator.validate(text) !== true) throw new Error("This XML file could not be read. Export the schedule from MS Project as XML.");
  const parser = new XMLParser({
    ignoreAttributes: true,
    parseTagValue: false,
    isArray: (name) => ["Task", "PredecessorLink", "ExtendedAttribute", "Resource", "Assignment", "Calendar", "WeekDay", "WorkingTime", "Exception", "Baseline"].includes(name),
  });
  const project = (parser.parse(text) as Node).Project as Node | undefined;
  if (!project || !project.Tasks) throw new Error("This XML file is not an MS Project schedule (no <Project> with <Tasks>).");

  const hoursPerDay = Number(str(project.MinutesPerDay) ?? 480) / 60 || 8;
  const hoursPerWeek = str(project.MinutesPerWeek) ? Number(str(project.MinutesPerWeek)) / 60 : undefined;
  const calendars = readCalendars(project, hoursPerDay, hoursPerWeek && hoursPerWeek > 0 && hoursPerWeek <= 168 ? hoursPerWeek : undefined);
  const calendarIds = new Set(calendars.map((c) => c.id));

  // Custom fields: named by their alias, else their field name; typed by the field name ("Number1" is a number).
  const udfDefinitions: ScheduleProject["udfDefinitions"] = [];
  for (const ea of list(project.ExtendedAttributes, "ExtendedAttribute")) {
    const id = str(ea.FieldID);
    const name = str(ea.Alias) ?? str(ea.FieldName);
    if (id && name && !udfDefinitions.some((u) => u.id === id)) udfDefinitions.push({ id, subject: "activity", name, dataType: udfType(str(ea.FieldName) ?? "") });
  }
  const udfOf = new Map(udfDefinitions.map((u) => [u.id, u]));

  const tasks = list(project.Tasks, "Task").filter((t) => str(t.UID) !== null && str(t.IsNull) !== "1" && str(t.Name));
  const activities: ScheduleActivity[] = [];
  const parents: { level: number; id: string }[] = [];
  for (const t of tasks) {
    const id = str(t.UID)!;
    const level = Number(str(t.OutlineLevel) ?? (id === "0" ? 0 : 1));
    const a: ScheduleActivity = { id, name: str(t.Name)!, summary: str(t.Summary) === "1", milestone: str(t.Milestone) === "1" };
    if (level >= 1) {
      while (parents.length && parents.at(-1)!.level >= level) parents.pop();
      const parent = parents.at(-1);
      if (parent && parent.level >= 1) a.parentId = parent.id;
      parents.push({ level, id });
      a.outlineLevel = level;
    }
    set(a, "guid", str(t.GUID));
    set(a, "wbsCode", str(t.WBS));
    set(a, "outlineNumber", str(t.OutlineNumber));
    const cal = str(t.CalendarUID);
    if (cal && calendarIds.has(cal)) a.calendarId = cal;
    set(a, "start", dateTime(t.Start));
    set(a, "finish", dateTime(t.Finish));
    set(a, "actualStart", dateTime(t.ActualStart));
    set(a, "actualFinish", dateTime(t.ActualFinish));
    set(a, "durationHours", durationHours(t.Duration, hoursPerDay));
    set(a, "remainingDurationHours", durationHours(t.RemainingDuration, hoursPerDay));
    set(a, "actualDurationHours", durationHours(t.ActualDuration, hoursPerDay));
    const constraint = CONSTRAINTS[Number(str(t.ConstraintType) ?? NaN)];
    if (constraint) a.constraint = { type: constraint, ...(dateTime(t.ConstraintDate) ? { date: dateTime(t.ConstraintDate)! } : {}) };
    const pct = Number(str(t.PercentComplete) ?? NaN);
    if (Number.isFinite(pct) && pct >= 0 && pct <= 100) Object.assign(a, { percentComplete: pct, percentCompleteType: "duration" });
    set(a, "notes", str(t.Notes)?.slice(0, 20000) ?? null);
    const udfs = list(t, "ExtendedAttribute").flatMap((ea) => {
      const def = udfOf.get(str(ea.FieldID) ?? "");
      const value = def ? udfValue(def.dataType, str(ea.Value), hoursPerDay) : null;
      return def && value !== null ? [{ udfId: def.id, value }] : [];
    });
    if (udfs.length) a.udfs = udfs;
    activities.push(a);
  }

  const known = new Set(activities.map((a) => a.id));
  const relationships: ScheduleRelationship[] = [];
  const missing = new Map<string, string[]>();
  const warnings: ScheduleDocument["warnings"] = [];
  for (const t of tasks) {
    const successorId = str(t.UID)!;
    for (const l of list(t, "PredecessorLink")) {
      const predecessorId = str(l.PredecessorUID) ?? "";
      if (!known.has(predecessorId)) {
        missing.set(successorId, [...(missing.get(successorId) ?? []), predecessorId]);
        warnings.push({ projectId: "1", message: `Task ${successorId} (${str(t.Name)}) links to task ${predecessorId}, which the file does not have; the link is left out.` });
        continue;
      }
      // LinkLag is in tenths of a minute, of working time, or of elapsed time for the elapsed lag formats.
      const lagHours = Number(str(l.LinkLag) ?? 0) / 600 || 0;
      relationships.push({ predecessorId, successorId, type: LINK_KIND[str(l.Type) ?? "1"] ?? "FS", lagHours, ...(ELAPSED_LAG_FORMATS.has(str(l.LagFormat) ?? "") ? { lagCalendar: "elapsed" as const } : {}) });
    }
  }

  const resources: ScheduleProject["resources"] = [];
  for (const r of list(project.Resources, "Resource")) {
    const id = str(r.UID);
    const name = str(r.Name);
    if (id && name && !resources.some((x) => x.id === id)) resources.push({ id, name });
  }
  const resourceIds = new Set(resources.map((r) => r.id));
  const assignments = list(project.Assignments, "Assignment").flatMap((a) => {
    const activityId = str(a.TaskUID) ?? "";
    const resourceId = str(a.ResourceUID) ?? "";
    return known.has(activityId) && resourceIds.has(resourceId) ? [{ ...(str(a.UID) ? { id: str(a.UID)! } : {}), activityId, resourceId }] : [];
  });

  const baselines = new Map<number, ScheduleProject["baselines"][number]>();
  for (const t of tasks) {
    for (const b of list(t, "Baseline")) {
      const index = Number(str(b.Number) ?? NaN);
      if (!Number.isInteger(index) || index < 0 || index > 10) continue;
      const entry: ScheduleProject["baselines"][number]["activities"][number] = { activityId: str(t.UID)! };
      set(entry, "start", dateTime(b.Start));
      set(entry, "finish", dateTime(b.Finish));
      set(entry, "durationHours", durationHours(b.Duration, hoursPerDay));
      if (!baselines.has(index)) baselines.set(index, { index, activities: [] });
      baselines.get(index)!.activities.push(entry);
    }
  }

  const p: ScheduleProject = {
    id: "1",
    name: str(project.Title) ?? str(project.Name)?.replace(/\.xml$/i, "") ?? "Project",
    calendars,
    wbs: [],
    activities,
    relationships,
    activityCodes: [],
    udfDefinitions,
    resources,
    assignments,
    baselines: [...baselines.values()].sort((a, b) => a.index - b.index),
  };
  set(p, "start", dateTime(project.StartDate));
  set(p, "finish", dateTime(project.FinishDate));
  set(p, "statusDate", dateTime(project.StatusDate));
  const currency = str(project.CurrencyCode);
  if (currency && /^[A-Z]{3}$/.test(currency)) p.currency = currency;
  const defaultCalendar = str(project.CalendarUID);
  if (defaultCalendar && calendarIds.has(defaultCalendar)) p.defaultCalendarId = defaultCalendar;

  return {
    doc: { version: SCHEDULE_DOCUMENT_VERSION, source: { format: "mspdi", fileName, application: "Microsoft Project" }, projects: [p], warnings },
    missing,
  };
}

/** Calendars with their working week (inherited from the base calendar where a day is not given) and exceptions. */
function readCalendars(project: Node, hoursPerDay: number, hoursPerWeek: number | undefined): ScheduleCalendar[] {
  const nodes = list(project.Calendars, "Calendar").filter((c) => str(c.UID));
  const byId = new Map(nodes.map((c) => [str(c.UID)!, c]));
  const ownDays = (c: Node) => new Map(list(c.WeekDays, "WeekDay").flatMap((d) => (str(d.DayType) && str(d.DayType) !== "0" ? [[Number(str(d.DayType)), d] as const] : [])));
  return nodes.map((c) => {
    const id = str(c.UID)!;
    const base = str(c.BaseCalendarUID);
    const parent = base && base !== "-1" && byId.has(base) && base !== id ? byId.get(base)! : null;
    const days = ownDays(c);
    const inherited = parent ? ownDays(parent) : new Map<number, Node>();
    const week: ScheduleCalendar["week"] = [];
    WEEKDAYS.forEach((day, i) => {
      const d = days.get(i + 1) ?? inherited.get(i + 1);
      if (d) week.push({ day, hours: str(d.DayWorking) === "1" ? workingTimes(d) : [] });
    });
    const exceptions: ScheduleCalendar["exceptions"] = [];
    // Exceptions as MS Project 2003 writes them (day type 0) and as later versions do (<Exceptions>).
    for (const d of [...list(c.WeekDays, "WeekDay").filter((x) => str(x.DayType) === "0"), ...list(c.Exceptions, "Exception")]) {
      const period = d.TimePeriod as Node | undefined;
      const from = str(period?.FromDate)?.slice(0, 10);
      const to = str(period?.ToDate)?.slice(0, 10);
      if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) continue;
      const working = str(d.DayWorking) === "1";
      exceptions.push({ from, to, ...(str(d.Name) ? { name: str(d.Name)! } : {}), working, ...(working ? { hours: workingTimes(d) } : {}) });
    }
    const cal: ScheduleCalendar = { id, name: str(c.Name) ?? `Calendar ${id}`, hoursPerDay, week, exceptions };
    if (parent) cal.parentId = base!;
    if (hoursPerWeek) cal.hoursPerWeek = hoursPerWeek;
    return cal;
  });
}

function workingTimes(d: Node): { from: string; to: string }[] {
  const times = list(d.WorkingTimes, "WorkingTime").flatMap((w) => {
    const from = clock(w.FromTime);
    const to = clock(w.ToTime);
    return from && to ? [{ from, to: to === "00:00" ? "24:00" : to }] : [];
  });
  return times.length ? times : STANDARD_HOURS;
}

const clock = (v: unknown) => {
  const m = /^(\d{2}):(\d{2})/.exec(str(v) ?? "");
  return m ? `${m[1]}:${m[2]}` : null;
};

/** An MS Project date and time ("2026-10-01T08:00:00"), checked. */
function dateTime(v: unknown): string | null {
  const s = str(v);
  return s && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?/.test(s) ? s.slice(0, 19) : null;
}

/** An MS Project duration ("PT40H0M0S", "P2DT4H0M0S") in hours; days count at the file's hours per day. */
function durationHours(v: unknown, hoursPerDay: number): number | null {
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(str(v) ?? "");
  if (!m) return null;
  const hours = Number(m[1] ?? 0) * hoursPerDay + Number(m[2] ?? 0) + Number(m[3] ?? 0) / 60 + Number(m[4] ?? 0) / 3600;
  return Math.round(hours * 1000) / 1000;
}

function udfType(fieldName: string): ScheduleProject["udfDefinitions"][number]["dataType"] {
  const f = fieldName.toLowerCase();
  if (f.startsWith("number")) return "number";
  if (f.startsWith("cost")) return "cost";
  if (f.startsWith("date") || f.startsWith("start") || f.startsWith("finish")) return "date";
  if (f.startsWith("flag")) return "flag";
  if (f.startsWith("duration")) return "duration";
  return "text";
}

function udfValue(type: string, v: string | null, hoursPerDay: number): string | number | boolean | null {
  if (v === null) return null;
  switch (type) {
    case "number": {
      const n = Number(v);
      return Number.isFinite(n) ? n : v;
    }
    case "flag":
      return v === "1" || v.toLowerCase() === "true";
    case "duration":
      return durationHours(v, hoursPerDay) ?? v;
    case "date":
      return dateTime(v) ?? v;
    default:
      return v.slice(0, 2000);
  }
}

/** Sets a field only when the file gives it, so the document never holds a made-up value. */
function set<T extends object, K extends keyof T>(target: T, key: K, value: T[K] | null) {
  if (value !== null && value !== undefined) target[key] = value;
}
