/**
 * The schedule's rules for imported activity rows (domain model 11, ADR 0014), without a database: how predecessors,
 * durations and outline codes are read and written, and the prepare step of the activity import that turns rows into
 * the values the schedule stores. The import adapter (activity-import.adapter.ts) feeds it the file's rows and the
 * project's activities.
 */
import type { ImportIssue } from "@pmis/shared";
import type { Label } from "../imports/adapter";
import type { DependencyKind } from "./schedule-calc";

export interface Predecessor {
  wbs: string;
  kind: DependencyKind;
  lagDays: number;
}

/** "1.2", "1.2SS", "1.2FS+2d", "1.2 FF - 1 day": a predecessor written MS Project style. Null when it cannot be read. */
export function parsePredecessor(token: string): Predecessor | null {
  const m = /^(.+?)\s*(FS|SS|FF|SF)?\s*(?:([+-])\s*(\d+(?:\.\d+)?)\s*(?:d|days?|ed|edays?)?)?$/i.exec(token.trim());
  if (!m || !m[1]) return null;
  const lag = m[4] ? Number(m[4]) * (m[3] === "-" ? -1 : 1) : 0;
  return { wbs: m[1].trim(), kind: (m[2]?.toLowerCase() as DependencyKind | undefined) ?? "fs", lagDays: Math.round(lag) || 0 };
}

/** A predecessor as the schedule writes it: "1.2" for finish-to-start without lag, else "1.2SS+2d". */
export function formatPredecessor(p: Predecessor): string {
  const kind = p.kind.toUpperCase();
  return `${p.wbs}${kind === "FS" && !p.lagDays ? "" : kind}${p.lagDays > 0 ? `+${p.lagDays}d` : p.lagDays < 0 ? `${p.lagDays}d` : ""}`;
}

/** Outline codes in outline order: 1.2 before 1.10, numbers before text. */
export function compareWbs(a: string, b: string): number {
  const x = a.split(".");
  const y = b.split(".");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] === undefined) return -1;
    if (y[i] === undefined) return 1;
    const nx = /^\d+$/.test(x[i]!) ? Number(x[i]) : NaN;
    const ny = /^\d+$/.test(y[i]!) ? Number(y[i]) : NaN;
    const c = !Number.isNaN(nx) && !Number.isNaN(ny) ? nx - ny : x[i]!.localeCompare(y[i]!);
    if (c) return c;
  }
  return 0;
}

/** Predecessors as the schedule shows them, in outline order of their codes. */
export function predecessorList(preds: readonly Predecessor[]): string[] {
  return [...preds].sort((a, b) => compareWbs(a.wbs, b.wbs)).map(formatPredecessor);
}

/** Predecessors as one text, or null for none: the form exports write and imports compare. */
export function predecessorsText(preds: readonly Predecessor[]): string | null {
  return preds.length ? predecessorList(preds).join(", ") : null;
}

/** Predecessors read back from their text (as predecessorsText writes it). */
export function predecessorsOf(text: unknown): Predecessor[] {
  if (text === null || text === undefined || text === "") return [];
  return String(text)
    .split(/[,;]/)
    .map((t) => parsePredecessor(t))
    .filter((p): p is Predecessor => !!p);
}

/** "10", "10 days", "2w", "3.5d": a duration in calendar days. Null when it cannot be read. */
export function parseDuration(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? v : null;
  if (v === null || v === undefined) return null;
  const m = /^(\d+(?:\.\d+)?)\s*(d|day|days|w|wk|wks|week|weeks)?\??$/i.exec(String(v).trim());
  if (!m) return null;
  return Number(m[1]) * (m[2] && /^w/i.test(m[2]) ? 7 : 1);
}

