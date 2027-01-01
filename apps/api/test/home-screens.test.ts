import { type INestApplication } from "@nestjs/common";
import { DEFAULT_HOME_LAYOUT, WIDGETS } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Money = string | null;

interface CashMonth {
  month: string;
  inflowBaseline: Money;
  inflowBaselineCum: Money;
  inflowActual: Money;
  inflowActualCum: Money;
  inflowForecast: Money;
  outflowBaseline: Money;
  outflowActual: Money;
  outflowActualCum: Money;
}
interface CostRisk {
  projectId: string;
  budgetTotal: Money;
  budgetOfWorkDone: Money;
  costToDate: Money;
  costOverrun: Money;
  costOverrunPercent: number | null;
}
interface Approval {
  id: string;
  projectId: string;
  title: string;
  amount: string | null;
  canDecide: boolean;
  status: string;
}
interface Portfolio {
  widgets: string[];
  projects: { id: string; code: string }[];
  approvals: Approval[] | null;
  cashFlow: { currentMonth: string; months: CashMonth[]; toDate: CashMonth | null } | null;
  costRisk: CostRisk[] | null;
}
interface ProjectHome {
  widgets: string[];
  targets:
    | { periodId: string; start: string; end: string; status: string; targetValue: number | null; achievedBeforeValue: number | null; targetCumValue: number | null; targetPercent: number | null }[]
    | null;
  milestones: { id: string; wbs: string; plannedDate: string | null; projectedDate: string | null; actualDate: string | null; status: string; delayDays: number | null; critical: boolean }[] | null;
  hindrances: { periodId: string; allocationId: string; recoveryAction: string; task: { id: string; dueDate: string | null; overdue: boolean } }[] | null;
}
interface FlowValues {
  baseline: string;
  actual: string | null;
  actualCum: string | null;
}
interface CashFlowReport {
  currentMonth: string;
  periods: { key: string; inflow: FlowValues; outflow: FlowValues }[];
}

/**
 * Full home screens (domain model 19, backlog F4): every figure on the director's portfolio and the project manager's
 * project overview matches the report it comes from, on the same day.
 */
