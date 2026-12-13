import {
  IMPORT_MAX_ROWS,
  type ProjectImportCalendar,
  type ProjectImportFileProject,
  type ProjectImportPreview,
  type RoleOverridesInput,
  type ScheduleDocument,
  type ScheduleProject,
  type VerticalPack,
  WEEKDAYS,
} from "@pmis/shared";
import type { ImportCell } from "../imports/readers/reader";
import { activitiesOf, scheduleDocumentToActivityTable, scheduleSheets } from "../imports/readers/schedule-activity-table";
import type { DerivedTable } from "../imports/readers/table-json.reader";
import { type OutlineNode, outlineParents, wbsKey } from "../schedule/activity-rows";
import { type ClassifyLabel, classifyOutline, type RoleOverrides, toImportTables } from "./classify";

/** Holidays a company calendar keeps at most (settings `calendarDef`). */
const MAX_HOLIDAYS = 200;
/** Days of one holiday range read at most, so a wrong range in a file cannot flood the calendar. */
const MAX_RANGE_DAYS = 366;

/** One table of a commit step, with the mapping its derived batch gets. */
export interface PlannedTable {
  entity: "location_node" | "boq_item" | "activity";
  table: DerivedTable;
  mapping: Record<string, number>;
}

/** The file's baseline, by schedule activity id, for baseline 1. */
export interface FileBaseline {
  name: string | null;
  dates: Map<string, { start: string | null; finish: string | null }>;
}

/** Everything a commit needs, worked out from the document alone; the preview is what people see of it. */
export interface ImportPlan {
  preview: ProjectImportPreview;
  /** In commit order: locations, BOQ items, activities. Empty tables are left out. */
  tables: PlannedTable[];
  baseline: FileBaseline | null;
}

export interface PlanInput {
  doc: ScheduleDocument;
  /** The project of the file; may be left out when the file has one. */
  projectKey: string | null;
  pack: VerticalPack;
  overrides: RoleOverridesInput;
  /** The project's name, for the root location. */
  rootName: string;
  /** Dates the person gave; the schedule's own fill the ones left out. */
  dates: { start?: string; finish?: string };
  label: ClassifyLabel;
  /** Today at the site, to say when the file's schedule starts before it. */
  today: string;
}

/** The projects of a file, by their key in the document. */
export function fileProjects(doc: ScheduleDocument): ProjectImportFileProject[] {
  return scheduleSheets(doc).map((s) => ({ key: s.projectId, code: s.code, name: s.name, activities: s.activities }));
}

/** The project of the document a key names (or the only one); null when the file has several and none is picked. */
export function scheduleProjectOf(doc: ScheduleDocument, key: string | null): ScheduleProject | null {
  if (key === null) return doc.projects.length === 1 ? doc.projects[0]! : null;
  return doc.projects.find((p) => p.id === key) ?? null;
}

/**
 * The plan of a project import (ADR 0026): classifies the outline, builds the location, BOQ item and activity tables
 * the commit runs through the import engine, and the preview. The activity table is the one every schedule import
 * reads (schedule-activity-table.ts), with the classifier's link columns (Location, BOQ items) joined on the
 * schedule activity id. Pure: reads nothing and writes nothing. Throws an Error with a message for people when the
 * project is unknown or too large.
 */
