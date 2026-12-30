import { type INestApplication } from "@nestjs/common";
import { decimal, DEFAULT_SETTINGS, FORECAST_BASES } from "@pmis/shared";
import ExcelJS from "exceljs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WorkCalendar } from "../src/schedule/calendar";
import { createTestApp, importBoq, importThroughEngine, loginAs, siteDay, siteToday } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Line {
  direction: "in" | "out";
  basis: string;
  kind: string;
  source: { kind: string; activityId?: string } | null;
  billId: string | null;
  billNumber: number | null;
  workMonth: string | null;
  billDate: string | null;
  certificationDate: string | null;
  date: string;
  overdue: boolean;
  terms: string | null;
  creditDays: number | null;
  gross: string;
  retention: string;
  amount: string;
}
interface Forecast {
  dataDate: string;
  completion: string;
  totals: { inflow: Record<string, string>; outflow: string };
  activities: Record<string, { wbs: string; name: string }>;
  lines: Line[];
}
interface Period {
  key: string;
  inflow: { actual: string | null; forecast: string; forecastCum: string };
  inflowForecastByBasis: Record<string, string>;
}

const today = siteToday();
const day = siteDay;
// Work falls on working days only, so a date on a Sunday can move it into the next month, or back into the last one.
const calendar = new WorkCalendar(DEFAULT_SETTINGS.calendars[0]!, day(-60));
const workMonthOf = (iso: string, dir: "on_or_after" | "on_or_before") => calendar.dateOf(calendar.indexOf(iso, dir)).slice(0, 7);
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const TERMS = {
  certificationDays: 10,
  creditDays: 30,
  retentionPercent: "5",
  retentionRelease: [
    { percent: "50", event: "completion" },
    { percent: "50", event: "defect_liability_end" },
  ],
  defectLiabilityMonths: 12,
  advanceAmount: "0",
  advanceRecoveryPercent: "0",
};

/**
 * Cash forecast from payment terms and projected dates (backlog C5, ADR 0015) on a fresh project.
 * BOQ: 1.1 Excavation 100 m3 @ 1,000 and 1.2 Footings 50 m3 @ 2,000, one allocation each, on activities A (under way)
 * and B (after A). Bill 1 is certified and part received, bill 2 is sent to the customer, a later measurement is not
 * billed yet, and more work is reported than measured.
 */
