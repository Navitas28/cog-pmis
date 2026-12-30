import { can, decimal, formatChainageRange, sees, MODULE_KEYS, MODULES, type ModuleKey, SENSITIVITY_TAGS, STATUTORY_APPROVAL_STATUS_NAMES, STATUTORY_APPROVAL_STATUSES, VARIATION_STATUSES } from "@pmis/shared";
import { z } from "zod";
import { ApprovalsController } from "../../../approvals/approvals.controller";
import { BillsController } from "../../../billing/billing.controller";
import { BoqController } from "../../../boq/boq.controller";
import { CashFlowController } from "../../../cashflow/cash-flow.controller";
import type { RequestContext } from "../../../common/request-context";
import { DailyReportController } from "../../../daily-report/daily-report.controller";
import { DesignController } from "../../../design/design.controller";
import { GapsController } from "../../../gaps/gaps.controller";
import { HomeController, ProjectHomeController } from "../../../home/home.controller";
import { LocationsController } from "../../../locations/locations.controller";
import { ObservationsController } from "../../../observations/observations.controller";
import { PeriodsController } from "../../../periods/periods.controller";
import { ItemPositionController } from "../../../position/item-position.controller";
import {
  ClientInvoicesController,
  ClientOrdersController,
  ClientPaymentsController,
  ExpensesController,
  PurchaseRequestsController,
  VendorInvoicesController,
  VendorOrdersController,
  VendorPaymentsController,
} from "../../../procurement/procurement.controller";
import { LookupsController, ProjectsController } from "../../../projects/projects.controller";
import { ProgressController } from "../../../progress/progress.controller";
import { RolesController } from "../../../roles/roles.controller";
import { ScheduleController } from "../../../schedule/schedule.controller";
import { SnagsController } from "../../../snags/snags.controller";
import { StatutoryController } from "../../../statutory/statutory.controller";
import { TasksController } from "../../../tasks/tasks.controller";
import { VariationsController } from "../../../variations/variations.controller";
import type { Type } from "@nestjs/common";
import { AssistantError, isTold, type Operation, type OpResult, type Row } from "../../core/pack";
import { mentions, plain } from "../../core/shape";
import type { EndpointReader } from "../../endpoint-reader";

export interface ProjectRef {
  id: string;
  code: string;
  name: string;
}

/** Who is asking, what they may see and the project on their screen. */
export interface PmisContext {
  caller: RequestContext;
  reader: EndpointReader;
  label: (key: string, form?: "one" | "many") => string;
  today: string;
  /** Every project this person can open. */
  projects: ProjectRef[];
  project: ProjectRef | null;
}

/** The project meant: by code or name among those this person can open, else the one on screen, else their only one. */
export function findProject(ctx: PmisContext, wanted?: string): ProjectRef {
  const names = ctx.projects.map((p) => `${p.name} (${p.code})`).join("; ");
  if (!wanted) {
    const only = ctx.project ?? (ctx.projects.length === 1 ? ctx.projects[0] : undefined);
    if (only) return only;
    throw new AssistantError(names ? `Name the project. It can be one of: ${names}` : "There is no project you can open");
  }
  const w = plain(wanted);
  const exact = ctx.projects.filter((p) => p.id === wanted || plain(p.code) === w || plain(p.name) === w);
  const found = exact.length ? exact : ctx.projects.filter((p) => w.length > 2 && plain(p.name).includes(w));
  if (found.length === 1) return found[0]!;
  throw new AssistantError(`${found.length ? "Several projects match" : "No project you can open is called"} "${wanted}". It can be one of: ${names}`);
}

/** Money as a number with two decimals, for showing only: sums are made with `total`. Null stays null: hidden or not recorded, never zero. */
const money = (v: string | number | null | undefined) => (v === null || v === undefined ? null : Number(Number(v).toFixed(2)));
/** An exact sum; null as soon as one part is hidden from this person. */
const total = (values: (string | number | null | undefined)[]) => (values.some((v) => v === null || v === undefined) ? null : money(decimal.sum(values.map((v) => (typeof v === "number" ? v.toFixed(2) : v!)))));
const round1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
const day = (at: string | null | undefined) => at?.slice(0, 10) ?? null;
const countBy = (values: (string | null)[]) => Object.fromEntries([...new Set(values)].map((v) => [v ?? "none", values.filter((x) => x === v).length]));

/** Columns with a value in no row are left out: nothing is recorded there, or this role does not see it. */
function result(title: string, rows: Row[], columns: Record<string, string>, canExport: boolean, facts?: object): OpResult {
  return { title, rows, columns: Object.fromEntries(Object.entries(columns).filter(([k]) => rows.some((r) => r[k] !== null && r[k] !== undefined))), facts, canExport };
}

const common = {
  project: z.string().trim().min(1).max(200).optional(),
  search: z.string().trim().min(1).max(100).optional(),
  table: z.boolean().optional(),
};
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "must be YYYY-MM-DD");
const isoMonth = z.string().regex(/^\d{4}-\d{2}$/, "must be YYYY-MM");

/** Keeps the rows that mention the words searched for, in any of their columns. */
const searched = <R extends Row>(rows: R[], search?: string) => (search ? rows.filter((r) => mentions(Object.values(r).filter((v) => typeof v === "string").join(" | "), search)) : rows);

/** Where a location is, from the top down, so it is found by the names of the places it is in. */
function trails(nodes: { id: string; parentId: string | null; name: string }[]): Map<string, string> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const trail = (id: string | null): string[] => {
    const n = id === null ? undefined : byId.get(id);
    return n ? [...trail(n.parentId), n.name] : [];
  };
  return new Map(nodes.map((n) => [n.id, trail(n.id).join(" > ")]));
}
/** The trails of a project's locations; empty for a role that does not see them, whose rows keep the plain name. */
const trailsOf = async ({ reader, caller }: PmisContext, projectId: string) =>
  reader.allowed(caller, LocationsController, "list") ? trails(await reader.read(caller, LocationsController, "list", projectId)) : new Map<string, string>();
/** The part of a linear work an entry covers. */
const stretch = (x: { fromChainage: string | number | null; toChainage: string | number | null; side?: string | null }) => (x.fromChainage === null || x.toChainage === null ? null : formatChainageRange(Number(x.fromChainage), Number(x.toChainage), x.side));

const EVERY = "all";
/**
 * One read for every project this person can open, with the project on each row.
 * shortcut: one project after another, so it takes longer with each; add endpoints for all projects when a company runs more than about 50.
 */
async function everyProject(ctx: PmisContext, run: (ctx: PmisContext) => Promise<OpResult>): Promise<OpResult> {
  const read: { project: ProjectRef; r: OpResult }[] = [];
  const failed: { project: string; why: string }[] = [];
  let first: unknown;
  for (const project of ctx.projects) {
    try {
      read.push({ project, r: await run({ ...ctx, project }) });
    } catch (e) {
      if (!isTold(e)) throw e;
      first ??= e;
      failed.push({ project: project.name, why: e.message });
    }
  }
  if (!read.length) throw first ?? new AssistantError("There is no project you can open");
  const one = read[0]!;
  return {
    title: one.r.title.replace(` - ${one.project.name}`, ""),
    rows: read.flatMap(({ project, r }) => r.rows.map((row) => ({ project: project.name, ...row }))),
    columns: { project: ctx.label("project"), ...Object.assign({}, ...read.map(({ r }) => r.columns)) },
    canExport: read.every(({ r }) => r.canExport),
    facts: { each_project: read.map(({ project, r }) => ({ project: project.name, rows: r.rows.length, ...(r.facts as object) })), ...(failed.length ? { not_read: failed } : {}) },
    photos: read.every(({ r }) => r.photos) ? read.flatMap(({ r }) => r.photos!) : undefined,
  };
}

/** The one project named, or every one this person can open. */
const projectsAsked = (ctx: PmisContext, wanted?: string) => (wanted ? [findProject(ctx, wanted)] : ctx.projects);
/**
 * One read after another, so a question never takes the whole connection pool from the screens.
 * shortcut: a read per project, add endpoints for all projects when a company runs more than about 50 (shortcut 174).
 */
async function inTurn<T, R>(list: T[], read: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (const x of list) out.push(await read(x));
  return out;
}

type Endpoint = [controller: Type, method: string];

/** An operation is allowed to whoever may call the endpoints it reads (one of them is enough). */
function operation<S extends z.ZodRawShape>(def: {
  describe: string;
  /** The keys of its rows, separated by spaces. */
  columns: string;
  reads: Endpoint[];
  /** It reads one project, so project "all" reads each in turn. */
  perProject?: boolean;
  args: S;
  run: (ctx: PmisContext, args: z.output<z.ZodObject<S>>) => Promise<OpResult>;
}): Operation<PmisContext> {
  return {
    describe: def.describe,
    columns: [...(def.perProject ? ["project"] : []), ...def.columns.split(" ")],
    schema: z.strictObject(def.args),
    allowed: (ctx) => def.reads.some(([c, m]) => ctx.reader.allowed(ctx.caller, c, m as never)),
    run(ctx, args) {
      const a = args as z.output<z.ZodObject<S>> & { project?: string };
      // Without a project the others already cover every one, so "all" is read as none rather than as a name.
      if (!def.perProject) return def.run(ctx, a.project?.toLowerCase() === EVERY ? { ...a, project: undefined } : a);
      if (a.project?.toLowerCase() !== EVERY) return def.run(ctx, a);
      return everyProject(ctx, (one) => def.run(one, { ...a, project: one.project!.id }));
    },
  };
}

