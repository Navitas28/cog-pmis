/**
 * Schedule calculation (domain model 11, ADR 0014): forward and backward pass over finish-to-start, start-to-start,
 * finish-to-finish and start-to-finish links with lag, on a working calendar, with actual dates overriding plan.
 * Pure: no database, no clock. Dates are ISO "YYYY-MM-DD" strings.
 *
 * Time is counted in working days of the calendar. An activity occupies working days [start, finish), so a
 * 5-day activity starting on day 0 finishes at boundary 5 and its last working day is day 4.
 */
import { type CalendarRules, WorkCalendar } from "./calendar";

/** Link types: finish-to-start, start-to-start, finish-to-finish, start-to-finish. */
export type DependencyKind = "fs" | "ss" | "ff" | "sf";

export interface CalcActivity {
  id: string;
  parentId: string | null;
  isSummary: boolean;
  plannedStart: string | null;
  plannedFinish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  /** Share of the work done, 0 to 1, when known (from linked work). Sets the remaining duration of started work. */
  percentDone: number | null;
  /** Finish in the active baseline; delay is measured against it, or against the planned finish without one. */
  baselineFinish: string | null;
}

export interface CalcDependency {
  predecessorId: string;
  successorId: string;
  kind: DependencyKind;
  /** Working days; negative is a lead. */
  lagDays: number;
}

export type ActivityStatus = "not_started" | "in_progress" | "done";

export interface ActivityForecast {
  id: string;
  status: ActivityStatus;
  projectedStart: string | null;
  projectedFinish: string | null;
  /** Total slack in working days: how far the activity can slip without moving the projected project finish. Null once done. */
  slackDays: number | null;
  critical: boolean;
  /** Calendar days the projected (or actual) finish is after the baseline finish; negative when ahead. */
  delayDays: number | null;
  /**
   * The predecessor whose link pushed this work later than it would go on its own (its planned start, the data date,
   * or for started work its remaining duration). Null when nothing pushed it, once done, and on summaries.
   */
  drivenBy: string | null;
}

export interface ScheduleForecast {
  activities: Map<string, ActivityForecast>;
  projectedFinish: string | null;
  /** Calendar days the projected project finish is after the latest baseline (or planned) finish. */
  delayDays: number | null;
  /** Activities on dependency loops; links between them are ignored. Imports refuse loops, so this is normally empty. */
  loopActivityIds: string[];
}

export interface ScheduleInput {
  activities: CalcActivity[];
  dependencies: CalcDependency[];
  calendar: CalendarRules;
  /** The day the forecast is made on: work not yet started cannot start before it. */
  dataDate: string;
}

interface Node {
  a: CalcActivity;
  status: ActivityStatus;
  /** Planned duration in working days, at least 1. */
  dur: number;
  es: number;
  ef: number;
  lf: number;
  /** The predecessor whose link set es (or ef, for started work), when one did. */
  drivenBy: string | null;
}

interface Edge {
  pred: string;
  succ: string;
  kind: DependencyKind;
  lag: number;
}

const DAY = 86_400_000;
const calendarDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
const isoMinusDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) - days * DAY).toISOString().slice(0, 10);
/** The forecast of an activity with nothing to project from (no dates, or a summary over none): not started, no dates. */
const notScheduled = (id: string): ActivityForecast => ({ id, status: "not_started", projectedStart: null, projectedFinish: null, slackDays: null, critical: false, delayDays: null, drivenBy: null });