describe("cash forecast", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let projectId: string;
  let excavation: string;
  let bill1: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const decide = (agent: Agent, requestId: string) => agent.post(`/api/v1/approvals/${requestId}/decision`).send({ action: "approve" }).expect(200);
  const forecast = async () => (await pm.get(url("/cash-flow/forecast")).expect(200)).body as Forecast;
  const measure = async (allocationId: string, quantity: string, measuredOn: string) => {
    const m = (await site.post(url("/measurements")).send({ allocationId, measuredOn, rows: [{ quantity }] }).expect(201)).body as { id: string };
    await decide(pm, ((await site.post(url(`/measurements/${m.id}/submit`)).send({}).expect(201)).body as { id: string }).id);
  };
  const importProgramme = async (bStart: number, bFinish: number) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Programme");
    ws.addRow(["WBS", "Activity", "Start", "Finish", "Predecessors", "BOQ items"]);
    ws.addRow(["1", "Excavation", dmy(day(-40)), dmy(day(20)), "", "1.1"]);
    ws.addRow(["2", "Footings", dmy(day(bStart)), dmy(day(bFinish)), "1", "1.2"]);
    await importThroughEngine(pm, url("/imports/activity"), Buffer.from(await wb.xlsx.writeBuffer()), "programme.xlsx");
  };
  const activityId = async (wbs: string) => ((await pm.get(url("/activities")).expect(200)).body as { id: string; wbs: string }[]).find((a) => a.wbs === wbs)!.id;

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-CASH", name: "Cash Tower", vertical: "building", newCustomerName: "Cash Developers" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email in ('qs@navkar.demo', 'site@navkar.demo')
       on conflict do nothing`,
      [projectId],
    );
    const node = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("BOQ");
    ws.addRow(["Item No", "Description", "Unit", "Quantity", "Rate"]);
    for (const r of [["1", "Substructure"], ["1.1", "Excavation", "m3", 100, 1000], ["1.2", "Footings", "m3", 50, 2000]]) ws.addRow(r);
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    await importBoq(app, pm, projectId, file);
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    excavation = (await pm.post(url("/allocations")).send({ boqItemId: items.find((i) => i.code === "1.1")!.id, locationNodeId: node, quantity: 100 }).expect(201)).body.id;
    await pm.post(url("/allocations")).send({ boqItemId: items.find((i) => i.code === "1.2")!.id, locationNodeId: node, quantity: 50 }).expect(201);
    await decide(qs, ((await pm.post(url("/boq/submit")).send({}).expect(201)).body as { id: string }).id);
    await importProgramme(60, 120);
    await pm.put(url("/payment-terms")).send(TERMS).expect(200);

    // Bill 1: 40 m3 measured, certified 20 days ago, 10,000 of its 38,000 received.
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: day(-35), entries: [{ allocationId: excavation, quantity: 40 }] }).expect(201);
    await measure(excavation, "40", day(-32));
    bill1 = ((await pm.post(url("/bills")).send({ billDate: day(-30) }).expect(201)).body as { id: string }).id;
    await decide(qs, ((await pm.post(url(`/bills/${bill1}/submit`)).send({}).expect(201)).body as { id: string }).id);
    await pm.post(url(`/bills/${bill1}/certify`)).send({ certifiedOn: day(-20) }).expect(201);
    await pm.post(url("/receipts")).send({ billId: bill1, amount: "10000", receivedOn: day(-5) }).expect(201);
    // Bill 2: 20 m3 more, sent to the customer.
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: day(-12), entries: [{ allocationId: excavation, quantity: 20 }] }).expect(201);
    await measure(excavation, "20", day(-11));
    const bill2 = ((await pm.post(url("/bills")).send({ billDate: day(-10) }).expect(201)).body as { id: string }).id;
    await decide(qs, ((await pm.post(url(`/bills/${bill2}/submit`)).send({}).expect(201)).body as { id: string }).id);
    // 10 m3 measured since, and 5 m3 more reported than measured.
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: day(-2), entries: [{ allocationId: excavation, quantity: 15 }] }).expect(201);
    await measure(excavation, "10", day(-1));
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("gives every line its basis: certified, billed, measured not billed, planned", async () => {
    const f = await forecast();
    expect(f.dataDate).toBe(today);
    for (const l of f.lines) expect(FORECAST_BASES).toContain(l.basis);
    const inflow = f.lines.filter((l) => l.direction === "in");
    expect(new Set(inflow.map((l) => l.basis))).toEqual(new Set(FORECAST_BASES));

    // Bill 1: 40,000 less 5% retention is 38,000 payable; 28,000 still due 30 days after certification.
    expect(inflow.find((l) => l.kind === "bill" && l.basis === "certified")).toMatchObject({ billNumber: 1, date: day(10), amount: "28000", terms: "bill", certificationDate: day(-20) });
    // Bill 2: approved and sent today; expected certified 10 days after the claim and paid 30 days later.
    const billed = inflow.find((l) => l.kind === "bill" && l.basis === "billed")!;
    expect(billed).toMatchObject({ billNumber: 2, amount: "19000", certificationDate: day(10), date: day(40) });
    // 10 m3 measured since: billed at the end of this month under the contract's terms.
    expect(inflow.find((l) => l.basis === "measured_not_billed" && l.kind === "future_bill")).toMatchObject({ gross: "10000", retention: "500", amount: "9500", terms: "contract", source: { kind: "measured" } });
    // 5 m3 reported, not measured: planned, on the same bill.
    expect(inflow.find((l) => l.source?.kind === "reported")).toMatchObject({ basis: "planned", gross: "5000" });

    // Everything still to come adds up to the contract less what was received: 200,000 - 10,000.
    expect(decimal.sum(inflow.map((l) => l.amount))).toBe("190000");
    expect(decimal.sum(Object.values(f.totals.inflow))).toBe("190000");
    // Retention of every bill comes back at completion and after the defect liability period.
    expect(inflow.filter((l) => l.kind === "retention_release").map((l) => l.date)).toContain(f.completion);
  });

  it("moves future bills by a change in the contract's credit days; bills already made keep their own", async () => {
    const before = await forecast();
    await pm.put(url("/payment-terms")).send({ ...TERMS, creditDays: 45 }).expect(200);
    const after = await forecast();
    await pm.put(url("/payment-terms")).send(TERMS).expect(200);
    const key = (l: Line) => [l.kind, l.basis, l.billId, l.source?.kind, l.source?.activityId, l.workMonth].join("|");
    const moved = new Map(after.lines.map((l) => [key(l), l]));
    const future = before.lines.filter((l) => l.kind === "future_bill");
    expect(future.length).toBeGreaterThan(2);
    for (const l of future) {
      const d = new Date(`${l.date}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 15);
      expect(moved.get(key(l))!.date, key(l)).toBe(d.toISOString().slice(0, 10));
    }
    for (const l of before.lines.filter((x) => x.kind === "bill")) expect(moved.get(key(l))).toMatchObject({ date: l.date, creditDays: 30 });
  });

  it("moves an activity's remaining inflow to its projected months when it is delayed", async () => {
    const b = await activityId("2");
    const of = (f: Forecast) => f.lines.filter((l) => l.direction === "in" && l.source?.activityId === b);
    const before = of(await forecast());
    await importProgramme(150, 210);
    const after = of(await forecast());
    await importProgramme(60, 120);
    expect(before.map((l) => l.workMonth)[0]).toBe(workMonthOf(day(60), "on_or_after"));
    expect(after.map((l) => l.workMonth)[0]).toBe(workMonthOf(day(150), "on_or_after"));
    expect(after.at(-1)!.workMonth).toBe(workMonthOf(day(210), "on_or_before"));
    // The same 100,000 of footings, later.
    expect(decimal.sum(before.map((l) => l.gross))).toBe("100000");
    expect(decimal.sum(after.map((l) => l.gross))).toBe("100000");
    expect((await forecast()).activities[b]).toEqual({ wbs: "2", name: "Footings" });
  });

  it("builds the cash flow forecast from received cash and the forecast lines, split by basis", async () => {
    const [f, cf] = await Promise.all([forecast(), pm.get(url("/cash-flow")).expect(200)]);
    const periods = (cf.body as { periods: Period[] }).periods;
    const inflow = f.lines.filter((l) => l.direction === "in");
    expect(periods.at(-1)!.inflow.forecastCum).toBe(decimal.add("10000", decimal.sum(inflow.map((l) => l.amount))));
    const current = periods.find((p) => p.key === today.slice(0, 7))!;
    const dueThisMonth = inflow.filter((l) => l.date.slice(0, 7) === current.key);
    expect(current.inflow.forecast).toBe(decimal.add(current.inflowForecastByBasis.actual!, decimal.sum(dueThisMonth.map((l) => l.amount))));
    expect((cf.body as { forecast: { totals: Forecast["totals"] } }).forecast.totals).toEqual(f.totals);
  });

  it("keeps the forecast inside the tenant", async () => {
    await other.get(url("/cash-flow/forecast")).expect(404);
  });
});
