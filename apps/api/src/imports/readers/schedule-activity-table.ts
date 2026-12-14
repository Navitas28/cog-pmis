/**
 * The one way a schedule document (ADR 0025) becomes the activity table of the import engine, for every schedule
 * format: MS Project XML read in TypeScript, and MPP, MPX, XER and PMXML through the converter.
 *
 * Columns, named so the activity definition's labels and aliases match them:
 * - Unique ID: the activity's id in the file (MS Project UID, P6 task_id), kept as the activity's external id.
 * - WBS: the business key and outline code. P6: the Activity ID, because the WBS code of an activity is its WBS node's
 *   and many activities share it, and the Activity ID is what stays the same when the file is exported again.
 *   MS Project: the task's WBS code, else its outline number, else its UID (what the MS Project XML reader always did).
 * - Name, Start, Finish (the scheduled dates, as days).
 * - Predecessors: written "A1000SS+3d", by the predecessor's WBS column, so they name rows of the same table. Lags are
 *   turned from hours into working days of the calendar the link is counted on (elapsed: 24 hours a day), rounded to
 *   whole days. A link to a task the table leaves out (the project summary task) reads "UID 0", which the import reports.
 * - Resource Names: the first resource assigned.
 * - Parent (P6, when activities sit under WBS nodes): the WBS column of the row's summary. Every WBS node with
 *   activities under it becomes a summary row, keyed "WBS:<node id>" (the P6 wbs_id, which stays the same when the
 *   file is exported again and when the node is renamed or moved; the prefix keeps it apart from Activity IDs), named
 *   by the node, placed under its parent node; activities are placed under their node. Rows run in outline order:
 *   a node, its activities, then its child nodes (by the file's sequence).
 * - One column per activity UDF with a value, named by the UDF (an MS Project custom field named "Location" or
 *   "BOQ items" links activities to the work).
 * - Activity ID (P6), when any activity has one.
 * - One column per activity code type with a value, holding the value's code.
 * - Source fields: the codes and UDFs of the activity as JSON (`{"codes":{...},"udfs":{...}}`, keys sorted), which the
 *   activity import keeps with the activity as the file's own fields. A WBS summary's holds the node's WBS code
 *   (`{"codes":{},"udfs":{},"wbsCode":"TWR-01.SUB"}`, see wbsCodes), the code people see for it on the schedule, while
 *   its WBS column stays the key that matches it on re-import.
 * Columns for codes and UDFs no activity uses are left out.
 *
 * Not read yet (shortcut 86 and the plan's out-of-scope list): durations (finishes are always in the file), baselines,
 * constraints, actual dates and progress.
 */
import type { ScheduleActivity, ScheduleCalendar, ScheduleDocument, ScheduleProject, ScheduleWbsNode } from "@pmis/shared";
import type { ImportCell, ImportTable } from "./reader";

/** Formats whose files are MS Project's, whose task 0 is the project summary task. */
const MS_PROJECT_FORMATS = new Set(["mpp", "mpx", "mspdi"]);
/** Hours of a working day when the file names no calendar. */
const DEFAULT_HOURS_PER_DAY = 8;
/** The WBS column of a P6 WBS node's summary row; the prefix keeps it apart from Activity IDs. */
export const wbsNodeKey = (nodeId: string) => `WBS:${nodeId}`;

/** A project of a document as a sheet the import offers: one sheet per project, so a file of several asks which. */
export interface ScheduleSheet {
  sheet: string;
  projectId: string;
  code: string | null;
  name: string;
  activities: number;
}

/** The sheets of a document: one per project, named by its code and name, every name different. */
export function scheduleSheets(doc: ScheduleDocument): ScheduleSheet[] {
  const used = new Set<string>();
  return doc.projects.map((p) => {
    const base = (projectTitle(p) || `Project ${p.id}`).slice(0, 180);
    let sheet = base;
    for (let n = 2; used.has(sheet.toLowerCase()); n++) sheet = `${base} (${n})`;
    used.add(sheet.toLowerCase());
    return { sheet, projectId: p.id, code: p.code ?? null, name: p.name, activities: activitiesOf(doc, p).length };
  });
}