export function planProjectImport(input: PlanInput): ImportPlan {
  const { doc, pack, label } = input;
  const picked = scheduleProjectOf(doc, input.projectKey);
  if (!picked) throw new Error("Choose which schedule of the file to import.");
  // The outline holds the activities the activity table imports: not MS Project's project summary task, which an
  // MS Project XML file keeps as task 0 above the outline.
  const own = new Set(activitiesOf(doc, picked).map((a) => a.id));
  const project = { ...picked, activities: picked.activities.filter((a) => own.has(a.id)) };
  const result = classifyOutline({ project, pack, overrides: toOverrides(input.overrides), rootName: input.rootName, label });
  const rows = toImportTables(result);

  // The activity table every schedule import reads, plus the link columns, joined on the schedule activity id.
  const activity = scheduleDocumentToActivityTable(doc, project.id, { maxRows: IMPORT_MAX_ROWS });
  const links = new Map(rows.activity.map((a) => [a.activityId, a]));
  const header = activity.rows[0]!.map((c) => String(c ?? ""));
  const activityRows: ImportCell[][] = [[...header, "Location", "BOQ items"]];
  for (const row of activity.rows.slice(1)) {
    const link = links.get(String(row[0]));
    activityRows.push([...row, link?.location ?? null, link?.boqItems ?? null]);
  }
  const column = (name: string) => header.indexOf(name);
  const activityMapping: Record<string, number> = { externalId: column("Unique ID"), wbs: column("WBS"), name: column("Name"), plannedStart: column("Start"), plannedFinish: column("Finish"), predecessors: column("Predecessors"), owner: column("Resource Names") };
  if (column("Activity ID") >= 0) activityMapping.sourceActivityId = column("Activity ID");
  if (column("Source fields") >= 0) activityMapping.sourceFields = column("Source fields");
  // P6 files name each activity's WBS node, which the table holds as a summary row (MS Project outlines follow the codes).
  if (column("Parent") >= 0) activityMapping.parent = column("Parent");
  activityMapping.location = header.length;
  activityMapping.boqItems = header.length + 1;

  const tables: PlannedTable[] = [];
  if (rows.location_node.length) {
    tables.push({
      entity: "location_node",
      table: { name: label("location", "many"), rows: [["Code", "Name", "Type", "Parent code"], ...rows.location_node.map((l) => [l.code, l.name, l.nodeType, l.parentCode])] },
      mapping: { code: 0, name: 1, nodeType: 2, parentCode: 3 },
    });
  }
  if (rows.boq_item.length) {
    tables.push({
      entity: "boq_item",
      table: { name: label("boq_item", "many"), rows: [["Code", "Name", "Parent code"], ...rows.boq_item.map((b) => [b.code, b.name, b.parentCode])] },
      mapping: { code: 0, name: 1, parentCode: 2 },
    });
  }
  tables.push({ entity: "activity", table: { name: label("activity", "many"), rows: activityRows }, mapping: activityMapping });

  const predecessors = column("Predecessors");
  const linkCount = activity.rows.slice(1).reduce((n, r) => n + String(r[predecessors] ?? "").split(",").filter((t) => t.trim() && !t.trim().startsWith("UID ")).length, 0);
  const calendar = calendarOf(project);
  const baseline = baselineOf(project);
  const dates = {
    start: input.dates.start ?? project.start?.slice(0, 10) ?? null,
    finish: input.dates.finish ?? project.finish?.slice(0, 10) ?? null,
  };
  const root = result.locations.find((l) => l.parentCode === null)?.code ?? null;
  const tableActivities = activity.rows.length - 1;

  const B = label("baseline", "one");
  const inferred: ProjectImportPreview["inferred"] = [];
  inferred.push(
    baseline
      ? { key: "baseline_from_file", count: baseline.dates.size, message: `${B} 1 takes the dates of the file's ${B.toLowerCase()}${baseline.name ? ` "${baseline.name}"` : ""}, without cost loading.` }
      : { key: "baseline_from_planned_dates", count: tableActivities, message: `The file has no ${B.toLowerCase()}: ${B} 1 takes the planned dates, without cost loading.` },
  );
  inferred.push(
    calendar
      ? { key: "calendar_from_file", count: calendar.holidays.length, message: calendarMessage(calendar) }
      : { key: "calendar_kept", count: 0, message: "The file's calendar has no working week; the company's schedule calendar is kept." },
  );
  const added = result.locations.filter((l) => l.added).length;
  if (added) inferred.push({ key: "locations_added", count: added, message: `${added} ${label("location", added === 1 ? "one" : "many").toLowerCase()} added to complete the tree.` });
  const ranges = new Set(result.issues.filter((i) => i.kind === "range").flatMap((i) => i.activityIds)).size;
  if (ranges) inferred.push({ key: "floor_ranges", count: ranges, message: `${ranges} ${label("activity", ranges === 1 ? "one" : "many").toLowerCase()} naming a range placed at its lower end.` });
  const atRoot = root ? result.activities.filter((a) => a.location === root && a.boqItems.length).length : 0;
  if (atRoot) inferred.push({ key: "root_placements", count: atRoot, message: `${atRoot} ${label("activity", atRoot === 1 ? "one" : "many").toLowerCase()} naming no ${label("location", "one").toLowerCase()} placed at the top ${label("location", "one").toLowerCase()}.` });
  // The forecast runs work with no progress from today (ADR 0014), so a schedule that started before today projects
  // a later finish than the file's until progress is recorded.
  const fileStart = project.start?.slice(0, 10);
  const fileFinish = project.finish?.slice(0, 10);
  if (fileStart && fileFinish && fileStart < input.today) {
    inferred.push({
      key: "schedule_started",
      count: 0,
      message: `The file's schedule starts on ${dayText(fileStart)}, before today: ${label("activity", "many").toLowerCase()} with no ${label("progress_entry", "many").toLowerCase()} recorded are projected from today, so the projected finish can be later than the file's ${dayText(fileFinish)}.`,
    });
  }
  if ((!input.dates.start && dates.start) || (!input.dates.finish && dates.finish)) inferred.push({ key: "dates_from_file", count: 0, message: `The ${label("project", "one").toLowerCase()}'s start and finish come from the file.` });

  const preview: ProjectImportPreview = {
    levels: result.levels,
    outline: result.outline,
    locations: result.locations,
    boqItems: result.boqItems.map(({ code, name, parentCode, role }) => ({ code, name, parentCode, role })),
    activities: {
      count: tableActivities,
      summaries: summaryCount(activity.rows, activityMapping),
      linked: result.activities.filter((a) => a.location || a.boqItems.length).length,
    },
    links: linkCount,
    issues: result.issues,
    fileWarnings: doc.warnings.filter((w) => !w.projectId || w.projectId === project.id).map((w) => w.message),
    calendar,
    baseline: { present: !!baseline, name: baseline?.name ?? null },
    dates,
    inferred,
  };
  return { preview, tables, baseline };
}

