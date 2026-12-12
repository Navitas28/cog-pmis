/**
 * Schedule file reading: Excel programmes and MS Project XML exports become one list of activities.
 * Pure functions (no database). Location and BOQ item references are kept as text here and resolved
 * against the project by the schedule service.
 *
 * Excel patterns handled: title rows above the header, dates as real dates, Excel serial numbers or text
 * ("21-10-2026", "21/10/26", "10 Nov 2026", "Nov 10, 2026", "Thu 01-10-26"; numeric text is read day first or
 * month first by the tenant's date order setting), finish from duration, summary rows without dates,
 * predecessors written MS Project style ("1.1FS+2d, 1.2SS").
 * MS Project XML: tasks, outline (WBS), summary flag, predecessor links with type and lag, the first assigned
 * resource as owner, and custom fields whose alias is "Location" or "BOQ items" for links to allocations.
 */
import { XMLParser } from "fast-xml-parser";
import type { DateOrder } from "@pmis/shared";
import { type Cell, readWorkbook } from "../common/workbook";

export const SCHEDULE_FIELDS = ["wbs", "name", "start", "finish", "duration", "predecessors", "owner", "location", "items"] as const;
export type ScheduleField = (typeof SCHEDULE_FIELDS)[number];
export type ScheduleMapping = Partial<Record<ScheduleField, number>>;
export const REQUIRED_SCHEDULE_FIELDS: ScheduleField[] = ["wbs", "name"];

export type DependencyKind = "fs" | "ss" | "ff" | "sf";

export interface ScheduleActivity {
  /** Row number in the sheet (1-based), or task id in MS Project. */
  row: number;
  wbs: string;
  name: string;
  parentWbs: string | null;
  isSummary: boolean;
  start: string | null;
  finish: string | null;
  /** The text a date was read from, so the preview can show how it was read. Null for real dates, ISO text and MS Project. */
  startText: string | null;
  finishText: string | null;
  owner: string | null;
  predecessors: { wbs: string; kind: DependencyKind; lagDays: number }[];
  /** Location code or name path ("Parent > Child"), resolved by the service. */
  location: string | null;
  itemCodes: string[];
  /** Id in the source tool (MS Project UID). */
  externalId: string | null;
}

export interface ScheduleIssue {
  row: number;
  level: "error" | "warning";
  message: string;
}

export interface ParsedSchedule {
  format: "excel" | "msproject";
  activities: ScheduleActivity[];
  issues: ScheduleIssue[];
  /** True when the file has location or BOQ item columns, so its links replace the activities' current links. */
  hasLinkColumns: boolean;
  /** Excel only: what was read and how, so the user can correct the column choice. */
  sheets?: string[];
  sheet?: string;
  headerRow?: number;
  mapping?: ScheduleMapping;
  columns?: { index: number; header: string | null }[];
}

export interface ReadScheduleOptions {
  sheet?: string;
  headerRow?: number;
  mapping?: ScheduleMapping;
  /** How numeric text dates are read (03/04/2026). Default day first. */
  dateOrder?: DateOrder;
}

const MAX_ACTIVITIES = 5_000;

export async function readScheduleFile(buffer: Buffer, opts: ReadScheduleOptions = {}): Promise<ParsedSchedule> {
  if (looksLikeXml(buffer)) return finish(readMsProjectXml(buffer));
  return finish(await readExcel(buffer, opts));
}

// ---------- Excel ----------

/** Synonyms in priority order; exact matches are tried before "starts with" matches. */
const SYNONYMS: Record<ScheduleField, string[]> = {
  wbs: ["wbs", "wbs code", "wbs no", "outline number", "activity id", "activity code", "task id", "id", "s no", "sl no", "sr no"],
  name: ["activity name", "activity", "task name", "task", "description", "name", "particulars"],
  start: ["planned start", "start", "start date", "plan start", "from"],
  finish: ["planned finish", "finish", "finish date", "end", "end date", "plan finish", "to"],
  duration: ["duration", "original duration", "planned duration", "days"],
  predecessors: ["predecessors", "predecessor", "depends on", "dependencies"],
  owner: ["owner", "responsible", "resource names", "resource", "assigned to", "in charge"],
  location: ["location", "locations", "area"],
  items: ["boq items", "boq item", "boq codes", "boq code", "boq", "items"],
};

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/[:*()]/g, "").trim();