export function calculateSchedule(input: ScheduleInput): ScheduleForecast {
  const { activities, dataDate } = input;
  const allDates = [dataDate, ...activities.flatMap((a) => [a.plannedStart, a.plannedFinish, a.actualStart, a.actualFinish, a.baselineFinish])].filter((d): d is string => !!d).sort();
  // A margin before the earliest date, so a date on a non-working day can still round down to a working day.
  const cal = new WorkCalendar(input.calendar, isoMinusDays(allDates[0]!, 21));
  const t = cal.indexOf(dataDate, "on_or_after");

  const byId = new Map(activities.map((a) => [a.id, a]));
  const nodes = new Map<string, Node>();
  for (const a of activities) {
    if (a.isSummary) continue;
    const status: ActivityStatus = a.actualFinish ? "done" : a.actualStart ? "in_progress" : "not_started";
    if (status === "not_started" && (!a.plannedStart || !a.plannedFinish)) continue;
    const dur = a.plannedStart && a.plannedFinish ? Math.max(1, cal.workdaysBetween(a.plannedStart, a.plannedFinish)) : 1;
    nodes.set(a.id, { a, status, dur, es: 0, ef: 0, lf: 0, drivenBy: null });
  }

  const edges = expandSummaryLinks(input.dependencies, activities, byId, nodes);
  const order = topologicalOrder([...nodes.keys()], edges);
  const done = new Set<string>();
  const usedOut = new Map<string, Edge[]>();

  // Forward pass: earliest start and finish.
  for (const id of order.ids) {
    const n = nodes.get(id)!;
    const incoming = (edges.into.get(id) ?? []).filter((e) => done.has(e.pred));
    for (const e of incoming) {
      usedOut.set(e.pred, [...(usedOut.get(e.pred) ?? []), e]);
    }
    if (n.status === "done") {
      // Actual dates override everything.
      n.es = cal.indexOf(n.a.actualStart ?? n.a.actualFinish!, "on_or_after");
      n.ef = Math.max(n.es, cal.indexOf(n.a.actualFinish!, "on_or_before") + 1);
    } else if (n.status === "in_progress") {
      // Started work keeps its actual start; the rest runs from the data date and still respects finish links.
      n.es = cal.indexOf(n.a.actualStart!, "on_or_after");
      const elapsed = Math.max(0, t - n.es);
      const remaining = n.a.percentDone !== null ? Math.max(1, Math.ceil(n.dur * (1 - n.a.percentDone) - 1e-9)) : Math.max(1, n.dur - elapsed);
      let ef = Math.max(t, n.es) + remaining;
      for (const e of incoming) {
        const p = nodes.get(e.pred)!;
        const held = e.kind === "ff" ? p.ef + e.lag : e.kind === "sf" ? p.es + e.lag : null;
        if (held !== null && held > ef) {
          ef = held;
          n.drivenBy = e.pred;
        }
      }
      n.ef = ef;
    } else {
      // The planned start acts as "start no earlier than": the forecast never pulls work ahead of plan.
      let es = Math.max(cal.indexOf(n.a.plannedStart!, "on_or_after"), t);
      for (const e of incoming) {
        const p = nodes.get(e.pred)!;
        const held = e.kind === "fs" ? p.ef + e.lag : e.kind === "ss" ? p.es + e.lag : e.kind === "ff" ? p.ef + e.lag - n.dur : p.es + e.lag - n.dur;
        // Only a link that moves the start past the plan and the data date pushes the work.
        if (held > es) {
          es = held;
          n.drivenBy = e.pred;
        }
      }
      n.es = es;
      n.ef = es + n.dur;
    }
    done.add(id);
  }

  // Backward pass: latest finish without moving the projected project finish.
  const projectEnd = Math.max(...[...nodes.values()].map((n) => n.ef));
  for (const id of [...order.ids].reverse()) {
    const n = nodes.get(id)!;
    if (n.status === "done") continue;
    const span = n.ef - n.es;
    let lf = projectEnd;
    for (const e of usedOut.get(id) ?? []) {
      const s = nodes.get(e.succ)!;
      if (s.status === "done") continue;
      const sLs = s.lf - (s.ef - s.es);
      // The links the forward pass applied: started successors only take finish links; started work cannot move its start.
      if (s.status === "not_started" && e.kind === "fs") lf = Math.min(lf, sLs - e.lag);
      if (s.status === "not_started" && e.kind === "ss" && n.status === "not_started") lf = Math.min(lf, sLs - e.lag + span);
      if (e.kind === "ff") lf = Math.min(lf, s.lf - e.lag);
      if (e.kind === "sf" && n.status === "not_started") lf = Math.min(lf, s.lf - e.lag + span);
    }
    n.lf = lf;
  }

  // A finish on a day off really ends on the working day before it, so delay is measured from there.
  const workingFinish = (iso: string) => cal.dateOf(Math.max(0, cal.indexOf(iso, "on_or_before")));
  const delayOf = (finish: string | null, a: CalcActivity) => {
    const reference = a.baselineFinish ?? a.plannedFinish;
    return finish && reference ? calendarDays(workingFinish(reference), finish) : null;
  };
  const out = new Map<string, ActivityForecast>();
  for (const n of nodes.values()) {
    const projectedStart = n.status === "not_started" ? cal.dateOf(n.es) : (n.a.actualStart ?? n.a.actualFinish!);
    const projectedFinish = n.status === "done" ? n.a.actualFinish! : cal.dateOf(n.ef - 1);
    const slackDays = n.status === "done" ? null : n.lf - n.ef;
    out.set(n.a.id, { id: n.a.id, status: n.status, projectedStart, projectedFinish, slackDays, critical: slackDays !== null && slackDays <= 0, delayDays: delayOf(projectedFinish, n.a), drivenBy: n.status === "done" ? null : n.drivenBy });
  }

  // Summaries span their activities.
  const leavesOf = leafIndex(activities);
  for (const a of activities) {
    if (!a.isSummary) continue;
    const kids = (leavesOf.get(a.id) ?? []).map((id) => out.get(id)).filter((f): f is ActivityForecast => !!f);
    if (!kids.length) {
      out.set(a.id, notScheduled(a.id));
      continue;
    }
    const open = kids.filter((k) => k.slackDays !== null).map((k) => k.slackDays!);
    const projectedFinish = kids.map((k) => k.projectedFinish!).sort().at(-1)!;
    out.set(a.id, {
      id: a.id,
      status: kids.every((k) => k.status === "done") ? "done" : kids.some((k) => k.status !== "not_started") ? "in_progress" : "not_started",
      projectedStart: kids.map((k) => k.projectedStart!).sort()[0]!,
      projectedFinish,
      slackDays: open.length ? Math.min(...open) : null,
      critical: kids.some((k) => k.critical),
      delayDays: delayOf(projectedFinish, a),
      drivenBy: null,
    });
  }
  for (const a of activities) {
    if (!out.has(a.id)) out.set(a.id, notScheduled(a.id));
  }

  const leafResults = [...nodes.keys()].map((id) => out.get(id)!);
  const projectedFinish = leafResults.map((r) => r.projectedFinish!).sort().at(-1) ?? null;
  const reference = [...nodes.values()].map((n) => n.a.baselineFinish ?? n.a.plannedFinish).filter((d): d is string => !!d).sort().at(-1);
  return {
    activities: out,
    projectedFinish,
    delayDays: projectedFinish && reference ? calendarDays(workingFinish(reference), projectedFinish) : null,
    loopActivityIds: order.loop,
  };
}