/**
 * The activity table of one project of the document (see the file comment for the columns). `projectId` is the id of
 * the project in the document; it may be left out when the document has one project. Throws an Error with a message
 * for people when the project is unknown, not chosen, or has more than `maxRows` activities.
 */
export function scheduleDocumentToActivityTable(doc: ScheduleDocument, projectId?: string, opts: { maxRows?: number } = {}): ImportTable {
  const project = projectOf(doc, projectId);
  const outline = wbsOutline(project, activitiesOf(doc, project));
  const acts = outline.activities;
  if (opts.maxRows !== undefined && outline.rows.length > opts.maxRows) throw new Error(`The schedule has more than ${opts.maxRows.toLocaleString("en-IN")} tasks. Split the file and import the parts one after another.`);

  const keyOf = new Map(acts.map((a) => [a.id, a.activityId ?? a.wbsCode ?? a.outlineNumber ?? a.id]));

  // Hours per day of each calendar, for lags.
  const calendars = new Map(project.calendars.map((c) => [c.id, c]));
  const hoursPerDay = (c: ScheduleCalendar | undefined) => c?.hoursPerDay ?? calendars.get(project.defaultCalendarId ?? "")?.hoursPerDay ?? project.calendars[0]?.hoursPerDay ?? DEFAULT_HOURS_PER_DAY;
  const byId = new Map(project.activities.map((a) => [a.id, a]));
  const calendarOf = (a: ScheduleActivity | undefined) => calendars.get(a?.calendarId ?? "");
  const predecessors = new Map<string, string[]>();
  for (const r of project.relationships) {
    if (!keyOf.has(r.successorId)) continue;
    const pred = keyOf.get(r.predecessorId);
    let token: string;
    if (!pred) token = `UID ${r.predecessorId}`;
    else {
      const hpd = r.lagCalendar === "elapsed" ? 24 : r.lagCalendar === "predecessor" ? hoursPerDay(calendarOf(byId.get(r.predecessorId))) : r.lagCalendar === "successor" ? hoursPerDay(calendarOf(byId.get(r.successorId))) : hoursPerDay(undefined);
      const lag = Math.round(r.lagHours / hpd) || 0;
      token = `${pred}${r.type === "FS" && !lag ? "" : r.type}${lag > 0 ? `+${lag}d` : lag < 0 ? `${lag}d` : ""}`;
    }
    predecessors.set(r.successorId, [...(predecessors.get(r.successorId) ?? []), token]);
  }

  const resources = new Map(project.resources.map((r) => [r.id, r.name]));
  const owner = new Map<string, string>();
  for (const a of project.assignments) {
    const name = resources.get(a.resourceId);
    if (name && !owner.has(a.activityId)) owner.set(a.activityId, name);
  }

  // Column names: the fixed ones, then UDFs and codes in the file's order, each name used once.
  const headers: string[] = ["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", ...(outline.nodes.size ? ["Parent"] : [])];
  const taken = new Set(headers.map((h) => h.toLowerCase()));
  const nameOnce = (name: string, kind: string) => {
    let n = name.trim() || kind;
    if (taken.has(n.toLowerCase())) n = `${n} (${kind})`;
    for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name.trim() || kind} (${kind} ${i})`;
    taken.add(n.toLowerCase());
    return n;
  };
  const usedUdfs = new Set(acts.flatMap((a) => (a.udfs ?? []).map((u) => u.udfId)));
  const usedCodes = new Set(acts.flatMap((a) => (a.codes ?? []).map((c) => c.typeId)));
  const udfs = project.udfDefinitions.filter((u) => u.subject === "activity" && usedUdfs.has(u.id)).map((u) => ({ id: u.id, name: u.name, column: nameOnce(u.name, "UDF") }));
  const hasActivityId = acts.some((a) => a.activityId);
  if (hasActivityId) taken.add("activity id");
  const codes = project.activityCodes.filter((t) => usedCodes.has(t.id)).map((t) => ({ id: t.id, name: t.name, column: nameOnce(t.name, "code"), values: new Map(t.values.map((v) => [v.id, v.code])) }));
  // A WBS summary keeps the node's WBS code to show people ("TWR-01.SUB"), apart from its key, which matches it.
  const nodeCode = wbsCodes(project.wbs);
  const nodeSource = (n: ScheduleWbsNode) => {
    const wbsCode = nodeCode.get(n.id);
    return wbsCode ? JSON.stringify({ codes: {}, udfs: {}, wbsCode }) : null;
  };
  const hasSourceFields = udfs.length > 0 || codes.length > 0 || [...outline.nodes.values()].some((n) => nodeCode.has(n.id));
  headers.push(...udfs.map((u) => u.column), ...(hasActivityId ? ["Activity ID"] : []), ...codes.map((c) => c.column), ...(hasSourceFields ? ["Source fields"] : []));

  const rows: ImportCell[][] = [headers];
  const parentOf = (wbsId: string | undefined) => (wbsId && outline.nodes.has(wbsId) ? wbsNodeKey(wbsId) : null);
  const width = headers.length;
  for (const item of outline.rows) {
    if ("node" in item) {
      const n = item.node;
      const row: ImportCell[] = [null, wbsNodeKey(n.id), n.name.trim() || nodeCode.get(n.id) || wbsNodeKey(n.id), null, null, null, null, parentOf(n.parentId), ...Array<null>(width - 8).fill(null)];
      if (hasSourceFields) row[width - 1] = nodeSource(n);
      rows.push(row);
      continue;
    }
    const a = item.activity;
    const udfValues = new Map((a.udfs ?? []).map((u) => [u.udfId, u.value]));
    const codeValues = new Map((a.codes ?? []).map((c) => [c.typeId, c.valueId]));
    const udfCells = udfs.map((u) => cell(udfValues.get(u.id)));
    const codeCells = codes.map((c) => {
      const v = codeValues.get(c.id);
      return v === undefined ? null : (c.values.get(v) ?? null);
    });
    const source = { codes: sorted(codes.flatMap((c, i) => (codeCells[i] === null ? [] : [[c.name, codeCells[i] as string]]))), udfs: sorted(udfs.flatMap((u, i) => (udfCells[i] === null ? [] : [[u.name, udfCells[i]]]))) };
    const anySource = Object.keys(source.codes).length > 0 || Object.keys(source.udfs).length > 0;
    rows.push([
      a.id,
      keyOf.get(a.id)!,
      a.name.trim(),
      day(a.start ?? a.plannedStart),
      day(a.finish ?? a.plannedFinish),
      predecessors.get(a.id)?.join(", ") ?? null,
      owner.get(a.id) ?? null,
      ...(outline.nodes.size ? [parentOf(a.wbsId)] : []),
      ...udfCells,
      ...(hasActivityId ? [a.activityId ?? null] : []),
      ...codeCells,
      ...(hasSourceFields ? [anySource ? JSON.stringify(source) : null] : []),
    ]);
  }
  // Code and UDF columns are named by people: they match fields only by their whole name ("Location" links, "Duration
  // Type" is not the duration).
  const exactColumns = [...udfs.map((u) => u.column), ...codes.map((c) => c.column)].map((c) => headers.indexOf(c));
  return { rows, texts: rows.map((r) => r.map((c) => (c === null ? null : String(c)))), exactColumns };
}

/**
 * The rows of a project in outline order. P6 (activities under WBS nodes): each WBS node with activities under it, then
 * its activities, then its child nodes by sequence; activities under no node first. Other files: the activities as
 * they are, with no nodes.
 */
function wbsOutline(project: ScheduleProject, acts: ScheduleActivity[]): { activities: ScheduleActivity[]; nodes: Map<string, ScheduleWbsNode>; rows: OutlineRow[] } {
  const all = new Map(project.wbs.map((n) => [n.id, n]));
  if (!acts.some((a) => a.wbsId && all.has(a.wbsId))) return { activities: acts, nodes: new Map(), rows: acts.map((activity) => ({ activity })) };
  const under = new Map<string, ScheduleActivity[]>();
  for (const a of acts) if (a.wbsId && all.has(a.wbsId)) under.set(a.wbsId, [...(under.get(a.wbsId) ?? []), a]);
  const kids = new Map<string | null, ScheduleWbsNode[]>();
  for (const n of project.wbs) {
    const p = n.parentId && all.has(n.parentId) ? n.parentId : null;
    kids.set(p, [...(kids.get(p) ?? []), n]);
  }
  for (const list of kids.values()) list.sort((x, y) => (x.sequence ?? 0) - (y.sequence ?? 0));
  // Nodes with activities somewhere under them; a node seen twice (a loop in the file) is left out the second time.
  const nodes = new Map<string, ScheduleWbsNode>();
  const rows: OutlineRow[] = acts.filter((a) => !(a.wbsId && all.has(a.wbsId))).map((activity) => ({ activity }));
  const seen = new Set<string>();
  const walk = (n: ScheduleWbsNode): OutlineRow[] => {
    if (seen.has(n.id)) return [];
    seen.add(n.id);
    const below = (kids.get(n.id) ?? []).flatMap(walk);
    const own = (under.get(n.id) ?? []).map((activity) => ({ activity }));
    if (!own.length && !below.length) return [];
    nodes.set(n.id, n);
    return [{ node: n }, ...own, ...below];
  };
  for (const n of kids.get(null) ?? []) rows.push(...walk(n));
  // Activities of nodes in a loop of parents, which no walk reaches, sit under no node.
  for (const a of acts) if (a.wbsId && all.has(a.wbsId) && !nodes.has(a.wbsId)) rows.push({ activity: a });
  return { activities: acts, nodes, rows };
}

/**
 * The WBS code people know each node by: its full code (`path`) when the file gives it, else the codes of its parents
 * and its own joined by dots, else its own code; nodes with no code are left out.
 */
function wbsCodes(nodes: ScheduleWbsNode[]): Map<string, string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out = new Map<string, string>();
  for (const n of nodes) {
    const path = n.path?.trim();
    if (path) {
      out.set(n.id, path);
      continue;
    }
    const own = n.code?.trim();
    if (!own) continue;
    const parts = [own];
    const seen = new Set([n.id]);
    for (let p = byId.get(n.parentId ?? ""); p && !seen.has(p.id); p = byId.get(p.parentId ?? "")) {
      seen.add(p.id);
      const code = p.code?.trim();
      if (!code) break;
      parts.unshift(code);
    }
    out.set(n.id, parts.join("."));
  }
  return out;
}

type OutlineRow = { node: ScheduleWbsNode } | { activity: ScheduleActivity };

function projectOf(doc: ScheduleDocument, projectId: string | undefined): ScheduleProject {
  if (projectId === undefined) {
    if (doc.projects.length === 1) return doc.projects[0]!;
    throw new Error(`The file has ${doc.projects.length} projects: ${doc.projects.map((p) => projectTitle(p) || p.id).join(", ")}. Choose one.`);
  }
  const p = doc.projects.find((x) => x.id === projectId);
  if (!p) throw new Error(`The file has no project "${projectId}".`);
  return p;
}

const projectTitle = (p: ScheduleProject) => [p.code, p.name].filter((x) => x && x.trim()).join(" ").trim();

/** The activities that become rows: not MS Project's project summary task (task 0), not blank ones. */
export function activitiesOf(doc: ScheduleDocument, p: ScheduleProject): ScheduleActivity[] {
  const ms = MS_PROJECT_FORMATS.has(doc.source.format);
  return p.activities.filter((a) => a.name.trim() && !(ms && a.id === "0"));
}

/** A local date and time ("2027-01-04T08:00:00") as its day. */
const day = (v: string | undefined) => (v ? v.slice(0, 10) : null);

/** A UDF value as a cell: text trimmed (blank is none), numbers and flags as they are. */
function cell(v: string | number | boolean | undefined): ImportCell {
  if (v === undefined) return null;
  if (typeof v === "string") return v.trim() || null;
  return v;
}

function sorted<T>(entries: [string, T][]): Record<string, T> {
  return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