const COMMERCIAL = ["purchase_requests", "vendor_orders", "vendor_invoices", "vendor_payments", "expenses", "client_orders", "client_invoices", "client_payments"] as const;

/** A commercial record in one shape: who, when, what state and how much. */
interface CommercialRow {
  code: string | null;
  kind: string | null;
  about: string | null;
  party: string | null;
  reference: string | null;
  date: string | null;
  due: string | null;
  status: string;
  amount: string | null;
  paid: string | null;
  outstanding: string | null;
}
const none = { kind: null, party: null, reference: null, due: null, paid: null, outstanding: null };

/** Each kind of commercial record: the endpoint of its screen, and its rows in one shape. */
const COMMERCIAL_READS: Record<(typeof COMMERCIAL)[number], { controller: Type; rows: (ctx: PmisContext, projectId: string) => Promise<CommercialRow[]> }> = {
  purchase_requests: {
    controller: PurchaseRequestsController,
    rows: async ({ reader, caller }, id) => (await reader.read(caller, PurchaseRequestsController, "list", id)).map((r) => ({ ...none, code: r.code, about: r.name, date: day(r.requestDate), due: r.dueDate, status: r.status, amount: r.estimate })),
  },
  vendor_orders: {
    controller: VendorOrdersController,
    rows: async ({ reader, caller }, id) => (await reader.read(caller, VendorOrdersController, "list", id)).map((r) => ({ ...none, code: r.code, about: r.note, party: r.vendorName, date: r.issueDate, due: r.dueDate, status: r.status, amount: r.total, paid: r.paid, outstanding: r.outstanding })),
  },
  vendor_invoices: {
    controller: VendorInvoicesController,
    rows: async ({ reader, caller }, id) =>
      (await reader.read(caller, VendorInvoicesController, "list", id, {})).map((r) => {
        const credit = r.kind === "credit_note";
        // A credit note takes off what the vendor is owed, as procurement counts it: its amount is negative, so every total subtracts it.
        // A total hidden from the role stays empty, never zero.
        const amount = credit && r.total != null ? decimal.neg(r.total) : r.total;
        return { code: r.code, kind: credit ? "credit note" : "invoice", about: r.note, party: r.vendorName, reference: r.vendorInvoiceNumber, date: r.invoiceDate, due: r.dueDate, status: r.status, amount, paid: r.paid, outstanding: r.outstanding };
      }),
  },
  vendor_payments: {
    controller: VendorPaymentsController,
    rows: async ({ reader, caller }, id) => (await reader.read(caller, VendorPaymentsController, "list", id, {})).map((r) => ({ ...none, code: r.code, about: r.note, party: r.vendorName, reference: r.reference, date: r.paidOn, status: r.status, amount: r.amount })),
  },
  expenses: {
    controller: ExpensesController,
    rows: async ({ reader, caller }, id) => (await reader.read(caller, ExpensesController, "list", id)).map((r) => ({ ...none, code: r.code, about: r.description, party: r.partyName, reference: r.reference, date: r.expenseDate, status: r.status, amount: r.amount })),
  },
  client_orders: {
    controller: ClientOrdersController,
    rows: async ({ reader, caller }, id) => (await reader.read(caller, ClientOrdersController, "list", id)).map((r) => ({ ...none, code: r.code, about: r.note, reference: r.reference, date: r.orderDate, status: r.status, amount: r.amount })),
  },
  client_invoices: {
    controller: ClientInvoicesController,
    rows: async ({ reader, caller }, id) => (await reader.read(caller, ClientInvoicesController, "list", id)).map((r) => ({ ...none, code: r.code, about: r.note, date: r.invoiceDate, due: r.dueDate, status: r.status, amount: r.total, paid: r.received, outstanding: r.outstanding })),
  },
  client_payments: {
    controller: ClientPaymentsController,
    rows: async ({ reader, caller }, id) => (await reader.read(caller, ClientPaymentsController, "list", id)).map((r) => ({ ...none, code: r.invoiceCode, about: r.note, reference: r.reference, date: r.receivedOn, status: r.reversed ? "reversed" : "received", amount: r.amount })),
  },
};

/** Said when the company hid the home widget the cost against budget is read from, though the role may see it. */
export const COST_WIDGET_HIDDEN = "not read: the company has hidden the Cost overrun risk widget of the portfolio home, which this comes from";
/** Why the cost against budget is missing: the role does not see cost or cash, or the company hid its widget. */
const costRiskMissing = ({ caller }: PmisContext) => (sees(caller.access, "cost") && can(caller.access, "cash", "view") ? COST_WIDGET_HIDDEN : "not available to this person");

const monthsFrom = (today: string, by: number) => {
  const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
};

/**
 * Everything the assistant can read about a project. Each one reads the endpoints of the screens, so an answer always
 * matches what the screen shows and a role never learns here what it may not see there.
 */