/** A date as people read it: 5 Nov 2027. */
const dayText = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** What the file's calendar brings: its working week, and its holidays when it has any. */
function calendarMessage(calendar: ProjectImportCalendar): string {
  const n = calendar.holidays.length;
  const name = `the file's calendar "${calendar.name}"`;
  if (!n) return `The working week comes from ${name}; it has no holidays.`;
  return `The working week and ${n.toLocaleString("en-IN")} ${n === 1 ? "holiday" : "holidays"} come from ${name}.`;
}

/** The rows of the activity table that other rows sit under, by the same outline rule the activity import applies. */
function summaryCount(rows: readonly (readonly ImportCell[])[], mapping: Record<string, number>): number {
  const nodes = new Map<string, OutlineNode>();
  for (const row of rows.slice(1)) {
    const wbs = String(row[mapping.wbs!] ?? "").trim();
    if (!wbs) continue;
    const parent = mapping.parent === undefined ? null : String(row[mapping.parent] ?? "").trim() || null;
    nodes.set(wbsKey(wbs), { wbs, parent });
  }
  return new Set([...outlineParents(nodes).parents.values()].filter((p) => p !== null)).size;
}

/** The level keys of the stored overrides as the classifier takes them. */
function toOverrides(o: RoleOverridesInput): RoleOverrides {
  return { levels: Object.fromEntries(Object.entries(o.levels).map(([k, v]) => [Number(k), v])), branches: o.branches };
}

/** Schedule weekdays as the settings write them. */
const WEEKDAY: Record<string, (typeof WEEKDAYS)[number]> = { monday: "mon", tuesday: "tue", wednesday: "wed", thursday: "thu", friday: "fri", saturday: "sat", sunday: "sun" };

/**
 * The project calendar of the file (its default, else the first): the days with working hours and the holidays, one
 * date each, in date order. Null when the file gives no working week.
 */
export function calendarOf(project: ScheduleProject): ProjectImportCalendar | null {
  const cal = project.calendars.find((c) => c.id === project.defaultCalendarId) ?? project.calendars[0];
  if (!cal) return null;
  const workdays = WEEKDAYS.filter((d) => cal.week.some((w) => WEEKDAY[w.day] === d && w.hours.length > 0));
  if (!workdays.length) return null;
  const days = new Map<string, string>();
  for (const e of cal.exceptions) {
    if (e.working) continue;
    let d = new Date(`${e.from}T00:00:00Z`);
    const to = new Date(`${e.to}T00:00:00Z`);
    for (let n = 0; d <= to && n < MAX_RANGE_DAYS; n++, d = new Date(d.getTime() + 86_400_000)) {
      const iso = d.toISOString().slice(0, 10);
      if (!days.has(iso)) days.set(iso, (e.name ?? "").trim().slice(0, 60) || "Holiday");
    }
  }
  const all = [...days].sort(([a], [b]) => (a < b ? -1 : 1)).map(([date, name]) => ({ date, name }));
  return { name: cal.name, workdays, holidays: all.slice(0, MAX_HOLIDAYS), hoursPerDay: cal.hoursPerDay, holidaysLeftOut: Math.max(0, all.length - MAX_HOLIDAYS) };
}

/** The file's baseline: MS Project's "Baseline" (index 0), else the lowest numbered one; null when it has none with dates. */
function baselineOf(project: ScheduleProject): FileBaseline | null {
  const b = [...project.baselines].filter((x) => x.activities.some((a) => a.start || a.finish)).sort((x, y) => x.index - y.index)[0];
  if (!b) return null;
  return { name: b.name?.trim() || null, dates: new Map(b.activities.map((a) => [a.activityId, { start: a.start?.slice(0, 10) ?? null, finish: a.finish?.slice(0, 10) ?? null }])) };
}