/** Leaf activities under each summary, at any depth. */
function leafIndex(activities: CalcActivity[]): Map<string, string[]> {
  const children = new Map<string, CalcActivity[]>();
  for (const a of activities) if (a.parentId) children.set(a.parentId, [...(children.get(a.parentId) ?? []), a]);
  const out = new Map<string, string[]>();
  const leaves = (id: string): string[] => {
    const cached = out.get(id);
    if (cached) return cached;
    const list = (children.get(id) ?? []).flatMap((c) => (c.isSummary ? leaves(c.id) : [c.id]));
    out.set(id, list);
    return list;
  };
  for (const a of activities) if (a.isSummary) leaves(a.id);
  return out;
}

/**
 * Links on summaries apply to the activities under them: a summary predecessor stands for each of its activities,
 * a summary successor passes the link to each of its activities. Links between a summary and its own activities are ignored.
 */
function expandSummaryLinks(deps: CalcDependency[], activities: CalcActivity[], byId: Map<string, CalcActivity>, nodes: Map<string, Node>) {
  const leavesOf = leafIndex(activities);
  const ancestors = (id: string) => {
    const out = new Set<string>();
    for (let p = byId.get(id)?.parentId; p && !out.has(p); p = byId.get(p)?.parentId) out.add(p);
    return out;
  };
  const expand = (id: string) => (byId.get(id)?.isSummary ? (leavesOf.get(id) ?? []) : [id]).filter((x) => nodes.has(x));
  const into = new Map<string, Edge[]>();
  const from = new Map<string, Edge[]>();
  for (const d of deps) {
    if (d.predecessorId === d.successorId || ancestors(d.successorId).has(d.predecessorId) || ancestors(d.predecessorId).has(d.successorId)) continue;
    for (const pred of expand(d.predecessorId)) {
      for (const succ of expand(d.successorId)) {
        if (pred === succ) continue;
        const e = { pred, succ, kind: d.kind, lag: d.lagDays };
        into.set(succ, [...(into.get(succ) ?? []), e]);
        from.set(pred, [...(from.get(pred) ?? []), e]);
      }
    }
  }
  return { into, from };
}

/** Kahn's order. Activities on loops come last, in input order, and their loop links are ignored. */
function topologicalOrder(ids: string[], edges: { into: Map<string, Edge[]>; from: Map<string, Edge[]> }) {
  const indegree = new Map(ids.map((id) => [id, (edges.into.get(id) ?? []).length]));
  const queue = ids.filter((id) => indegree.get(id) === 0);
  const ordered: string[] = [];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    ordered.push(id);
    for (const e of edges.from.get(id) ?? []) {
      const left = indegree.get(e.succ)! - 1;
      indegree.set(e.succ, left);
      if (left === 0) queue.push(e.succ);
    }
  }
  const placed = new Set(ordered);
  const loop = ids.filter((id) => !placed.has(id));
  return { ids: [...ordered, ...loop], loop };
}