const DAY = 86_400_000;
export const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
/** Calendar days an activity takes, both ends counted. */
export const daysBetween = (start: string, finish: string) => Math.round((Date.parse(`${finish}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY) + 1;

/** BOQ item codes as one comma-separated text, or null. */
export function itemsText(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const codes = String(v)
    .split(/[,;]/)
    .map((c) => c.trim())
    .filter(Boolean);
  return codes.length ? codes.join(", ") : null;
}

/** A WBS code as codes match: trimmed, in any case. */
export const wbsKey = (wbs: unknown) => String(wbs ?? "").trim().toLowerCase();
const key = wbsKey;
/** A value as text, or null when empty. */
/**
 * The code people see for an activity: its WBS, except for a summary made from a Primavera P6 WBS node, whose WBS is
 * the node's stable key ("WBS:5001", which re-imports match by) and which shows the node's WBS code ("TWR-01.SUB").
 */
export const activityCode = (a: { wbs: string; sourceFields?: { wbsCode?: string } | null }) => a.sourceFields?.wbsCode || a.wbs;

export const textOrNull = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));
const str = textOrNull;

/** The parent of a code among the codes there are: the longest dotted prefix that is one of them. */
export function parentWbs(wbs: string, has: (k: string) => boolean): string | null {
  for (let p = wbs; p.includes("."); ) {
    p = p.slice(0, p.lastIndexOf("."));
    if (has(key(p))) return p;
  }
  return null;
}

/** An activity of an outline: its code, and the code of the parent it names (a P6 WBS node), if any. */
export interface OutlineNode {
  wbs: string;
  parent: string | null;
}

/**
 * The outline of a schedule: each activity's parent, by key (wbsKey), or null at the top. An activity's parent is
 * the one it names when that is another activity of the outline and not one of its dotted ancestors (P6 activities
 * under their WBS nodes, whatever their Activity IDs look like); otherwise the longest dotted prefix of its code that
 * is an activity ("1.2" for "1.2.3"). A parent that is an ancestor of the code is always worked out from the code, so
 * a stored parent that came from the code follows the codes. Named parents that would put activities under each other
 * in a loop are not followed (dotted codes cannot loop); `loops` lists those activities.
 */
export function outlineParents(nodes: ReadonlyMap<string, OutlineNode>): { parents: Map<string, string | null>; loops: string[] } {
  const has = (k: string) => nodes.has(k);
  const dotted = (n: OutlineNode) => {
    const p = parentWbs(n.wbs, has);
    return p ? key(p) : null;
  };
  const parents = new Map<string, string | null>();
  const named = new Set<string>();
  for (const [k, n] of nodes) {
    const p = n.parent ? key(n.parent) : null;
    if (p && p !== k && nodes.has(p) && !k.startsWith(`${p}.`)) {
      parents.set(k, p);
      named.add(k);
    } else parents.set(k, dotted(n));
  }
  // Named parents in a loop fall back to their codes, until no loop is left (each round only drops named parents).
  const loops = new Set<string>();
  for (let found = true; found; ) {
    found = false;
    for (const start of named) {
      if (loops.has(start)) continue;
      const path: string[] = [];
      for (let k: string | null = start; k; k = parents.get(k) ?? null) {
        const at = path.indexOf(k);
        if (at >= 0) {
          for (const x of path.slice(at)) {
            if (!named.has(x) || loops.has(x)) continue;
            loops.add(x);
            parents.set(x, dotted(nodes.get(x)!));
            found = true;
          }
          break;
        }
        path.push(k);
      }
    }
  }
  return { parents, loops: [...loops] };
}

/** Depth of every activity of an outline (0 at the top), from outlineParents. */
export function outlineDepths(parents: ReadonlyMap<string, string | null>): Map<string, number> {
  const depths = new Map<string, number>();
  const depth = (k: string): number => {
    const known = depths.get(k);
    if (known !== undefined) return known;
    const p = parents.get(k);
    const d = p ? depth(p) + 1 : 0;
    depths.set(k, d);
    return d;
  };
  for (const k of parents.keys()) depth(k);
  return depths;
}

/** Groups of codes that depend on each other in a circle (Tarjan's strongly connected components). */
export function dependencyLoops(preds: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const loops: string[][] = [];
  let next = 0;
  const visit = (v: string) => {
    index.set(v, next);
    low.set(v, next++);
    stack.push(v);
    onStack.add(v);
    for (const p of preds.get(v) ?? []) {
      if (!preds.has(p)) continue;
      if (!index.has(p)) {
        visit(p);
        low.set(v, Math.min(low.get(v)!, low.get(p)!));
      } else if (onStack.has(p)) low.set(v, Math.min(low.get(v)!, index.get(p)!));
    }
    if (low.get(v) !== index.get(v)) return;
    const group: string[] = [];
    for (let w = stack.pop()!; ; w = stack.pop()!) {
      onStack.delete(w);
      group.push(w);
      if (w === v) break;
    }
    if (group.length > 1) loops.push(group);
  };
  for (const v of preds.keys()) if (!index.has(v)) visit(v);
  return loops;
}

/** A file row as the prepare step gets it: validated values by field key (only mapped fields), and its issues. */
export interface ActivityRowIn {
  rowNumber: number;
  row: Record<string, unknown>;
  issues: ImportIssue[];
}

/** What linking an activity to a location and BOQ items finds: the allocations, and an error for the row or a warning. */
export interface LinkCheck {
  allocationIds?: string[];
  error?: { field: "location" | "boqItems"; message: string };
  warning?: string;
}

/** One link of an activity to an allocation, with its weight (C6). */
export interface WorkLink {
  allocationId: string;
  weight: string;
}

/**
 * The links of an activity as one text ("<allocation id>:<weight>, ..." by id), or null for none: how an import
 * compares the work an activity is linked to, and how a revert gets the links back as they were.
 */
export function linkedWorkText(links: readonly WorkLink[]): string | null {
  return links.length ? [...links].sort((a, b) => a.allocationId.localeCompare(b.allocationId)).map((l) => `${l.allocationId}:${Number(l.weight)}`).join(", ") : null;
}

/** Links read back from their text (as linkedWorkText writes it). */
export function linkedWorkOf(text: unknown): WorkLink[] {
  if (text === null || text === undefined || text === "") return [];
  return String(text)
    .split(", ")
    .map((t) => {
      const [allocationId, weight] = t.split(":");
      return { allocationId: allocationId!, weight: weight ?? "1" };
    });
}

export interface PrepareOptions {
  label: Label;
  /** Checks a leaf activity's location and BOQ items against the project. */
  links?: (location: string | null, items: string[], wbs: string) => LinkCheck;
  /** The project's start and finish dates (yyyy-mm-dd), to warn about activities planned outside them. */
  projectDates?: { start: string | null; finish: string | null };
  /** Shows a yyyy-mm-dd date in messages. */
  formatDate?: (d: string) => string;
}

/**
 * The activity import's prepare step. On the outline of the project's activities with the file's rows laid over
 * them (parents as outlineParents works them out; an activity with activities under it is a summary):
 * - a finish is worked out from a duration where the file gives none (calendar days, both ends counted), and a
 *   mapped duration is written as the days between the dates, so it compares with what is saved;
 * - activities need a start and a finish, in that order; summaries take the span of their activities;
 * - predecessors are read, kept when they name an activity of the file or the project (other than itself), and
 *   written in one form; links that cannot be kept are warnings;
 * - a parent a row names (P6 WBS node) is another activity of the file or the project, written as its code; parents
 *   that put activities under each other in a loop are errors;
 * - activities that depend on each other in a loop are errors, because the schedule cannot order them;
 * - links to locations and BOQ items are checked and resolved to the allocations they name (`linkedWork`); a
 *   summary's are dropped with a warning.
 * A row that fails is not imported, so the rules run again without it until no further row fails.
 * Changes `row` and `issues` of the rows; returns the warnings.
 */
export function prepareActivities(rows: ActivityRowIn[], existing: readonly { id: string; values: Record<string, unknown> }[], opts: PrepareOptions): string[] {
  const A = opts.label("activity", "one");
  const As = opts.label("activity", "many").toLowerCase();
  const fail = (r: ActivityRowIn, field: string, message: string) => r.issues.push({ field, column: null, message });
  const old = new Map(existing.map((e) => [key(e.values.wbs), e.values]));

  // Cell-level reading first: durations, item lists. These do not depend on other rows.
  const given = new Map<ActivityRowIn, { predecessors: string | null; finish: boolean }>();
  for (const r of rows) {
    const v = r.row;
    given.set(r, { predecessors: "predecessors" in v ? str(v.predecessors) : null, finish: "plannedFinish" in v && v.plannedFinish !== null });
    if ("boqItems" in v) v.boqItems = itemsText(v.boqItems);
    if ("duration" in v && v.duration !== null && parseDuration(v.duration) === null) fail(r, "duration", `Duration "${v.duration}" is not a number of days, such as 10, 10 days or 2w.`);
  }
  const origin = new Map(rows.map((r) => [r, { ...r.row }]));

  let warnings: string[] = [];
  for (let round = 0; round < rows.length + 2; round++) {
    warnings = [];
    const live = rows.filter((r) => !r.issues.length);
    for (const r of live) reset(r.row, origin.get(r)!);

    // The outline: the project's activities with the live rows over them.
    const node = new Map<string, { wbs: string; values: Record<string, unknown>; row: ActivityRowIn | null }>();
    for (const [k, values] of old) node.set(k, { wbs: String(values.wbs), values, row: null });
    for (const r of live) {
      const k = key(r.row.wbs);
      node.set(k, { wbs: String(r.row.wbs), values: { ...(old.get(k) ?? {}), ...r.row }, row: r });
    }
    // A parent a row names must be another activity of the file or the schedule, and not put activities in a loop.
    for (const r of live) {
      if (!("parent" in r.row) || str(r.row.parent) === null) continue;
      const wbs = String(r.row.wbs);
      const target = node.get(key(r.row.parent));
      if (!target) fail(r, "parent", `Parent ${str(r.row.parent)} of ${A.toLowerCase()} ${wbs} is neither in the file nor in the ${opts.label("schedule", "one").toLowerCase()}.`);
      else if (key(target.wbs) === key(wbs)) fail(r, "parent", `${A} ${wbs} cannot be its own parent.`);
      else r.row.parent = node.get(key(wbs))!.values.parent = target.wbs;
    }
    if (rows.some((r) => r.issues.length && live.includes(r))) continue;
    const outline = outlineParents(new Map([...node].map(([k, n]) => [k, { wbs: n.wbs, parent: str(n.values.parent) }])));
    const inLoop = outline.loops.map((k) => node.get(k)!).filter((n) => n.row);
    for (const n of inLoop) fail(n.row!, "parent", `${opts.label("activity", "many")} ${outline.loops.map((k) => node.get(k)!.wbs).sort(compareWbs).join(", ")} are under each other in a loop. Change one of their parents.`);
    if (inLoop.length) continue;
    const children = new Map<string, string[]>();
    for (const [k, p] of outline.parents) if (p) children.set(p, [...(children.get(p) ?? []), k]);
    const isSummary = (k: string) => children.has(k);

    // Finish from duration, then the dates every activity needs.
    for (const r of live) {
      const v = r.row;
      const n = node.get(key(v.wbs))!;
      const days = "duration" in v ? parseDuration(v.duration) : null;
      const start = str(n.values.plannedStart);
      if (start && days !== null && !given.get(r)!.finish) {
        v.plannedFinish = addDays(start, Math.max(0, Math.ceil(days) - 1));
        n.values.plannedFinish = v.plannedFinish;
      }
      if (isSummary(key(v.wbs))) continue;
      const finish = str(n.values.plannedFinish);
      if (!start || !finish) fail(r, start ? "plannedFinish" : "plannedStart", `${A} ${n.wbs} needs a start and a finish date.`);
      else if (finish < start) fail(r, "plannedFinish", `${A} ${n.wbs} finishes before it starts.`);
    }
    if (rows.some((r) => r.issues.length && live.includes(r))) continue;

    // Predecessors, kept when they name another activity of the outline.
    const preds = new Map<string, string[]>();
    for (const [k, n] of node) if (!n.row || !("predecessors" in n.row.row)) preds.set(k, predecessorsOf(n.values.predecessors).map((p) => key(p.wbs)));
    for (const r of live) {
      if (!("predecessors" in r.row)) continue;
      const wbs = String(r.row.wbs);
      const kept: Predecessor[] = [];
      const text = given.get(r)!.predecessors;
      for (const token of text ? text.split(/[,;]/).map((t) => t.trim()).filter(Boolean) : []) {
        const p = parsePredecessor(token);
        const target = p ? node.get(key(p.wbs)) : undefined;
        if (!p) warnings.push(`Row ${r.rowNumber}: predecessor "${token}" is not understood; it is skipped.`);
        else if (!target) warnings.push(`Row ${r.rowNumber}: predecessor ${p.wbs} of ${wbs} is neither in the file nor in the ${opts.label("schedule", "one").toLowerCase()}; the link is skipped.`);
        else if (key(p.wbs) === key(wbs)) warnings.push(`Row ${r.rowNumber}: ${A.toLowerCase()} ${wbs} depends on itself; the link is skipped.`);
        else if (!kept.some((x) => key(x.wbs) === key(p.wbs))) kept.push({ ...p, wbs: target.wbs });
      }
      r.row.predecessors = predecessorsText(kept);
      preds.set(key(wbs), kept.map((p) => key(p.wbs)));
    }
    for (const loop of dependencyLoops(preds)) {
      const inFile = loop.map((k) => node.get(k)!).filter((n) => n.row);
      if (!inFile.length) continue;
      const codes = loop.map((k) => node.get(k)!.wbs).sort(compareWbs);
      for (const n of inFile) fail(n.row!, "predecessors", `${opts.label("activity", "many")} ${codes.join(", ")} depend on each other in a loop. Remove one of their links.`);
    }
    if (rows.some((r) => r.issues.length && live.includes(r))) continue;

    // Links: a summary has none of its own; a leaf's are checked against the project.
    for (const r of live) {
      const v = r.row;
      const wbs = String(v.wbs);
      if (isSummary(key(wbs))) {
        if ((v.location ?? null) !== null || (v.boqItems ?? null) !== null) {
          warnings.push(`Row ${r.rowNumber}: summary ${wbs} has ${opts.label("location", "one").toLowerCase()} or ${opts.label("boq_item", "one")} links; link the ${As} under it instead.`);
        }
        if ("location" in v) v.location = null;
        if ("boqItems" in v) v.boqItems = null;
        if (opts.links && ("location" in v || "boqItems" in v)) v.linkedWork = null;
        continue;
      }
      if (!opts.links || !("location" in v || "boqItems" in v)) continue;
      const n = node.get(key(wbs))!;
      const location = str(n.values.location);
      const items = itemsText(n.values.boqItems)?.split(", ") ?? [];
      const res = location || items.length ? opts.links(location, items, wbs) : { allocationIds: [] };
      if (res.error) fail(r, res.error.field, res.error.message);
      if (res.warning) warnings.push(`Row ${r.rowNumber}: ${res.warning}`);
      // The work the columns name now, so work assigned since the last import is linked too; kept links keep their weight.
      const weights = new Map(linkedWorkOf(n.values.linkedWork).map((l) => [l.allocationId, l.weight]));
      v.linkedWork = linkedWorkText((res.allocationIds ?? []).map((allocationId) => ({ allocationId, weight: weights.get(allocationId) ?? "1" })));
    }
    if (rows.some((r) => r.issues.length && live.includes(r))) continue;

    // Summaries span their activities, deepest first so nested summaries are filled bottom-up.
    const depths = outlineDepths(outline.parents);
    for (const k of [...children.keys()].sort((x, y) => depths.get(y)! - depths.get(x)!)) {
      const n = node.get(k)!;
      const kids = children.get(k)!.map((c) => node.get(c)!.values);
      const starts = kids.map((c) => str(c.plannedStart)).filter((x): x is string => !!x).sort();
      const finishes = kids.map((c) => str(c.plannedFinish)).filter((x): x is string => !!x).sort();
      n.values.plannedStart = starts[0] ?? null;
      n.values.plannedFinish = finishes.at(-1) ?? null;
      if (n.row) {
        n.row.row.plannedStart = n.values.plannedStart;
        n.row.row.plannedFinish = n.values.plannedFinish;
      }
    }
    // A mapped duration says what the dates say.
    for (const r of live) {
      if (!("duration" in r.row)) continue;
      const v = node.get(key(r.row.wbs))!.values;
      const start = str(v.plannedStart);
      const finish = str(v.plannedFinish);
      r.row.duration = start && finish ? String(daysBetween(start, finish)) : null;
    }
    break;
  }
  // Rows that failed keep the values the file gave.
  for (const r of rows) if (r.issues.length) reset(r.row, origin.get(r)!);
  return [...warnings, ...outsideProject(rows.filter((r) => !r.issues.length), opts)];
}

/** Puts a row's values back to what they were, dropping fields derived since. */
function reset(row: Record<string, unknown>, to: Record<string, unknown>) {
  for (const k of Object.keys(row)) if (!(k in to)) delete row[k];
  Object.assign(row, to);
}

/**
 * One warning each for activities (not summaries) that start before the project starts or finish after it ends, naming the furthest
 * one. A warning, not an error: programmes are often drawn before the contract dates are settled.
 */
function outsideProject(rows: readonly ActivityRowIn[], opts: PrepareOptions): string[] {
  const { start, finish } = opts.projectDates ?? {};
  const fmt = opts.formatDate ?? ((d: string) => d);
  const As = (n: number) => opts.label("activity", n === 1 ? "one" : "many").toLowerCase();
  // Summaries span their activities, so only activities are counted.
  const codes = rows.map((r) => key(r.row.wbs));
  const leaves = rows.filter((r) => !codes.some((c) => c.startsWith(`${key(r.row.wbs)}.`)));
  const out: string[] = [];
  const check = (field: "plannedStart" | "plannedFinish", limit: string | null | undefined, outside: (d: string) => boolean, text: string) => {
    if (!limit) return;
    const hits = leaves.map((r) => ({ wbs: str(r.row.wbs), d: str(r.row[field]) })).filter((x): x is { wbs: string; d: string } => !!x.wbs && !!x.d && outside(x.d));
    if (!hits.length) return;
    const far = hits.reduce((a, b) => (field === "plannedStart" ? (b.d < a.d ? b : a) : b.d > a.d ? b : a));
    const verb = field === "plannedStart" ? (hits.length === 1 ? "starts" : "start") : hits.length === 1 ? "finishes" : "finish";
    out.push(`${hits.length} ${As(hits.length)} ${verb} ${text} ${fmt(limit)}; the ${field === "plannedStart" ? "earliest" : "latest"} is ${far.wbs} on ${fmt(far.d)}. Check the dates in the file or the project's dates.`);
  };
  check("plannedStart", start, (d) => d < start!, "before the project starts on");
  check("plannedFinish", finish, (d) => d > finish!, "after the project ends on");
  return out;
}