export const operations: Record<string, Operation<PmisContext>> = {
  portfolio_overview: operation({
    describe: "{project?, table?}: every project with status, planned and achieved percent, dates, latest period, open actions; with contract value (contract_value) and the value of the work done (achieved_value) and their totals; and across the company money position, cost against budget and what needs attention. Start here for how a project or the company is doing.",
    columns: "project code city customer status achieved_percent planned_percent gap_points start finish contract_value achieved_value period items_behind_in_period overdue_actions ai_to_review",
    reads: [[HomeController, "portfolio"]],
    args: { project: common.project, table: common.table },
    async run(ctx, a) {
      const body = await ctx.reader.read(ctx.caller, HomeController, "portfolio");
      const only = a.project ? findProject(ctx, a.project).id : null;
      const mine = <T,>(list: T[] | null, id: (x: T) => string) => list?.filter((x) => !only || id(x) === only) ?? null;
      const rows = mine(body.projects, (p) => p.id)!.map((p) => ({
        project: p.name,
        code: p.code,
        city: p.city,
        customer: p.customerName,
        status: ctx.label(p.health),
        achieved_percent: p.progressPercent,
        planned_percent: p.plannedPercent,
        gap_points: p.plannedPercent === null ? null : round1(p.progressPercent - p.plannedPercent),
        start: p.startDate ?? p.scheduleStart,
        finish: p.endDate ?? p.scheduleFinish,
        contract_value: money(p.boqValue),
        achieved_value: money(p.achievedValue),
        period: p.period ? `${p.period.start} to ${p.period.end} (${p.period.status})` : null,
        items_behind_in_period: p.period?.behind ?? null,
        overdue_actions: p.overdueActions,
        ai_to_review: p.pendingReview,
      }));
      return result(
        ctx.label("project", "many"),
        rows,
        {
          project: ctx.label("project"), code: "Code", city: "City", customer: ctx.label("customer"), status: "Status", achieved_percent: "Achieved %", planned_percent: "Planned %",
          gap_points: "Gap, points", start: "Start", finish: "Finish", contract_value: `${ctx.label("boq")} value`, achieved_value: "Work done value", period: ctx.label("period"),
          items_behind_in_period: "Behind target", overdue_actions: `Overdue ${ctx.label("recovery_action", "many")}`, ai_to_review: `${ctx.label("observation", "many")} to review`,
        },
        ctx.reader.canExport(ctx.caller, HomeController, "portfolio"),
        {
          today: body.today,
          by_status: countBy(rows.map((r) => r.status)),
          contract_value_total: total(rows.map((r) => r.contract_value)),
          achieved_value_total: total(rows.map((r) => r.achieved_value)),
          // The company's money is not one project's, so it is left out when one was asked for.
          ...(only ? {} : { company_money: body.money }),
          needs_attention: mine(body.attention, (x) => x.projectId)!.map((x) => ({ kind: x.kind, project: x.projectName, count: x.count })),
          cost_against_budget: mine(body.costRisk, (x) => x.projectId)?.map((x) => ({ project: x.projectName, budget: money(x.budgetTotal), budget_of_work_done: money(x.budgetOfWorkDone), cost_to_date: money(x.costToDate), overrun: money(x.costOverrun), overrun_percent: x.costOverrunPercent })) ?? costRiskMissing(ctx),
        },
      );
    },
  }),

  monthly_progress: operation({
    describe: "{project?, month?: YYYY-MM, table?}: progress made in a month (this one by default, up to today) against the month before it, for every project or one: achieved and planned points in each month, and the total percent. Use it to compare months.",
    columns: "project code achieved_points previous_achieved_points planned_points previous_planned_points achieved_percent planned_percent",
    reads: [[ProgressController, "curve"]],
    args: { project: common.project, month: isoMonth.optional(), table: common.table },
    async run(ctx, a) {
      const month = a.month ?? ctx.today.slice(0, 7);
      if (month > ctx.today.slice(0, 7)) throw new AssistantError(`${month} has not started yet`);
      const monthEnd = new Date(Date.parse(`${monthsFrom(`${month}-01`, 1)}-01`) - 86_400_000).toISOString().slice(0, 10);
      const asOf = monthEnd < ctx.today ? monthEnd : ctx.today;
      const [before, beforeThat] = [monthsFrom(asOf, -1), monthsFrom(asOf, -2)];
      const rows: Row[] = await inTurn(projectsAsked(ctx, a.project), async (p) => {
        const c = await ctx.reader.read(ctx.caller, ProgressController, "curve", p.id, asOf);
        /** Percent at the end of a month; zero before the first one, null when there is nothing to measure against. */
        const end = (m: string, key: "achievedPercent" | "plannedPercent", now: number | null) => (now === null ? null : (c.months.filter((x) => x.month <= m).at(-1)?.[key] ?? 0));
        const made = (from: number | null, to: number | null) => (from === null || to === null ? null : round1(to - from));
        const [done, plan] = [c.achievedPercentToDate, c.plannedPercentToDate];
        const [doneBefore, planBefore] = [end(before, "achievedPercent", done), end(before, "plannedPercent", plan)];
        return {
          project: p.name, code: p.code,
          achieved_points: made(doneBefore, done), previous_achieved_points: made(end(beforeThat, "achievedPercent", done), doneBefore),
          planned_points: made(planBefore, plan), previous_planned_points: made(end(beforeThat, "plannedPercent", plan), planBefore),
          achieved_percent: round1(done), planned_percent: round1(plan),
        };
      });
      return result(
        `${ctx.label("progress")} by month`,
        rows,
        {
          project: ctx.label("project"), code: "Code", achieved_points: `Achieved in ${month}, points`, previous_achieved_points: `Achieved in ${before}, points`, planned_points: `Planned in ${month}, points`,
          previous_planned_points: `Planned in ${before}, points`, achieved_percent: "Achieved %", planned_percent: "Planned %",
        },
        ctx.reader.canExport(ctx.caller, ProgressController, "curve"),
        { month, as_of: asOf, month_is_complete: asOf === monthEnd, previous_month: before, basis: "share of the value of all work; points are the percent added in that month" },
      );
    },
  }),

  schedule: operation({
    describe: "{project?, filter?: late|critical|in_progress|not_started|done|all, from?: YYYY-MM-DD, to?: YYYY-MM-DD, search?, table?}: activities with owner, dates in the baseline, projected and actual, status, delay in days, slack, predecessors, the activity that pushed them and those they push (holds_up). from and to keep the work planned or projected inside those days: use them for what is due this week. The facts give the projected finish of the project.",
    columns: "wbs activity owner status done_percent planned_percent baseline_start baseline_finish projected_start projected_finish actual_start actual_finish delay_days slack_days critical predecessors pushed_by holds_up",
    perProject: true,
    reads: [[ScheduleController, "list"]],
    args: { ...common, from: isoDay.optional(), to: isoDay.optional(), filter: z.enum(["late", "critical", "in_progress", "not_started", "done", "all"]).default("all") },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const [list, forecast] = await Promise.all([ctx.reader.read(ctx.caller, ScheduleController, "list", p.id), ctx.reader.read(ctx.caller, ScheduleController, "forecast", p.id)]);
      const work = list.filter((x) => !x.isSummary);
      const kept = work.filter((x) => (a.filter === "all" ? true : a.filter === "late" ? x.status !== "done" && (x.delayDays ?? 0) > 0 : a.filter === "critical" ? x.critical : x.status === a.filter));
      const between = (start: string | null, finish: string | null) => !!start && !!finish && (!a.to || start <= a.to) && (!a.from || finish >= a.from);
      const due = !a.from && !a.to ? kept : kept.filter((x) => between(x.baselineStart ?? x.plannedStart, x.baselineFinish ?? x.plannedFinish) || (x.status !== "done" && between(x.projectedStart, x.projectedFinish)));
      const pushes = new Map<string, string[]>();
      for (const x of work) if (x.pushedBy) pushes.set(x.pushedBy, [...(pushes.get(x.pushedBy) ?? []), `${x.wbs} ${x.name}`]);
      if (a.filter === "late") due.sort((x, y) => (y.delayDays ?? 0) - (x.delayDays ?? 0));
      const rows = due.map((x) => ({
        wbs: x.wbs, activity: x.name, owner: x.owner, status: ctx.label(x.status), done_percent: round1(x.donePercent), planned_percent: round1(x.plannedPercent),
        baseline_start: x.baselineStart ?? x.plannedStart, baseline_finish: x.baselineFinish ?? x.plannedFinish, projected_start: x.projectedStart, projected_finish: x.projectedFinish,
        actual_start: x.actualStart, actual_finish: x.actualFinish, delay_days: x.delayDays, slack_days: x.slackDays, critical: x.critical ? "yes" : "no", predecessors: x.predecessors.join(", ") || null, pushed_by: x.pushedBy,
        holds_up: pushes.get(x.code)?.join("; ") ?? null,
      }));
      return result(
        `${ctx.label("activity", "many")} - ${p.name}`,
        searched(rows, a.search),
        {
          wbs: "WBS", activity: ctx.label("activity"), owner: "Owner", status: "Status", done_percent: "Done %", planned_percent: "Planned %", baseline_start: `${ctx.label("baseline")} start`,
          baseline_finish: `${ctx.label("baseline")} finish`, projected_start: "Projected start", projected_finish: "Projected finish", delay_days: "Delay, days", slack_days: "Slack, days", critical: "On the critical path", pushed_by: "Pushed by",
          actual_start: "Actual start", actual_finish: "Actual finish", predecessors: "Predecessors", holds_up: "Holds up",
        },
        ctx.reader.canExport(ctx.caller, ScheduleController, "list"),
        {
          project: p.name, as_of: forecast.dataDate, projected_finish: forecast.projectedFinish, baseline_finish: forecast.baselineFinish, project_delay_days: forecast.delayDays,
          activities: work.length, by_status: countBy(work.map((x) => ctx.label(x.status))), late_not_done: work.filter((x) => x.status !== "done" && (x.delayDays ?? 0) > 0).length, critical: forecast.criticalCount,
        },
      );
    },
  }),

  finish_dates: operation({
    describe: "{project?, table?}: for every project or one, the finish in the baseline, the projected finish, how many days later that is (negative is earlier), and how many activities are on the critical path. Use it to compare projects by days of delay.",
    columns: "project code baseline_finish projected_finish delay_days critical_activities",
    reads: [[ScheduleController, "forecast"]],
    args: { project: common.project, table: common.table },
    async run(ctx, a) {
      const rows: Row[] = await inTurn(projectsAsked(ctx, a.project), async (p) => {
        const f = await ctx.reader.read(ctx.caller, ScheduleController, "forecast", p.id);
        return { project: p.name, code: p.code, baseline_finish: f.baselineFinish, projected_finish: f.projectedFinish, delay_days: f.delayDays, critical_activities: f.criticalCount };
      });
      rows.sort((x, y) => Number(y.delay_days ?? 0) - Number(x.delay_days ?? 0));
      return result(
        "Finish dates",
        rows,
        { project: ctx.label("project"), code: "Code", baseline_finish: `${ctx.label("baseline")} finish`, projected_finish: "Projected finish", delay_days: "Later than planned, days", critical_activities: "On the critical path" },
        ctx.reader.canExport(ctx.caller, ScheduleController, "list"),
        { later_than_baseline: rows.filter((r) => Number(r.delay_days ?? 0) > 0).length, without_baseline: rows.filter((r) => r.baseline_finish === null).length },
      );
    },
  }),

  milestones: operation({
    describe: "{project?, late?, table?}: milestones with planned, projected and reached dates and delay.",
    columns: "wbs milestone owner status planned projected reached delay_days critical",
    perProject: true,
    reads: [[ProjectHomeController, "get"]],
    args: { project: common.project, table: common.table, late: z.boolean().optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const { milestones } = await ctx.reader.read(ctx.caller, ProjectHomeController, "get", p.id);
      // shortcut: a company that hides this widget on the project home cannot ask for it, give it its own endpoint when one does.
      if (!milestones) throw new AssistantError(`${ctx.label("milestone", "many")} are not shown to you on the overview of this ${ctx.label("project")}`);
      return result(
        `${ctx.label("milestone", "many")} - ${p.name}`,
        milestones.filter((m) => !a.late || (!m.actualDate && (m.delayDays ?? 0) > 0)).map((m) => ({ wbs: m.wbs, milestone: m.name, owner: m.owner, status: ctx.label(m.status), planned: m.plannedDate, projected: m.projectedDate, reached: m.actualDate, delay_days: m.delayDays, critical: m.critical ? "yes" : "no" })),
        { wbs: "WBS", milestone: ctx.label("milestone"), owner: "Owner", status: "Status", planned: "Planned", projected: "Projected", reached: "Reached", delay_days: "Delay, days", critical: "On the critical path" },
        ctx.reader.canExport(ctx.caller, ScheduleController, "list"),
        { project: p.name },
      );
    },
  }),

  hindrances: operation({
    describe: "{project?, table?}: what is blocking work now: open recovery actions given the reason hindrance, with owner and due date.",
    columns: "item location action owner due overdue period",
    perProject: true,
    reads: [[ProjectHomeController, "get"]],
    args: { project: common.project, table: common.table },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const { hindrances } = await ctx.reader.read(ctx.caller, ProjectHomeController, "get", p.id);
      if (!hindrances) throw new AssistantError(`${ctx.label("hindrance", "many")} are not shown to you on the overview of this ${ctx.label("project")}`);
      return result(
        `${ctx.label("hindrance", "many")} - ${p.name}`,
        hindrances.map((h) => ({ item: `${h.itemCode} ${h.itemName}`, location: h.locationName, action: h.recoveryAction, owner: h.task?.assigneeName ?? null, due: h.task?.dueDate ?? null, overdue: h.task?.overdue ? "yes" : "no", period: `${h.periodStart} to ${h.periodEnd}` })),
        { item: ctx.label("boq_item"), location: ctx.label("location"), action: ctx.label("recovery_action"), owner: "Owner", due: "Due", overdue: "Overdue", period: ctx.label("period") },
        ctx.reader.canExport(ctx.caller, PeriodsController, "list"),
        { project: p.name },
      );
    },
  }),

  location_progress: operation({
    describe: "{project?, behind_only?, no_update_since?: YYYY-MM-DD, search?, table?}: planned, reported and AI-estimated percent of each location, furthest behind first, with the date of its last progress entry. no_update_since keeps the locations without an entry on or after that day.",
    columns: "location within stretch kind reported_percent planned_percent gap_points ai_percent site_minus_ai_points value achieved_value last_update",
    perProject: true,
    reads: [[ProgressController, "locations"]],
    args: { ...common, behind_only: z.boolean().optional(), no_update_since: isoDay.optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const body = await ctx.reader.read(ctx.caller, ProgressController, "locations", p.id);
      const at = trails(body.locations);
      const entries = await ctx.reader.read(ctx.caller, ProgressController, "list", p.id, { limit: 500 });
      const last = new Map<string, string>();
      for (const e of entries) if (!last.has(e.locationId)) last.set(e.locationId, e.workDate);
      const parents = new Set(body.locations.map((l) => l.parentId));
      const gap = (l: (typeof body.locations)[number]) => (l.percent === null || l.plannedPercent === null ? null : l.percent - l.plannedPercent);
      // The lowest level only: a parent repeats the work below it.
      const rows = body.locations
        .filter((l) => !parents.has(l.id) && l.percent !== null && (!a.behind_only || (gap(l) ?? 0) < -0.05) && (!a.no_update_since || (last.get(l.id) ?? "") < a.no_update_since))
        .sort((x, y) => (gap(x) ?? 0) - (gap(y) ?? 0))
        .map((l) => ({
          location: l.name, within: at.get(l.parentId ?? "") ?? null, stretch: stretch(l), kind: ctx.label(l.nodeType), reported_percent: round1(l.percent), planned_percent: round1(l.plannedPercent), gap_points: round1(gap(l)),
          ai_percent: round1(l.ai?.percent ?? null), site_minus_ai_points: round1(l.ai?.variance ?? null), value: money(l.value), achieved_value: money(l.achievedValue), last_update: last.get(l.id) ?? null,
        }));
      return result(
        `${ctx.label("progress")} by ${ctx.label("location")} - ${p.name}`,
        searched(rows, a.search),
        {
          location: ctx.label("location"), within: "Within", stretch: ctx.label("stretch"), kind: "Kind", reported_percent: "Reported %", planned_percent: "Planned %", gap_points: "Gap, points", ai_percent: `${ctx.label("ai_estimate")} %`,
          site_minus_ai_points: `${ctx.label("site_team")} minus AI, points`, value: "Value", achieved_value: "Work done value", last_update: "Last update",
        },
        ctx.reader.canExport(ctx.caller, ProgressController, "locations"),
        { project: p.name, as_of: body.asOf, has_plan: body.hasPlan, percent_weighted_by: body.basis, ...(entries.length === 500 ? { last_update_known_back_to: entries.at(-1)!.workDate } : {}), top_level: body.locations.filter((l) => l.parentId === null).map((l) => ({ location: l.name, reported_percent: round1(l.percent), planned_percent: round1(l.plannedPercent) })) },
      );
    },
  }),

  progress_updates: operation({
    describe: "{project?, from?: YYYY-MM-DD, to?: YYYY-MM-DD, search?, table?}: progress entries recorded on site, newest first: work date, when it was entered, item, location, quantity, stage, source, author and number of photos. At most the latest 500.",
    columns: "date item location stretch quantity unit stage source by entered photos note",
    perProject: true,
    reads: [[ProgressController, "list"]],
    args: { ...common, from: isoDay.optional(), to: isoDay.optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const list = await ctx.reader.read(ctx.caller, ProgressController, "list", p.id, { limit: 500 });
      const at = await trailsOf(ctx, p.id);
      const rows = list
        .filter((e) => (!a.from || e.workDate >= a.from) && (!a.to || e.workDate <= a.to))
        .map((e) => ({ date: e.workDate, item: `${e.itemCode} ${e.itemName}`, location: at.get(e.locationId) ?? e.locationName, stretch: stretch(e), quantity: Number(e.quantity), unit: e.unit, stage: e.stage && ctx.label(e.stage), source: ctx.label(e.source), by: e.author, entered: day(e.createdAt), photos: e.photos.length, note: e.note }));
      return result(
        `${ctx.label("progress_entry", "many")} - ${p.name}`,
        searched(rows, a.search),
        { date: "Date of work", item: ctx.label("boq_item"), location: ctx.label("location"), stretch: ctx.label("stretch"), quantity: "Quantity", unit: ctx.label("measure_unit"), stage: "Stage", source: "Source", by: "By", entered: "Entered on", photos: "Photos", note: "Note" },
        ctx.reader.canExport(ctx.caller, ProgressController, "list"),
        { project: p.name, older_entries_left_out: list.length === 500, entries_by_person: countBy(rows.map((r) => r.by)) },
      );
    },
  }),

  photos: operation({
    describe: "{project?, from?: YYYY-MM-DD, to?: YYYY-MM-DD, search?}: site photos of progress entries, newest first. They are shown under the answer, so do not describe what is on them: say how many there are, of what and from when.",
    columns: "date item location file taken by",
    perProject: true,
    reads: [[ProgressController, "list"]],
    args: { ...common, from: isoDay.optional(), to: isoDay.optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const list = await ctx.reader.read(ctx.caller, ProgressController, "list", p.id, { limit: 500 });
      const at = await trailsOf(ctx, p.id);
      const all = list
        .filter((e) => (!a.from || e.workDate >= a.from) && (!a.to || e.workDate <= a.to))
        .flatMap((e) => e.photos.map((x) => ({ id: x.id, row: { date: e.workDate, item: `${e.itemCode} ${e.itemName}`, location: at.get(e.locationId) ?? e.locationName, file: x.fileName, taken: day(x.takenAt), by: x.author ?? e.author } })));
      const kept = new Set<Row>(searched(all.map((x) => x.row), a.search));
      const found = all.filter((x) => kept.has(x.row));
      return {
        ...result(
          `Photos - ${p.name}`,
          found.map((x) => x.row),
          { date: "Date of work", item: ctx.label("boq_item"), location: ctx.label("location"), file: "File", taken: "Taken", by: "By" },
          ctx.reader.canExport(ctx.caller, ProgressController, "list"),
          { project: p.name, older_entries_left_out: list.length === 500 },
        ),
        photos: found.map((x) => ({ projectId: p.id, id: x.id, caption: `${x.row.location}, ${x.row.item}, ${x.row.date}` })),
      };
    },
  }),

  boq_items: operation({
    describe: "{project?, only?: unallocated|over_quantity, search?, table?}: each item of the BOQ with quantity, the quantity it was confirmed at, rate, amount, budget, quantity allocated to locations and quantity done. unallocated keeps items with nothing allocated; over_quantity keeps items with more done than their quantity (over_by).",
    columns: "code item category unit status quantity confirmed_quantity rate amount budget_amount allocated not_allocated done over_by done_amount pending_change allocations missing",
    perProject: true,
    reads: [[BoqController, "list"]],
    args: { ...common, only: z.enum(["unallocated", "over_quantity"]).optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const number = (v: string | number | null) => (v === null ? null : Number(v));
      const leaves = (await ctx.reader.read(ctx.caller, BoqController, "list", p.id)).filter((i) => i.isLeaf && i.status !== "cancelled");
      const left = (i: (typeof leaves)[number], from: string, less: string | null) => Math.max(0, Number(decimal.sub(from, less ?? "0")));
      const rows = leaves
        .map((i) => ({
          code: i.code, item: i.name, category: i.category, unit: i.unit, status: ctx.label(i.status), quantity: number(i.quantity), confirmed_quantity: number(i.originalQuantity), rate: money(i.rate), amount: money(i.amount), budget_amount: money(i.budgetAmount),
          allocated: number(i.allocatedQuantity), not_allocated: i.quantity === null ? null : left(i, i.quantity, i.allocatedQuantity), done: number(i.doneQuantity), over_by: i.quantity === null ? null : left(i, i.doneQuantity, i.quantity), done_amount: money(i.doneAmount),
          pending_change: number(i.pendingQuantity) || null, allocations: i.allocationCount, missing: i.gaps.map((g) => g.replace(/^boq_item_/, "").replace(/_/g, " ")).join(", ") || null,
        }))
        .filter((r) => (a.only === "unallocated" ? r.allocations === 0 : a.only === "over_quantity" ? (r.over_by ?? 0) > 0 : true));
      const kept = searched(rows, a.search);
      return result(
        `${ctx.label("boq_item", "many")} - ${p.name}`,
        kept,
        {
          code: "Code", item: ctx.label("boq_item"), category: "Category", unit: ctx.label("measure_unit"), status: "Status", quantity: "Quantity", confirmed_quantity: "Quantity as confirmed", rate: "Rate", amount: "Amount", budget_amount: "Budget",
          allocated: "Allocated", not_allocated: "Not allocated", done: "Done", over_by: "Done over quantity", done_amount: "Work done value", pending_change: `Change in pending ${ctx.label("variation", "many")}`, allocations: ctx.label("allocation", "many"), missing: "Missing",
        },
        ctx.reader.canExport(ctx.caller, BoqController, "list"),
        { project: p.name, items: leaves.length, amount_total: total(kept.map((r) => r.amount)), by_status: countBy(kept.map((r) => r.status)) },
      );
    },
  }),

  boq_revisions: operation({
    describe: "{project?, table?}: each import or variation that changed the BOQ, newest first: when, by whom, from which file, and how many items it created or updated. It counts changes and does not name the items; for a change by variation read variations too.",
    columns: "revision date by change file changes undone",
    perProject: true,
    reads: [[BoqController, "revisions"]],
    args: { project: common.project, table: common.table },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const list = await ctx.reader.read(ctx.caller, BoqController, "revisions", p.id);
      return result(
        `${ctx.label("boq")} revisions - ${p.name}`,
        list.map((r) => ({ revision: r.number, date: day(r.createdAt), by: r.createdBy, change: r.mode.replace(/_/g, " "), file: r.fileName, changes: Object.entries(r.summary).filter(([, n]) => n).map(([k, n]) => `${k.replace(/([A-Z])/g, " $1").toLowerCase()}: ${n}`).join(", ") || null, undone: r.revertedAt ? day(r.revertedAt) : null })),
        { revision: "Revision", date: "Date", by: "By", change: "Kind", file: "File", changes: "Changes", undone: "Undone on" },
        ctx.reader.canExport(ctx.caller, BoqController, "list"),
        { project: p.name },
      );
    },
  }),

  item_position: operation({
    describe: "{project?, gap?: not_measured|not_claimed|not_certified, by_location?, search?, table?}: each BOQ item with approved, planned, reported, AI, measured, claimed and certified quantity. gap keeps items whose reported work is not measured, measured work not claimed, or claimed work not certified, with the quantity and value of the gap. by_location gives one row per item and location: use it for the quantity of an item at a place.",
    columns: "code item location unit approved_quantity planned reported ai measured claimed certified reported_percent planned_percent gap_quantity gap_value",
    perProject: true,
    reads: [[ItemPositionController, "get"]],
    args: { ...common, gap: z.enum(["not_measured", "not_claimed", "not_certified"]).optional(), by_location: z.boolean().optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const body = await ctx.reader.read(ctx.caller, ItemPositionController, "get", p.id);
      const items = new Map(body.items.map((i) => [i.id, i]));
      const at = a.by_location ? await trailsOf(ctx, p.id) : null;
      const lines = a.by_location
        ? body.allocations.map((x) => ({ item: items.get(x.boqItemId)!, location: (at!.get(x.locationId) ?? x.locationName) as string | null, approved: x.quantity as number | null, f: x }))
        : body.items.filter((i) => i.isLeaf).map((i) => ({ item: i, location: null as string | null, approved: i.currentQuantity, f: i }));
      const [upper, lower] = { not_measured: ["reportedQuantity", "measuredQuantity"], not_claimed: ["measuredQuantity", "claimedQuantity"], not_certified: ["claimedQuantity", "certifiedQuantity"] }[a.gap ?? "not_measured"] as ["reportedQuantity", "measuredQuantity"];
      const rows = lines
        .map(({ item, location, approved, f }) => {
          const gap = Math.max(0, Number(((f[upper] ?? 0) - (f[lower] ?? 0)).toFixed(4)));
          return {
            code: item.code, item: item.name, location, unit: item.unit, approved_quantity: approved, planned: f.plannedQuantity, reported: f.reportedQuantity, ai: f.aiQuantity, measured: f.measuredQuantity,
            claimed: f.claimedQuantity, certified: f.certifiedQuantity, reported_percent: round1(f.reportedPercent), planned_percent: round1(f.plannedPercent),
            gap_quantity: a.gap ? gap : null, gap_value: a.gap && item.rate !== null ? money(decimal.mul(gap.toFixed(4), String(item.rate))) : null,
          };
        })
        .filter((r) => !a.gap || r.gap_quantity! > 0);
      const kept = searched(rows, a.search);
      if (a.gap) kept.sort((x, y) => Number(y.gap_value ?? 0) - Number(x.gap_value ?? 0));
      return result(
        `${ctx.label("item_position")} - ${p.name}`,
        kept,
        {
          code: "Code", item: ctx.label("boq_item"), location: ctx.label("location"), unit: ctx.label("measure_unit"), approved_quantity: "Approved quantity", planned: "Planned", reported: "Reported", ai: ctx.label("ai_estimate"),
          measured: "Measured", claimed: "Claimed", certified: "Certified", reported_percent: "Reported %", planned_percent: "Planned %", gap_quantity: "Gap quantity", gap_value: "Gap value",
        },
        ctx.reader.canExport(ctx.caller, ItemPositionController, "get"),
        { project: p.name, as_of: body.asOf, has_plan: body.hasPlan, ...(a.gap ? { gap: a.gap, gap_value_total: total(kept.map((r) => r.gap_value as number | null)) } : {}) },
      );
    },
  }),

  daily_report: operation({
    describe: "{project?, date?: YYYY-MM-DD, table?}: one day on site: work done by location, activities moved, site notes (work, blockers, tomorrow), open hindrances. Default today.",
    columns: "location within item unit on_the_day done_to_date allocated percent",
    perProject: true,
    reads: [[DailyReportController, "report"]],
    args: { project: common.project, table: common.table, date: isoDay.optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const r = await ctx.reader.read(ctx.caller, DailyReportController, "report", p.id, a.date);
      const rows = r.locations.flatMap((l) => l.items.map((i) => ({ location: l.name, within: l.parent, item: `${i.itemCode} ${i.itemName}`, unit: i.unit, on_the_day: i.today, done_to_date: i.done, allocated: i.allocated, percent: round1(i.percent) })));
      return result(
        `${ctx.label("daily_report")} ${r.date} - ${p.name}`,
        rows,
        { location: ctx.label("location"), within: "Within", item: ctx.label("boq_item"), unit: ctx.label("measure_unit"), on_the_day: "On the day", done_to_date: "Done to date", allocated: "Allocated", percent: "Done %" },
        ctx.reader.canExport(ctx.caller, DailyReportController, "report"),
        {
          project: p.name, date: r.date, achieved_percent: r.achievedPercent, planned_percent: r.plannedPercent, gap_points: r.gapPoints, points_gained_on_the_day: r.todayPoints, entries: r.entryCount,
          activities: r.activities.map((x) => ({ activity: `${x.code} ${x.name}`, points_on_the_day: x.todayPoints, done_percent: x.donePercent, planned_percent: x.plannedPercent })).slice(0, 15), site_notes: r.notes, hindrances: r.hindrances,
        },
      );
    },
  }),

  period_review: operation({
    describe: "{project?, date?: a day inside the period, YYYY-MM-DD, show?: behind|all, search?, table?}: target against achieved per item and location in a week or month, with the recorded reason, recovery action and its owner. Default the latest period, items behind target only. The first place to look for why work is behind.",
    columns: "item location unit target achieved short_by carried_over status reason recovery_action owner due action_status",
    perProject: true,
    reads: [[PeriodsController, "list"]],
    args: { ...common, date: isoDay.optional(), show: z.enum(["behind", "all"]).default("behind") },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const list = await ctx.reader.read(ctx.caller, PeriodsController, "list", p.id);
      const known = list.periods.map((x) => `${x.start} to ${x.end}`);
      const period = a.date ? list.periods.find((x) => x.start <= a.date! && a.date! <= x.end) : [...list.periods].sort((x, y) => y.start.localeCompare(x.start))[0];
      if (!period) throw new AssistantError(known.length ? `No ${ctx.label("period_review")} covers ${a.date}. There are: ${known.join("; ")}` : `No ${ctx.label("period")} has been opened on ${p.name}`);
      const body = await ctx.reader.read(ctx.caller, PeriodsController, "get", p.id, period.id);
      const rows = body.rows
        .filter((r) => a.show === "all" || r.behind)
        .map((r) => ({
          item: `${r.itemCode} ${r.itemName}`, location: r.locationTrail ? `${r.locationTrail} > ${r.locationName}` : r.locationName, unit: r.unit, target: r.target, achieved: r.achieved, short_by: r.behind ? -r.variance : null, carried_over: r.carriedOver, status: r.status.replace(/_/g, " "),
          reason: r.reason, recovery_action: r.recoveryAction, owner: r.task?.assigneeName ?? null, due: r.task?.dueDate ?? null, action_status: r.task?.status ?? null,
        }));
      const reasons = new Map(body.reasons.map((r) => [r.key, r.label]));
      for (const r of rows) r.reason = r.reason && (reasons.get(r.reason) ?? r.reason);
      return result(
        `${ctx.label("period_review")} ${period.start} to ${period.end} - ${p.name}`,
        searched(rows, a.search),
        {
          item: ctx.label("boq_item"), location: ctx.label("location"), unit: ctx.label("measure_unit"), target: ctx.label("target"), achieved: "Achieved", short_by: "Short by", carried_over: "Carried over", status: "Status",
          reason: ctx.label("variance_reason"), recovery_action: ctx.label("recovery_action"), owner: "Owner", due: "Due", action_status: `${ctx.label("task")} status`,
        },
        ctx.reader.canExport(ctx.caller, PeriodsController, "get"),
        { project: p.name, period: `${period.start} to ${period.end}`, status: period.status, summary: body.period.summary, behind: body.rows.filter((r) => r.behind).length, behind_by_reason: countBy(rows.map((r) => r.reason ?? "no reason recorded yet")), other_periods: known.filter((k) => !k.startsWith(period.start)).slice(0, 12) },
      );
    },
  }),

  data_gaps: operation({
    describe: "{project?, table?}: what is missing in the project's data (rates, quantities, allocations, baseline ...), blocking ones first, and what each blocks.",
    columns: "gap severity records blocks fix",
    perProject: true,
    reads: [[GapsController, "list"]],
    args: { project: common.project, table: common.table },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const { gaps } = await ctx.reader.read(ctx.caller, GapsController, "list", p.id, {});
      return result(
        `Data gaps - ${p.name}`,
        gaps.map((g) => ({ gap: g.message, severity: g.severity, records: g.count, blocks: g.blocks.map((b) => b.replace(/_/g, " ")).join(", ") || null, fix: g.fix.label })),
        { gap: "Gap", severity: "Severity", records: "Records", blocks: "Blocks", fix: "How to fix" },
        true,
        { project: p.name, blocking: gaps.filter((g) => g.severity === "blocking").length },
      );
    },
  }),

  tasks: operation({
    describe: "{project?, mine?, overdue?, status?: open|done|cancelled, search?, table?}: tasks with owner and due date. Without project it covers every project. Default open tasks.",
    columns: "task project owner due overdue status about raised_by",
    reads: [[TasksController, "list"]],
    args: { ...common, mine: z.boolean().optional(), overdue: z.boolean().optional(), status: z.enum(["open", "done", "cancelled"]).default("open") },
    async run(ctx, a) {
      const p = a.project ? findProject(ctx, a.project) : null;
      const list = await ctx.reader.read(ctx.caller, TasksController, "list", { scope: a.mine ? "mine" : "all", status: a.status, ...(a.overdue ? { overdue: "true" } : {}), ...(p ? { projectId: p.id } : {}) });
      const rows = list.map((t) => ({ task: t.title, project: t.projectName, owner: t.assigneeName, due: t.dueDate, overdue: t.overdue ? "yes" : "no", status: ctx.label(t.status), about: t.entityName, raised_by: t.createdByName }));
      return result(
        `${ctx.label("task", "many")}${p ? ` - ${p.name}` : ""}`,
        searched(rows, a.search),
        { task: ctx.label("task"), project: ctx.label("project"), owner: "Owner", due: "Due", overdue: "Overdue", status: "Status", about: "About", raised_by: "Raised by" },
        ctx.reader.canExport(ctx.caller, TasksController, "list"),
        { overdue: list.filter((t) => t.overdue).length, by_owner: countBy(rows.map((r) => r.owner)) },
      );
    },
  }),

  snags: operation({
    describe: "{project?, status?: open|resolved|closed, overdue?, search?, table?}: snags with location, company to fix it, assignee and due date.",
    columns: "code snag status location spot raised_for to_fix assignee due overdue raised",
    perProject: true,
    reads: [[SnagsController, "list"]],
    args: { ...common, status: z.enum(["open", "resolved", "closed"]).optional(), overdue: z.boolean().optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const body = await ctx.reader.read(ctx.caller, SnagsController, "list", p.id, a.status ? { status: a.status } : {});
      const at = await trailsOf(ctx, p.id);
      const rows = body.snags
        .filter((s) => !a.overdue || s.overdue)
        .map((s) => ({ code: s.code, snag: s.title, status: ctx.label(s.status), location: at.get(s.locationNodeId) ?? s.locationName, spot: s.spot, raised_for: s.raisedFor === "customer" ? ctx.label("customer") : ctx.label("own"), to_fix: s.party?.name ?? null, assignee: s.assignee?.name ?? null, due: s.dueDate, overdue: s.overdue ? "yes" : "no", raised: day(s.createdAt) }));
      return result(
        `${ctx.label("snag", "many")} - ${p.name}`,
        searched(rows, a.search),
        { code: "Code", snag: ctx.label("snag"), status: "Status", location: ctx.label("location"), spot: "Spot", raised_for: "Raised for", to_fix: "To be fixed by", assignee: "Assignee", due: "Due", overdue: "Overdue", raised: "Raised" },
        ctx.reader.canExport(ctx.caller, SnagsController, "list"),
        { project: p.name, ...body.summary },
      );
    },
  }),

  statutory_approvals: operation({
    describe: "{project?, status?: not_due|not_submitted|submitted|in_review|approved|rejected, waiting?, overdue?, search?, table?}: statutory approvals and NOCs a project needs from the authorities, with status, due date, reference number, validity and documents waiting for verification. waiting: submitted or in review. Overdue: past its due date and not approved.",
    columns: "approval authority status due overdue reference approved_on valid_until documents_waiting documents_verified documents_rejected note",
    perProject: true,
    reads: [[StatutoryController, "list"]],
    args: { ...common, status: z.enum(STATUTORY_APPROVAL_STATUSES).optional(), waiting: z.boolean().optional(), overdue: z.boolean().optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const list = await ctx.reader.read(ctx.caller, StatutoryController, "list", p.id);
      // As the register counts them (StatutoryApprovalsPage): waiting is with the authority, overdue is past due and not approved.
      const waiting = (s: (typeof list)[number]) => s.status === "submitted" || s.status === "in_review";
      const overdue = (s: (typeof list)[number]) => !!s.dueDate && s.dueDate < ctx.today && s.status !== "approved";
      const rows = list
        .filter((s) => (!a.status || s.status === a.status) && (!a.waiting || waiting(s)) && (!a.overdue || overdue(s)))
        .map((s) => ({ approval: s.name, authority: s.authority, status: STATUTORY_APPROVAL_STATUS_NAMES[s.status], due: s.dueDate, overdue: overdue(s) ? "yes" : "no", reference: s.referenceNo, approved_on: s.approvedOn, valid_until: s.validUntil, documents_waiting: s.documents.submitted, documents_verified: s.documents.verified, documents_rejected: s.documents.rejected, note: s.note }));
      return result(
        `${ctx.label("statutory_approval", "many")} - ${p.name}`,
        searched(rows, a.search),
        { approval: ctx.label("statutory_approval"), authority: ctx.label("authority"), status: "Status", due: "Due", overdue: "Overdue", reference: "Reference no.", approved_on: "Approved on", valid_until: "Valid until", documents_waiting: "Waiting for verification", documents_verified: "Verified", documents_rejected: "Rejected", note: "Note" },
        ctx.reader.canExport(ctx.caller, StatutoryController, "list"),
        { project: p.name, total: list.length, approved: list.filter((s) => s.status === "approved").length, waiting: list.filter(waiting).length, overdue: list.filter(overdue).length, rejected: list.filter((s) => s.status === "rejected").length, documents_to_verify: list.reduce((n, s) => n + s.documents.submitted, 0) },
      );
    },
  }),

  approvals: operation({
    describe: "{project?, waiting_for_me?, status?: pending|approved|rejected|changes_requested, table?}: approval requests with who submitted them, the step they are at and the amount. Without project it covers every project. Default pending.",
    columns: "request kind project submitted_by submitted status at_step amount",
    reads: [[ApprovalsController, "list"]],
    args: { project: common.project, table: common.table, waiting_for_me: z.boolean().optional(), status: z.enum(["pending", "approved", "rejected", "changes_requested"]).default("pending") },
    async run(ctx, a) {
      const p = a.project ? findProject(ctx, a.project) : null;
      const lists = await inTurn(projectsAsked(ctx, a.project), (x) => ctx.reader.read(ctx.caller, ApprovalsController, "list", x.id, { status: a.waiting_for_me ? "pending" : a.status }));
      const kept = lists.flat().filter((r) => !a.waiting_for_me || r.canDecide);
      const rows = kept.map((r) => ({ request: r.title, kind: ctx.label(r.labelKey), project: r.projectName, submitted_by: r.submittedBy.name, submitted: day(r.submittedAt), status: ctx.label(r.status), at_step: r.steps.find((s) => s.status === "pending")?.name ?? null, amount: money(r.amount) }));
      return result(
        `${ctx.label("approval", "many")}${p ? ` - ${p.name}` : ""}`,
        rows,
        { request: "Request", kind: "Kind", project: ctx.label("project"), submitted_by: "Submitted by", submitted: "Submitted", status: "Status", at_step: "Waiting at", amount: "Amount" },
        true,
        { by_kind: countBy(rows.map((r) => r.kind)), oldest: rows.map((r) => r.submitted).sort()[0] ?? null, waiting_for_you: kept.filter((r) => r.canDecide).length },
      );
    },
  }),

  ai_observations: operation({
    describe: "{project?, status?: open|accepted|rejected|reviewed|all, search?, table?}: what the camera AI saw against what the site reported, with confidence, and who accepted or rejected it, when and why. Default open, meaning not accepted or rejected yet.",
    columns: "item location ai_percent reported_percent site_minus_ai_points confidence_percent captured status outdated note reviewer reviewed reject_reason",
    perProject: true,
    reads: [[ObservationsController, "list"]],
    args: { ...common, status: z.enum(["open", "accepted", "rejected", "reviewed", "all"]).default("open") },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const decided = a.status === "accepted" || a.status === "rejected";
      const list = (await ctx.reader.read(ctx.caller, ObservationsController, "list", p.id, decided ? "reviewed" : a.status)).filter((o) => !decided || o.status === a.status);
      const at = await trailsOf(ctx, p.id);
      const rows = list.map((o) => ({
        item: o.itemCode ? `${o.itemCode} ${o.itemName}` : o.activityName, location: at.get(o.locationId) ?? o.locationName, ai_percent: round1(o.estimatedPercent), reported_percent: round1(o.reportedPercent), site_minus_ai_points: round1(o.variance),
        confidence_percent: o.confidence === null ? null : Math.round(o.confidence * 100), captured: day(o.capturedAt), status: ctx.label(o.status), outdated: o.stale ? "yes" : "no", note: o.note, reviewer: o.reviewer, reviewed: day(o.reviewedAt), reject_reason: o.rejectReason,
      }));
      return result(
        `${ctx.label("observation", "many")} - ${p.name}`,
        searched(rows, a.search),
        { item: ctx.label("boq_item"), location: ctx.label("location"), ai_percent: `${ctx.label("ai_estimate")} %`, reported_percent: "Reported %", site_minus_ai_points: `${ctx.label("site_team")} minus AI, points`, confidence_percent: "Confidence %", captured: "Captured", status: "Status", outdated: "Outdated", note: "Note", reviewer: "Reviewer", reviewed: "Reviewed on", reject_reason: "Reason for rejecting" },
        ctx.reader.canExport(ctx.caller, ObservationsController, "list"),
        { project: p.name, by_status: countBy(rows.map((r) => r.status)) },
      );
    },
  }),

  variations: operation({
    describe: "{project?, status?: draft|submitted|approved|partly_approved|rejected, search?, table?}: changes to the contract with reason, status and value; the facts give the original, approved, pending and revised contract value.",
    columns: "code title reason customer_reference status submitted decided value approved_value raised_by",
    perProject: true,
    reads: [[VariationsController, "list"]],
    args: { ...common, status: z.enum(VARIATION_STATUSES).optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const body = await ctx.reader.read(ctx.caller, VariationsController, "list", p.id);
      const rows = body.variations.filter((v) => !a.status || v.status === a.status).map((v) => ({ code: v.code, title: v.title, reason: ctx.label(v.reason), customer_reference: v.customerReference, status: ctx.label(v.status), submitted: day(v.submittedAt), decided: day(v.decidedAt), value: money(v.value), approved_value: money(v.approvedValue), raised_by: v.createdBy?.name ?? null }));
      return result(
        `${ctx.label("variation", "many")} - ${p.name}`,
        searched(rows, a.search),
        { code: "Code", title: "Title", reason: "Reason", customer_reference: `${ctx.label("customer")} reference`, status: "Status", submitted: "Submitted", decided: "Decided", value: "Value", approved_value: "Approved value", raised_by: "Raised by" },
        ctx.reader.canExport(ctx.caller, VariationsController, "list"),
        { project: p.name, contract_value: body.summary && Object.fromEntries(Object.entries(body.summary).map(([k, v]) => [k, money(v)])) },
      );
    },
  }),

  bills: operation({
    describe: "{project?, unpaid?, table?}: running bills to the customer: claimed and certified, retention, net payable, received, outstanding and due date. claimed_to_date and certified_to_date are cumulative: never add them up.",
    columns: "bill status bill_date certified_on due claimed_to_date certified_to_date this_bill_claimed this_bill_certified retention advance_recovery net_payable received outstanding overdue",
    perProject: true,
    reads: [[BillsController, "list"]],
    args: { project: common.project, table: common.table, unpaid: z.boolean().optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const list = (await ctx.reader.read(ctx.caller, BillsController, "list", p.id)).filter((b) => !a.unpaid || b.outstanding === null || Number(b.outstanding) > 0);
      const rows = list.map((b) => ({
        bill: b.number, status: ctx.label(b.status), bill_date: b.billDate, certified_on: b.certifiedOn, due: b.dueDate, claimed_to_date: money(b.claimedAmount), certified_to_date: money(b.certifiedAmount), this_bill_claimed: money(b.thisBillClaimed),
        this_bill_certified: money(b.thisBillCertified), retention: money(b.retention), advance_recovery: money(b.advanceRecovery), net_payable: money(b.netPayable), received: money(b.received), outstanding: money(b.outstanding),
        overdue: b.dueDate && b.dueDate < ctx.today && Number(b.outstanding ?? 0) > 0 ? "yes" : "no",
      }));
      return result(
        `${ctx.label("running_bill", "many")} - ${p.name}`,
        rows,
        {
          bill: "No.", status: "Status", bill_date: "Date", certified_on: "Certified on", due: "Due", claimed_to_date: "Claimed to date", certified_to_date: "Certified to date", this_bill_claimed: "This bill claimed", this_bill_certified: "This bill certified",
          retention: ctx.label("retention"), advance_recovery: "Advance recovery", net_payable: "Net payable", received: "Received", outstanding: "Outstanding", overdue: "Overdue",
        },
        ctx.reader.canExport(ctx.caller, BillsController, "list"),
        { project: p.name, by_status: countBy(rows.map((r) => r.status)), outstanding_total: total(list.map((b) => b.outstanding)), received_total: total(list.map((b) => b.received)) },
      );
    },
  }),

  cash_flow: operation({
    describe: "{project?, granularity?: month|quarter|year, from?: YYYY-MM, to?: YYYY-MM, table?}: money in and out per month: baseline, actual (received and paid) and forecast. Default 6 months back to 6 months ahead; the facts give the totals to date.",
    columns: "period in_baseline in_actual in_forecast out_baseline out_actual out_forecast net_forecast net_forecast_cumulative",
    perProject: true,
    reads: [[CashFlowController, "get"]],
    args: { project: common.project, table: common.table, granularity: z.enum(["month", "quarter", "year"]).default("month"), from: isoMonth.optional(), to: isoMonth.optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const body = await ctx.reader.read(ctx.caller, CashFlowController, "get", p.id, { granularity: a.granularity });
      const from = a.from ?? (a.granularity === "month" ? monthsFrom(ctx.today, -6) : "0000-00");
      const to = a.to ?? (a.granularity === "month" ? monthsFrom(ctx.today, 6) : "9999-99");
      const now = body.periods.find((x) => x.firstMonth <= body.currentMonth && body.currentMonth <= x.lastMonth);
      const rows = body.periods
        .filter((x) => x.lastMonth >= from && x.firstMonth <= to)
        .map((x) => ({
          period: x.label, in_baseline: money(x.inflow?.baseline), in_actual: money(x.inflow?.actual), in_forecast: money(x.inflow?.forecast), out_baseline: money(x.outflow?.baseline), out_actual: money(x.outflow?.actual),
          out_forecast: money(x.outflow?.forecast), net_forecast: money(x.net?.forecast), net_forecast_cumulative: money(x.net?.forecastCum),
        }));
      return result(
        `${ctx.label("cash_flow")} - ${p.name}`,
        rows,
        {
          period: "Period", in_baseline: "In, baseline", in_actual: "In, received", in_forecast: "In, forecast", out_baseline: "Out, baseline", out_actual: "Out, paid", out_forecast: "Out, forecast", net_forecast: "Net, forecast",
          net_forecast_cumulative: "Net to date, forecast",
        },
        ctx.reader.canExport(ctx.caller, CashFlowController, "get"),
        {
          project: p.name, as_of: body.asOf, baseline: body.baseline?.name ?? null, expected_completion: body.forecast.completion,
          to_date: now && { received: money(now.inflow?.actualCum), paid: money(now.outflow?.actualCum), net: money(now.net?.actualCum), planned_in: money(now.inflow?.baselineCum), planned_out: money(now.outflow?.baselineCum) },
          still_expected: body.forecast.totals,
        },
      );
    },
  }),

  commercial_records: operation({
    describe: `{record: ${COMMERCIAL.join("|")}, project?, status?, unpaid?, search?, table?}: purchase, vendor and client documents with party, dates, status, amount, paid and outstanding. A vendor credit note has kind "credit note" and a negative amount, so totals subtract it. status is one of the record's own (draft, submitted, approved ...); unpaid keeps orders and invoices with an amount outstanding.`,
    columns: "code kind about party reference date due status amount paid outstanding overdue",
    perProject: true,
    reads: COMMERCIAL.map((r): Endpoint => [COMMERCIAL_READS[r].controller, "list"]),
    args: { ...common, record: z.enum(COMMERCIAL), status: z.string().max(40).optional(), unpaid: z.boolean().optional() },
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const list = (await COMMERCIAL_READS[a.record].rows(ctx, p.id)).filter((r) => (!a.status || plain(r.status) === plain(a.status)) && (!a.unpaid || (r.status !== "cancelled" && Number(r.outstanding ?? 0) > 0)));
      const rows = list.map((r) => ({ ...r, status: ctx.label(r.status), overdue: r.due && r.due < ctx.today && Number(r.outstanding ?? 0) > 0 ? "yes" : null, amount: money(r.amount), paid: money(r.paid), outstanding: money(r.outstanding) }));
      const kept = searched(rows, a.search);
      const received = a.record === "client_invoices";
      return result(
        `${ctx.label(a.record.replace(/s$/, ""), "many")} - ${p.name}`,
        kept,
        { code: "Code", kind: "Kind", about: "About", party: ctx.label("party"), reference: "Reference", date: "Date", due: "Due", status: "Status", amount: "Amount", paid: received ? "Received" : "Paid", outstanding: "Outstanding", overdue: "Overdue" },
        ctx.reader.canExport(ctx.caller, COMMERCIAL_READS[a.record].controller, "list" as never),
        { project: p.name, by_status: countBy(kept.map((r) => r.status as string)), amount_total: total(kept.map((r) => r.amount as number | null)) },
      );
    },
  }),

  design_files: operation({
    describe: "{project?, search?, table?}: drawings and other design files with status, latest version and who decided; the facts give the state of the design stage and what holds back its freeze.",
    columns: "code file folder status version uploaded uploaded_by decided_by note",
    perProject: true,
    reads: [[DesignController, "overview"]],
    args: common,
    async run(ctx, a) {
      const p = findProject(ctx, a.project);
      const body = await ctx.reader.read(ctx.caller, DesignController, "overview", p.id);
      const folders = new Map(body.folders.map((f) => [f.id, f.name]));
      const rows = body.files.map((f) => ({ code: f.code, file: f.name, folder: folders.get(f.folderId ?? "") ?? null, status: ctx.label(f.status), version: f.latest?.version ?? null, uploaded: day(f.latest?.uploadedAt), uploaded_by: f.latest?.uploadedBy?.name ?? null, decided_by: f.latest?.decidedBy?.name ?? null, note: f.latest?.decisionNote ?? f.latest?.note ?? null }));
      return result(
        `${ctx.label("design_file", "many")} - ${p.name}`,
        searched(rows, a.search),
        { code: "Code", file: ctx.label("design_file"), folder: "Folder", status: "Status", version: "Version", uploaded: "Uploaded", uploaded_by: "Uploaded by", decided_by: "Decided by", note: "Note" },
        ctx.reader.canExport(ctx.caller, DesignController, "overview"),
        { project: p.name, stage: body.stage.status, frozen_at: day(body.stage.frozenAt), not_frozen_because: body.stage.blockedBecause, by_status: body.counts },
      );
    },
  }),

  access: operation({
    describe: "{role?, module?, all?, table?}: what a role may do. Without arguments the person's own role: each part of the system with its actions, whether amounts are visible, whether every project is. module compares the roles on one part; all lists every role. Other roles only for someone who manages users.",
    columns: "part actions role every_project amounts_seen people",
    reads: [[RolesController, "get"]],
    args: { role: z.string().trim().min(1).max(60).optional(), module: z.enum(MODULE_KEYS).optional(), all: z.boolean().optional(), table: common.table },
    async run(ctx, a) {
      const own = ctx.caller.access.role.key;
      const nameOf = (r: { key: string; name: string | null }) => r.name ?? ctx.label(r.key);
      const others = can(ctx.caller.access, "users", "view");
      let roles = [await ctx.reader.read(ctx.caller, RolesController, "get", own)];
      if (a.role || a.all || (a.module && others)) {
        const wanted = a.role && plain(a.role);
        const isIt = (r: { key: string; name: string | null }) => plain(r.key) === wanted || plain(nameOf(r)) === wanted;
        if (!wanted || !isIt(roles[0]!)) {
          // The endpoint only names roles for other screens; what they may do is for the people who manage them.
          if (!others) throw new AssistantError(`Your role shows only its own access. Ask someone who manages ${ctx.label("user", "many")} about other roles`);
          const list = await ctx.reader.read(ctx.caller, RolesController, "list");
          roles = wanted ? list.filter(isIt) : list;
          if (!roles.length) throw new AssistantError(`There is no role called "${a.role}". There are: ${list.map(nameOf).join(", ")}`);
        }
      }
      const actionsOn = (r: (typeof roles)[number], m: ModuleKey) => r.permissions[m]?.join(", ") || "none";
      const moduleName = (m: (typeof MODULES)[number]) => ctx.label(m.labelKey, m.labelForm);
      const one = roles.length === 1 && !a.module ? roles[0]! : null;
      const about = (r: (typeof roles)[number]) => ({
        role: nameOf(r), every_project: r.allProjects ? "yes" : "only those they are added to", amounts_seen: SENSITIVITY_TAGS.filter((t) => r.fields.includes(t)).map((t) => ctx.label(t)).join(", ") || "none", people: others ? r.memberCount : null,
      });
      const module = MODULES.find((m) => m.key === a.module);
      return result(
        one ? `Access of ${nameOf(one)}` : module ? `Access to ${moduleName(module)}` : ctx.label("role", "many"),
        one ? MODULES.map((m) => ({ part: moduleName(m), actions: actionsOn(one, m.key) })) : roles.map((r) => ({ ...about(r), ...(module ? { actions: actionsOn(r, module.key) } : {}) })),
        one ? { part: "Part of the system", actions: "May" } : { role: ctx.label("role"), actions: "May", people: ctx.label("user", "many"), every_project: `Every ${ctx.label("project")}`, amounts_seen: "Amounts seen" },
        true,
        { own_role: nameOf({ key: own, name: ctx.caller.access.role.name }), ...(one ? about(one) : {}), ...(module ? { part: moduleName(module) } : {}), note: "approve means the role can be asked to; the approval steps of the company say who is" },
      );
    },
  }),

  people: operation({
    describe: "{project?, role?, search?, table?}: who works on a project and their role; without project every person of the company with role, projects and whether they are active, for someone who manages users.",
    columns: "name role active projects",
    reads: [[ProjectsController, "members"], [RolesController, "members"]],
    args: { ...common, role: z.string().trim().min(1).max(60).optional() },
    async run(ctx, a) {
      // Phone numbers and emails are left out: they would go to the language model for no answer.
      const everyone = !a.project && ctx.reader.allowed(ctx.caller, RolesController, "members");
      // Someone who may not list the company's people still sees those of each of their projects.
      if (!a.project && !everyone && !ctx.project && ctx.projects.length > 1) return everyProject(ctx, (one) => operations.people!.run(one, a as never));
      const p = everyone ? null : findProject(ctx, a.project);
      const names = new Map(ctx.projects.map((x) => [x.id, x.name]));
      const [members, roles] = p
        ? [(await ctx.reader.read(ctx.caller, ProjectsController, "members", p.id)).map((m) => ({ name: m.name, key: m.role, role: m.roleName ?? ctx.label(m.role), active: null, projects: null })), null]
        : await Promise.all([
            ctx.reader.read(ctx.caller, RolesController, "members").then((l) => l.map((m) => ({ name: m.name, key: m.role, role: ctx.label(m.role), active: m.active ? "yes" : "no", projects: m.projectIds.map((id) => names.get(id)).filter(Boolean).join(", ") || null }))),
            ctx.reader.read(ctx.caller, RolesController, "list"),
          ]);
      const custom = new Map(roles?.map((r) => [r.key, r]));
      const rows = members
        .map((m) => ({ name: m.name, key: m.key, role: custom.get(m.key)?.name ?? m.role, active: m.active, projects: custom.get(m.key)?.allProjects ? "every one" : m.projects }))
        .filter((m) => !a.role || plain(m.key) === plain(a.role) || plain(m.role) === plain(a.role))
        .map(({ key: _, ...m }) => m);
      return result(
        `${ctx.label("user", "many")}${p ? ` - ${p.name}` : ""}`,
        searched(rows, a.search),
        { name: "Name", role: ctx.label("role"), active: "Active", projects: ctx.label("project", "many") },
        true,
        { project: p?.name ?? null, by_role: countBy(rows.map((r) => r.role)) },
      );
    },
  }),

  approval_steps: operation({
    describe: "{module?, table?}: who approves each kind of record in this company: the steps in order, the role or person at each, and the amount from which a step applies.",
    columns: "record step approver from_amount",
    reads: [[ApprovalsController, "workflows"]],
    args: { module: z.enum(MODULE_KEYS).optional(), table: common.table },
    async run(ctx, a) {
      const list = (await ctx.reader.read(ctx.caller, ApprovalsController, "workflows")).filter((w) => !a.module || w.module === a.module);
      const rows = list.flatMap((w) =>
        w.steps.map((s, i) => ({ record: ctx.label(w.labelKey), step: `${i + 1}. ${s.name}`, approver: s.approver.name ?? (s.approver.kind === "role" ? ctx.label(s.approver.role) : null), from_amount: money(s.minAmount) })),
      );
      return result(`${ctx.label("approval")} steps`, rows, { record: "Record", step: "Step", approver: "Approver", from_amount: "Only from amount" }, true, {});
    },
  }),

  parties: operation({
    describe: "{kind?: customer|vendor|subcontractor|consultant, search?, table?}: companies on record with what they are to us.",
    columns: "name kind state",
    reads: [[LookupsController, "parties"]],
    args: { search: common.search, table: common.table, kind: z.enum(["customer", "vendor", "subcontractor", "consultant"]).optional() },
    async run(ctx, a) {
      const list = await ctx.reader.read(ctx.caller, LookupsController, "parties", a.kind);
      const rows = list.map((p) => ({ name: p.name, kind: p.roles.map((r) => ctx.label(r)).join(", "), state: p.state }));
      return result(ctx.label(a.kind ?? "party", "many"), searched(rows, a.search), { name: "Name", kind: "Kind", state: "State" }, ctx.reader.canExport(ctx.caller, LookupsController, "parties"), {});
    },
  }),
};