export function suggestScheduleMapping(header: Cell[]): ScheduleMapping {
  const mapping: ScheduleMapping = {};
  const used = new Set<number>();
  const headers = header.map((h) => (h === null ? null : norm(String(h))));
  for (const pass of ["exact", "prefix"] as const) {
    for (const field of SCHEDULE_FIELDS) {
      if (mapping[field] !== undefined) continue;
      outer: for (const syn of SYNONYMS[field]) {
        for (let c = 0; c < headers.length; c++) {
          const h = headers[c];
          if (!h || used.has(c)) continue;
          if (pass === "exact" ? h === syn : h.startsWith(`${syn} `)) {
            mapping[field] = c;
            used.add(c);
            break outer;
          }
        }
      }
    }
  }
  return mapping;
}

function detectScheduleHeader(rows: Cell[][]): { headerRow: number; mapping: ScheduleMapping } | null {
  let best: { headerRow: number; mapping: ScheduleMapping; score: number } | null = null;
  for (let r = 0; r < Math.min(rows.length, 40); r++) {
    const mapping = suggestScheduleMapping(rows[r]!);
    const score = Object.keys(mapping).length;
    if (score >= 3 && mapping.name !== undefined && (mapping.start !== undefined || mapping.finish !== undefined) && (!best || score > best.score)) {
      best = { headerRow: r, mapping, score };
    }
  }
  return best ? { headerRow: best.headerRow, mapping: best.mapping } : null;
}