describe("home screens", () => {
  let app: INestApplication;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;
  let planner: Agent;
  let db: Client;
  let ids: Record<string, string>;

  beforeAll(async () => {
    app = await createTestApp();
    [admin, pm, site, planner] = await Promise.all(["admin@navkar.demo", "pm@navkar.demo", "site@navkar.demo", "planner@navkar.demo"].map((e) => loginAs(app, e)));
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const home = (await admin.get("/api/v1/portfolio").expect(200)).body as Portfolio;
    ids = Object.fromEntries(home.projects.map((p) => [p.code, p.id]));
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const portfolio = async (who: Agent) => (await who.get("/api/v1/portfolio").expect(200)).body as Portfolio;
  const projectHome = async (who: Agent, code: string) => (await who.get(`/api/v1/projects/${ids[code]}/home`).expect(200)).body as ProjectHome;

  describe("director", () => {
    it("lists the approvals waiting for the caller: the pending requests each project's approval list says they can decide", async () => {
      for (const who of [admin, pm, site]) {
        const home = await portfolio(who);
        const expected: string[] = [];
        for (const p of home.projects) {
          const list = (await who.get(`/api/v1/projects/${p.id}/approvals?status=pending`).expect(200)).body as Approval[];
          expected.push(...list.filter((r) => r.canDecide).map((r) => r.id));
        }
        expect(home.approvals!.map((a) => a.id).sort()).toEqual(expected.sort());
      }
      // The seed leaves a road variation with the director, and the variation and measurements with project managers.
      const director = (await portfolio(admin)).approvals!;
      expect(director.map((a) => a.title)).toContain("Variation V-001: Granular sub-base for widened shoulders");
      // An admin may decide every step (ADR 0011, amended 2026-12-15), so the project managers' requests are listed too.
      expect(director.map((a) => a.title)).toContain("Variation V-002: Plaster to lift lobbies");
      expect(director.every((a) => a.status === "pending" && a.canDecide)).toBe(true);
      const manager = (await portfolio(pm)).approvals!;
      expect(manager.map((a) => a.title)).toContain("Variation V-002: Plaster to lift lobbies");
      expect(manager.map((a) => a.title)).not.toContain("Variation V-001: Granular sub-base for widened shoulders");
      expect((await portfolio(site)).approvals).toEqual([]);
    });

    it("adds up each project's cash flow report into cash flow vs budget", async () => {
      const home = await portfolio(admin);
      const reports = await Promise.all(home.projects.map(async (p) => (await admin.get(`/api/v1/projects/${p.id}/cash-flow`).expect(200)).body as CashFlowReport));
      const sum = (month: string, flow: "inflow" | "outflow", key: keyof FlowValues) => reports.reduce((t, r) => t + Number(r.periods.find((x) => x.key === month)?.[flow][key] ?? 0), 0);
      const cf = home.cashFlow!;
      expect(cf.months.length).toBeGreaterThan(6);
      for (const m of cf.months) {
        expect(Number(m.inflowBaseline), m.month).toBeCloseTo(sum(m.month, "inflow", "baseline"), 2);
        expect(Number(m.outflowBaseline), m.month).toBeCloseTo(sum(m.month, "outflow", "baseline"), 2);
        if (m.inflowActual !== null) expect(Number(m.inflowActual), m.month).toBeCloseTo(sum(m.month, "inflow", "actual"), 2);
        if (m.outflowActual !== null) expect(Number(m.outflowActual), m.month).toBeCloseTo(sum(m.month, "outflow", "actual"), 2);
      }
      // To date: each report's cumulative actual in the current month (received and paid, the default bases).
      const toDate = cf.toDate!;
      expect(toDate.month).toBe(cf.currentMonth);
      const cum = (flow: "inflow" | "outflow") => reports.reduce((t, r) => t + Number(r.periods.find((x) => x.key === r.currentMonth)?.[flow].actualCum ?? 0), 0);
      expect(Number(toDate.inflowActualCum)).toBeCloseTo(cum("inflow"), 2);
      expect(Number(toDate.outflowActualCum)).toBeCloseTo(cum("outflow"), 2);
      expect(Number(toDate.inflowActualCum)).toBeGreaterThan(0);
      expect(Number(toDate.inflowBaselineCum)).toBeGreaterThan(Number(toDate.inflowActualCum));
    });

    it("finds cost overrun risk from the BOQ budget and the cost incurred to date", async () => {
      const home = await portfolio(admin);
      for (const p of home.projects.filter((x) => x.code !== "OC-01")) {
        const risk = home.costRisk!.find((r) => r.projectId === p.id)!;
        const boq = (await admin.get(`/api/v1/projects/${p.id}/boq`).expect(200)).body as {
          isLeaf: boolean;
          budgetAmount: string;
          budgetRate: string | null;
          doneQuantity: string;
          allocatedQuantity: string;
        }[];
        const leaves = boq.filter((i) => i.isLeaf);
        expect(Number(risk.budgetTotal), p.code).toBeCloseTo(
          leaves.reduce((t, i) => t + Number(i.budgetAmount), 0),
          1,
        );
        expect(Number(risk.budgetOfWorkDone), p.code).toBeCloseTo(
          leaves.reduce((t, i) => t + Math.min(Number(i.doneQuantity), Number(i.allocatedQuantity)) * Number(i.budgetRate ?? 0), 0),
          1,
        );
        // Cost incurred: the cash flow report's cumulative actual outflow, invoiced or paid, whichever is more, less the
        // tax of the vendor invoices and of the payments against them (budget rates are before tax).
        const invoices = ((await admin.get(`/api/v1/projects/${p.id}/vendor-invoices`).expect(200)).body as { kind: string; status: string; invoiceDate: string; gst: string; total: string; paid: string }[]).filter((v) => v.status === "approved");
        const tax = {
          invoiced: invoices.reduce((t, v) => t + (v.kind === "credit_note" ? -1 : 1) * Number(v.gst), 0),
          paid: invoices.reduce((t, v) => t + (Number(v.paid) * Number(v.gst)) / Number(v.total), 0),
        };
        const outflowToDate = async (basis: string) => {
          const cash = (await admin.get(`/api/v1/projects/${p.id}/cash-flow?outflowBasis=${basis}`).expect(200)).body as CashFlowReport;
          return Number(cash.periods.find((x) => x.key === cash.currentMonth)?.outflow.actualCum ?? 0);
        };
        expect(Number(risk.costToDate), p.code).toBeCloseTo(Math.max((await outflowToDate("invoiced")) - tax.invoiced, (await outflowToDate("paid")) - tax.paid), 1);
        expect(Number(risk.costOverrun)).toBeCloseTo(Number(risk.costToDate) - Number(risk.budgetOfWorkDone), 2);
      }
      // The seed's road costs run above budget; the building's within it. Worst first.
      const road = home.costRisk!.find((r) => r.projectId === ids["SH17-W"])!;
      const building = home.costRisk!.find((r) => r.projectId === ids["WFR-01"])!;
      expect(Number(road.costOverrun)).toBeGreaterThan(0);
      expect(Number(building.costOverrun)).toBeLessThan(0);
      expect(home.costRisk![0]!.projectId).toBe(road.projectId);
    });

    it("leaves out money widgets for a role without the tag, and their figures", async () => {
      const director = await portfolio(admin);
      expect(director.widgets).toEqual(WIDGETS.portfolio.map((w) => w.key));
      const noMoney = await portfolio(planner);
      expect(noMoney.widgets).not.toContain("cash_flow");
      expect(noMoney.widgets).not.toContain("money");
      expect(noMoney.widgets).not.toContain("cost_risk");
      expect(noMoney.widgets).toContain("approvals");
      expect(noMoney.cashFlow).toBeNull();
      expect(noMoney.costRisk).toBeNull();
      // Approval amounts are contract money.
      for (const a of noMoney.approvals!) expect(a.amount).toBeNull();
      const project = await projectHome(planner, "WFR-01");
      expect(project.widgets).not.toContain("cash_flow");
      expect(project.targets!.length).toBeGreaterThan(0);
      for (const t of project.targets!) {
        expect(t.targetValue).toBeNull();
        expect(t.targetCumValue).toBeNull();
      }
      // The target line itself is a percent, which the role sees.
      expect(project.targets!.some((t) => t.targetPercent !== null)).toBe(true);
    });

    it("orders and hides widgets from the company's home layout, which a project cannot override", async () => {
      const homeLayout = { portfolio: { order: ["approvals", "summary"], hidden: ["map", "cost_risk"] }, project: { order: ["milestones", "hindrances"], hidden: ["spatial"] } };
      await admin.patch("/api/v1/settings").send({ set: { homeLayout } }).expect(200);
      try {
        const home = await portfolio(admin);
        expect(home.widgets.slice(0, 2)).toEqual(["approvals", "summary"]);
        expect(home.widgets).not.toContain("map");
        expect(home.widgets).not.toContain("cost_risk");
        // A hidden widget's figures are not worked out.
        expect(home.costRisk).toBeNull();
        const project = await projectHome(pm, "SH17-W");
        expect(project.widgets.slice(0, 2)).toEqual(["milestones", "hindrances"]);
        expect(project.widgets).not.toContain("spatial");
        const bad = await admin.patch(`/api/v1/projects/${ids["SH17-W"]}/settings`).send({ set: { homeLayout } }).expect(400);
        expect(bad.body.message).toMatch(/company setting/);
        await admin
          .patch("/api/v1/settings")
          .send({ set: { homeLayout: { ...DEFAULT_HOME_LAYOUT, portfolio: { order: ["nope"], hidden: [] } } } })
          .expect(400);
      } finally {
        await admin
          .patch("/api/v1/settings")
          .send({ reset: ["homeLayout"] })
          .expect(200);
      }
      expect((await portfolio(admin)).widgets).toEqual(WIDGETS.portfolio.map((w) => w.key));
    });
  });

  describe("project manager", () => {
    it("draws the target line from each period's target, as the period review reports it", async () => {
      for (const code of ["WFR-01", "SH17-W"]) {
        const home = await projectHome(pm, code);
        const curve = (await pm.get(`/api/v1/projects/${ids[code]}/progress/curve`).expect(200)).body as { totalAllocated: string; months: { month: string; achievedCum: string | null }[] };
        expect(home.targets!.length).toBeGreaterThanOrEqual(2);
        for (const t of home.targets!) {
          const review = (await pm.get(`/api/v1/projects/${ids[code]}/periods/${t.periodId}`).expect(200)).body as { period: { summary: { targetValue: number } } };
          expect(t.targetValue, `${code} ${t.start}`).toBeCloseTo(review.period.summary.targetValue, 1);
          // Achieved before the period: the S-curve's cumulative achieved at the end of the month before (periods are months here).
          const before = [...curve.months].reverse().find((m) => m.month < t.start.slice(0, 7));
          expect(t.achievedBeforeValue!, `${code} ${t.start}`).toBeCloseTo(Number(before?.achievedCum ?? 0), -1);
          expect(t.targetCumValue!).toBeCloseTo(t.achievedBeforeValue! + t.targetValue!, 1);
          expect(t.targetPercent!).toBeCloseTo((t.targetCumValue! / Number(curve.totalAllocated)) * 100, 1);
        }
      }
    });

    it("lists milestones, the zero-length activities without linked work, with the schedule forecast's dates", async () => {
      for (const code of ["WFR-01", "SH17-W"]) {
        const home = await projectHome(pm, code);
        const expected = await db.query(
          `select a.id from activities a where a.project_id = $1 and not a.is_summary and a.planned_start = a.planned_finish
             and not exists (select 1 from activity_allocations aa where aa.activity_id = a.id)`,
          [ids[code]],
        );
        expect(home.milestones!.map((m) => m.id).sort(), code).toEqual(expected.rows.map((r) => r.id as string).sort());
        expect(home.milestones!.length).toBeGreaterThanOrEqual(3);
        const forecast = (await pm.get(`/api/v1/projects/${ids[code]}/schedule/forecast`).expect(200)).body as {
          activities: { id: string; status: string; projectedFinish: string | null; actualFinish: string | null; delayDays: number | null; critical: boolean }[];
        };
        for (const m of home.milestones!) {
          const f = forecast.activities.find((a) => a.id === m.id)!;
          expect({ status: m.status, projectedDate: m.projectedDate, actualDate: m.actualDate, delayDays: m.delayDays, critical: m.critical }).toEqual({
            status: f.status,
            projectedDate: f.projectedFinish,
            actualDate: f.actualFinish,
            delayDays: f.delayDays,
            critical: f.critical,
          });
        }
        // By date.
        const dates = home.milestones!.map((m) => m.plannedDate!);
        expect(dates).toEqual([...dates].sort());
        // A milestone already reached, and one still ahead.
        expect(home.milestones!.some((m) => m.actualDate !== null)).toBe(true);
        expect(home.milestones!.some((m) => m.actualDate === null)).toBe(true);
      }
    });

    it("lists hindrances: open recovery actions of items reviewed behind target for the hindrance reason", async () => {
      for (const code of ["WFR-01", "SH17-W"]) {
        const home = await projectHome(pm, code);
        const periods = (await pm.get(`/api/v1/projects/${ids[code]}/periods`).expect(200)).body as { periods: { id: string; status: string }[] };
        const expected: string[] = [];
        for (const p of periods.periods.filter((x) => x.status === "closed")) {
          const review = (await pm.get(`/api/v1/projects/${ids[code]}/periods/${p.id}`).expect(200)).body as {
            rows: { allocationId: string; reason: string | null; task: { id: string; status: string } | null }[];
          };
          expected.push(...review.rows.filter((r) => r.reason === "hindrance" && r.task?.status === "open").map((r) => r.task!.id));
        }
        expect(home.hindrances!.map((h) => h.task.id).sort(), code).toEqual(expected.sort());
        expect(home.hindrances!.length, code).toBeGreaterThanOrEqual(1);
      }
      // The road's hindrance is its overdue recovery action.
      expect((await projectHome(pm, "SH17-W")).hindrances!.some((h) => h.task.overdue)).toBe(true);
    });

    it("shows only the caller's tasks in the open actions card", async () => {
      const mine = (await pm.get(`/api/v1/tasks?scope=mine&status=open&projectId=${ids["WFR-01"]}`).expect(200)).body as { assigneeName: string | null }[];
      const all = (await pm.get(`/api/v1/tasks?scope=all&status=open&projectId=${ids["WFR-01"]}`).expect(200)).body as { assigneeName: string | null }[];
      expect(mine.length).toBeGreaterThan(0);
      expect(new Set(mine.map((t) => t.assigneeName))).toEqual(new Set(["Vikram Shetty"]));
      expect(all.length).toBeGreaterThan(mine.length);
    });

    it("keeps another tenant's project out", async () => {
      const other = await loginAs(app, "owner@otherco.demo");
      await other.get(`/api/v1/projects/${ids["WFR-01"]}/home`).expect(404);
    });
  });
});