async function readExcel(buffer: Buffer, opts: ReadScheduleOptions): Promise<ParsedSchedule> {
  const wb = await readWorkbook(buffer, opts.sheet, (rows) => {
    const h = detectScheduleHeader(rows);
    return (h ? Object.keys(h.mapping).length * 100_000 : 0) + rows.length;
  });
  const detected = detectScheduleHeader(wb.rows);
  const headerRow = opts.headerRow ?? detected?.headerRow ?? 0;
  const mapping = opts.mapping ?? (opts.headerRow === undefined || opts.headerRow === detected?.headerRow ? detected?.mapping : undefined) ?? suggestScheduleMapping(wb.rows[headerRow] ?? []);
  const order = opts.dateOrder ?? "day_first";
  const width = Math.max(...wb.rows.slice(headerRow, headerRow + 50).map((r) => r.findLastIndex((c) => c !== null) + 1), 1);
  const base = {
    format: "excel" as const,
    sheets: wb.sheets,
    sheet: wb.sheet,
    headerRow,
    mapping,
    hasLinkColumns: mapping.location !== undefined || mapping.items !== undefined,
    columns: Array.from({ length: width }, (_, i) => ({ index: i, header: wb.rows[headerRow]?.[i] == null ? null : String(wb.rows[headerRow]![i]) })),
  };
  const missing = REQUIRED_SCHEDULE_FIELDS.filter((f) => mapping[f] === undefined);
  if (missing.length) return { ...base, activities: [], issues: [{ row: headerRow + 1, level: "error", message: `Choose the column for: ${missing.join(", ")}` }] };

  const activities: ScheduleActivity[] = [];
  const issues: ScheduleIssue[] = [];
  const get = (row: Cell[], f: ScheduleField) => (mapping[f] === undefined ? null : row[mapping[f]!] ?? null);
  const text = (v: Cell) => (v === null ? null : String(v).replace(/\s+/g, " ").trim() || null);
  for (let r = headerRow + 1; r < wb.rows.length; r++) {
    const row = wb.rows[r]!;
    const rowNo = r + 1;
    const wbsText = wb.texts[r]?.[mapping.wbs!] ?? text(get(row, "wbs"));
    const name = text(get(row, "name"));
    if (!wbsText && !name) continue;
    if (!wbsText) {
      issues.push({ row: rowNo, level: "error", message: "WBS code is missing" });
      continue;
    }
    if (!name) {
      issues.push({ row: rowNo, level: "error", message: `Activity ${wbsText} has no name` });
      continue;
    }
    const dateOf = (f: "start" | "finish") => {
      const v = get(row, f);
      if (v === null) return null;
      const iso = parseDate(v, order);
      if (!iso) issues.push({ row: rowNo, level: "error", message: `Cannot read ${f} date "${v}". Use a date like ${order === "month_first" ? "10-21-2026" : "21-10-2026"}.` });
      return iso;
    };
    const textOf = (f: "start" | "finish") => {
      const v = get(row, f);
      // Real dates arrive as ISO text; only other text needs showing.
      return typeof v === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(v.trim()) ? v.trim() || null : null;
    };
    const start = dateOf("start");
    let fin = dateOf("finish");
    if (start && !fin && get(row, "duration") !== null) {
      const days = parseDuration(get(row, "duration"));
      if (days === null) issues.push({ row: rowNo, level: "error", message: `Cannot read duration "${get(row, "duration")}"` });
      else fin = addDays(start, Math.max(0, Math.ceil(days) - 1));
    }
    const preds: ScheduleActivity["predecessors"] = [];
    const predText = text(get(row, "predecessors"));
    for (const token of predText ? predText.split(/[,;]/).map((t) => t.trim()).filter(Boolean) : []) {
      const p = parsePredecessor(token);
      if (p) preds.push(p);
      else issues.push({ row: rowNo, level: "warning", message: `Predecessor "${token}" not understood; it is skipped` });
    }
    const items = text(get(row, "items"));
    activities.push({
      row: rowNo,
      wbs: String(wbsText).trim(),
      name,
      parentWbs: null,
      isSummary: false,
      start,
      finish: fin,
      startText: textOf("start"),
      finishText: textOf("finish"),
      owner: text(get(row, "owner")),
      predecessors: preds,
      location: text(get(row, "location")),
      itemCodes: items ? items.split(/[,;]/).map((c) => c.trim()).filter(Boolean) : [],
      externalId: null,
    });
    if (activities.length > MAX_ACTIVITIES) throw new Error(`The file has more than ${MAX_ACTIVITIES} activities`);
  }
  return { ...base, activities, issues };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** Reads a date cell. Numeric text is read day first (21-10-2026, as in Indian programmes) or month first. Returns ISO "YYYY-MM-DD" or null. */
export function parseDate(v: Cell, order: DateOrder = "day_first"): string | null {
  if (v === null) return null;
  if (typeof v === "number") {
    // Excel serial date (days since 1899-12-30), only in a plausible range.
    if (v < 20_000 || v > 80_000) return null;
    return new Date(Math.round((v - 25_569) * 86_400_000)).toISOString().slice(0, 10);
  }
  const t = v.trim().replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]{0,6},?\s+(?=\d)/i, "");
  const valid = (y: number, m: number, d: number) => {
    const year = y < 100 ? 2000 + y : y;
    const date = new Date(Date.UTC(year, m - 1, d));
    return date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${year}-${pad(m)}-${pad(d)}` : null;
  };
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(t);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(t);
  if (m) return order === "month_first" ? valid(Number(m[3]), Number(m[1]), Number(m[2])) : valid(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[\s-]+([a-z]{3,9})[\s-,]+(\d{2}|\d{4})$/i.exec(t);
  if (m) {
    const month = MONTHS.indexOf(m[2]!.slice(0, 3).toLowerCase());
    return month < 0 ? null : valid(Number(m[3]), month + 1, Number(m[1]));
  }
  m = /^([a-z]{3,9})[\s-]+(\d{1,2}),?[\s-]+(\d{2}|\d{4})$/i.exec(t);
  if (m) {
    const month = MONTHS.indexOf(m[1]!.slice(0, 3).toLowerCase());
    return month < 0 ? null : valid(Number(m[3]), month + 1, Number(m[2]));
  }
  return null;
}

function parseDuration(v: Cell): number | null {
  if (typeof v === "number") return v >= 0 ? v : null;
  if (v === null) return null;
  const m = /^(\d+(?:\.\d+)?)\s*(d|day|days|w|wk|wks|week|weeks)?\??$/i.exec(v.trim());
  if (!m) return null;
  return Number(m[1]) * (m[2] && /^w/i.test(m[2]) ? 7 : 1);
}

function parsePredecessor(token: string): ScheduleActivity["predecessors"][number] | null {
  const m = /^(.+?)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*(?:d|days?|ed|edays?)?)?$/i.exec(token);
  if (!m || !m[1]) return null;
  const lag = m[4] ? Number(m[4]) * (m[3] === "-" ? -1 : 1) : 0;
  return { wbs: m[1].trim(), kind: (m[2]?.toLowerCase() as DependencyKind) ?? "fs", lagDays: Math.round(lag) };
}

const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

// ---------- MS Project XML ----------

function looksLikeXml(buffer: Buffer): boolean {
  const head = buffer.subarray(0, 1024).toString("utf8").replace(/^\uFEFF/, "").trimStart();
  return head.startsWith("<?xml") || head.startsWith("<Project");
}

/** MS Project link types: 0 FF, 1 FS, 2 SF, 3 SS. */
const LINK_KIND: Record<string, DependencyKind> = { "0": "ff", "1": "fs", "2": "sf", "3": "ss" };
/** LinkLag is in tenths of a minute; MS Project's default working day is 8 hours. */
const LAG_UNITS_PER_DAY = 8 * 60 * 10;

function readMsProjectXml(buffer: Buffer): ParsedSchedule {
  const parser = new XMLParser({
    ignoreAttributes: true,
    parseTagValue: false,
    isArray: (name) => ["Task", "PredecessorLink", "ExtendedAttribute", "Resource", "Assignment"].includes(name),
  });
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(buffer.toString("utf8"));
  } catch {
    throw new Error("This XML file could not be read. Export the schedule from MS Project as XML.");
  }
  const project = doc.Project as Record<string, unknown> | undefined;
  const tasks = (project?.Tasks as { Task?: Record<string, unknown>[] } | undefined)?.Task;
  if (!project || !tasks) throw new Error("This XML file is not an MS Project schedule (no <Project> with <Tasks>).");

  const str = (v: unknown) => (v === undefined || v === null || v === "" ? null : String(v).trim());
  // Custom fields: find the field ids whose alias names a location or BOQ items.
  const fieldAlias = new Map<string, string>();
  for (const ea of (project.ExtendedAttributes as { ExtendedAttribute?: Record<string, unknown>[] } | undefined)?.ExtendedAttribute ?? []) {
    const id = str(ea.FieldID);
    const alias = str(ea.Alias);
    if (id && alias) fieldAlias.set(id, norm(alias));
  }
  const isLocationAlias = (a: string | undefined) => !!a && SYNONYMS.location.includes(a);
  const isItemsAlias = (a: string | undefined) => !!a && SYNONYMS.items.includes(a);

  const resources = new Map<string, string>();
  for (const r of (project.Resources as { Resource?: Record<string, unknown>[] } | undefined)?.Resource ?? []) {
    const uid = str(r.UID);
    const name = str(r.Name);
    if (uid && name) resources.set(uid, name);
  }
  const ownerOf = new Map<string, string>();
  for (const a of (project.Assignments as { Assignment?: Record<string, unknown>[] } | undefined)?.Assignment ?? []) {
    const task = str(a.TaskUID);
    const res = resources.get(str(a.ResourceUID) ?? "");
    if (task && res && !ownerOf.has(task)) ownerOf.set(task, res);
  }

  const issues: ScheduleIssue[] = [];
  const wbsByUid = new Map<string, string>();
  const kept = tasks.filter((t) => str(t.OutlineLevel) !== "0" && str(t.UID) !== "0" && str(t.IsNull) !== "1" && str(t.Name));
  for (const t of kept) wbsByUid.set(str(t.UID)!, str(t.WBS) ?? str(t.OutlineNumber) ?? str(t.ID)!);
  if (kept.length > MAX_ACTIVITIES) throw new Error(`The file has more than ${MAX_ACTIVITIES} activities`);

  const activities = kept.map((t): ScheduleActivity => {
    const uid = str(t.UID)!;
    const row = Number(str(t.ID) ?? 0);
    let location: string | null = null;
    let items: string | null = null;
    for (const ea of (t.ExtendedAttribute as Record<string, unknown>[] | undefined) ?? []) {
      const alias = fieldAlias.get(str(ea.FieldID) ?? "");
      if (isLocationAlias(alias)) location = str(ea.Value);
      if (isItemsAlias(alias)) items = str(ea.Value);
    }
    const predecessors: ScheduleActivity["predecessors"] = [];
    for (const l of (t.PredecessorLink as Record<string, unknown>[] | undefined) ?? []) {
      const pw = wbsByUid.get(str(l.PredecessorUID) ?? "");
      if (!pw) {
        issues.push({ row, level: "warning", message: `Predecessor task ${str(l.PredecessorUID)} not found; it is skipped` });
        continue;
      }
      predecessors.push({ wbs: pw, kind: LINK_KIND[str(l.Type) ?? "1"] ?? "fs", lagDays: Math.round(Number(str(l.LinkLag) ?? 0) / LAG_UNITS_PER_DAY) });
    }
    return {
      row,
      wbs: wbsByUid.get(uid)!,
      name: str(t.Name)!,
      parentWbs: null,
      isSummary: str(t.Summary) === "1",
      start: parseDate(str(t.Start)),
      finish: parseDate(str(t.Finish)),
      startText: null,
      finishText: null,
      owner: ownerOf.get(uid) ?? null,
      predecessors,
      location,
      itemCodes: items ? items.split(/[,;]/).map((c) => c.trim()).filter(Boolean) : [],
      externalId: uid,
    };
  });
  const hasLinkColumns = [...fieldAlias.values()].some((a) => isLocationAlias(a) || isItemsAlias(a));
  return { format: "msproject", activities, issues, hasLinkColumns };
}

// ---------- Common checks ----------

/** Derives hierarchy from dotted WBS codes, fills summary dates from children and validates. */
function finish(parsed: ParsedSchedule): ParsedSchedule {
  const { activities, issues } = parsed;
  const byWbs = new Map<string, ScheduleActivity>();
  for (const a of activities) {
    if (byWbs.has(a.wbs)) issues.push({ row: a.row, level: "error", message: `WBS ${a.wbs} appears more than once` });
    else byWbs.set(a.wbs, a);
  }
  for (const a of activities) {
    for (let p = a.wbs; p.includes("."); ) {
      p = p.slice(0, p.lastIndexOf("."));
      if (byWbs.has(p)) {
        a.parentWbs = p;
        byWbs.get(p)!.isSummary = true;
        break;
      }
    }
  }
  // Summary dates span their children, deepest first so nested summaries are filled bottom-up.
  const depth = (a: ScheduleActivity) => a.wbs.split(".").length;
  for (const s of [...activities].filter((a) => a.isSummary).sort((x, y) => depth(y) - depth(x))) {
    const kids = activities.filter((k) => k.parentWbs === s.wbs);
    const starts = kids.map((k) => k.start).filter((x): x is string => !!x);
    const finishes = kids.map((k) => k.finish).filter((x): x is string => !!x);
    if (starts.length) s.start = starts.sort()[0]!;
    if (finishes.length) s.finish = finishes.sort().at(-1)!;
  }
  for (const a of activities) {
    if (!a.isSummary && (!a.start || !a.finish)) issues.push({ row: a.row, level: "error", message: `Activity ${a.wbs} needs a start and a finish date` });
    else if (!a.isSummary && a.finish! < a.start!) issues.push({ row: a.row, level: "error", message: `Activity ${a.wbs} finishes before it starts` });
    // Summaries can have links too (MS Project); they apply to the activities under them.
    for (const p of a.predecessors) {
      if (!byWbs.has(p.wbs)) issues.push({ row: a.row, level: "warning", message: `Predecessor ${p.wbs} of ${a.wbs} is not in the file; the link is skipped` });
      else if (p.wbs === a.wbs) issues.push({ row: a.row, level: "warning", message: `Activity ${a.wbs} depends on itself; the link is skipped` });
    }
    a.predecessors = a.predecessors.filter((p) => byWbs.has(p.wbs) && p.wbs !== a.wbs);
  }
  for (const loop of dependencyLoops(activities)) {
    issues.push({ row: loop[0]!.row, level: "error", message: `Activities ${loop.map((a) => a.wbs).join(", ")} depend on each other in a loop. Remove one of their links.` });
  }
  for (const a of activities) {
    if (a.isSummary && (a.location || a.itemCodes.length)) {
      issues.push({ row: a.row, level: "warning", message: `Summary ${a.wbs} has location or BOQ links; link the activities under it instead` });
      a.location = null;
      a.itemCodes = [];
    }
  }
  issues.sort((x, y) => x.row - y.row);
  return parsed;
}

/** Groups of activities that depend on each other in a circle (Tarjan's strongly connected components), each in file order. */
function dependencyLoops(activities: ScheduleActivity[]): ScheduleActivity[][] {
  const byWbs = new Map(activities.map((a) => [a.wbs, a]));
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const loops: ScheduleActivity[][] = [];
  let next = 0;
  const visit = (wbs: string) => {
    index.set(wbs, next);
    low.set(wbs, next++);
    stack.push(wbs);
    onStack.add(wbs);
    for (const p of byWbs.get(wbs)?.predecessors ?? []) {
      if (!index.has(p.wbs)) {
        visit(p.wbs);
        low.set(wbs, Math.min(low.get(wbs)!, low.get(p.wbs)!));
      } else if (onStack.has(p.wbs)) low.set(wbs, Math.min(low.get(wbs)!, index.get(p.wbs)!));
    }
    if (low.get(wbs) !== index.get(wbs)) return;
    const group: string[] = [];
    for (let w = stack.pop()!; ; w = stack.pop()!) {
      onStack.delete(w);
      group.push(w);
      if (w === wbs) break;
    }
    if (group.length > 1) loops.push(group.map((w) => byWbs.get(w)!).sort((x, y) => x.row - y.row));
  };
  for (const a of activities) if (!index.has(a.wbs)) visit(a.wbs);
  return loops.sort((x, y) => x[0]!.row - y[0]!.row);
}
