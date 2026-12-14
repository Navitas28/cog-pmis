import { type INestApplication } from "@nestjs/common";
import { DEFAULT_SETTINGS } from "@pmis/shared";
import ExcelJS from "exceljs";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
import { createTestApp, importBoq, importThroughEngine, loginAs, siteToday } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

interface Forecast {
  dataDate: string;
  calendar: { key: string; name: string };
  projectedFinish: string | null;
  baselineFinish: string | null;
  delayDays: number | null;
  criticalCount: number;
  activities: {
    id: string;
    wbs: string;
    status: string;
    actualStart: string | null;
    actualFinish: string | null;
    projectedStart: string | null;
    projectedFinish: string | null;
    slackDays: number | null;
    critical: boolean;
    delayDays: number | null;
  }[];
}

const DAY = 86_400_000;
const today = siteToday();
const at = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const dmy = (iso: string) => iso.split("-").reverse().join("-");

/** A seven-day calendar without holidays, so working days are calendar days and the expected dates stay simple. */
const SEVEN_DAY = { key: "seven_day_week", name: "Seven-day week", workdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], holidays: [] };

/**
 * Schedule calculation (backlog C4, ADR 0014). One linked activity A (20 days, started ten days ago on plan), then
 * B and C after it, and an unlinked side activity W with plenty of slack.
 */
describe("schedule calculation", () => {
  let app: INestApplication;
  let pm: Agent;
  let admin: Agent;
  let other: Agent;
  let projectId: string;
  let allocationId: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const forecast = async () => (await pm.get(url("/schedule/forecast")).expect(200)).body as Forecast;
  const byWbs = (f: Forecast, wbs: string) => f.activities.find((a) => a.wbs === wbs)!;
  const dates = (f: Forecast, wbs: string) => [byWbs(f, wbs).projectedStart, byWbs(f, wbs).projectedFinish];
  const record = (quantity: number, workDate: string) => pm.post(url("/progress-entries")).send({ mode: "allocations", workDate, entries: [{ allocationId, quantity }] }).expect(201);

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    admin = await loginAs(app, "admin@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    await admin.put("/api/v1/settings").send({ calendars: [...DEFAULT_SETTINGS.calendars, SEVEN_DAY] }).expect(200);

    projectId = (await pm.post("/api/v1/projects").send({ code: "T-FCST", name: "Forecast Tower", vertical: "building" }).expect(201)).body.id;
    await pm.put(url("/settings")).send({ scheduleCalendar: "seven_day_week" }).expect(200);
    const site = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const boq = await buildSampleBoq("building");
    await importBoq(app, pm, projectId, boq);
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    allocationId = (await pm.post(url("/allocations")).send({ boqItemId: items.find((i) => i.code === "1.1.a")!.id, locationNodeId: site, quantity: 1000 }).expect(201)).body.id;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Programme");
    ws.addRow(["WBS", "Activity", "Start", "Finish", "Predecessors", "BOQ items"]);
    ws.addRow(["1", "Excavation", dmy(at(-10)), dmy(at(9)), "", "1.1.a"]);
    ws.addRow(["2", "Footings", dmy(at(10)), dmy(at(19)), "1", ""]);
    ws.addRow(["3", "Columns", dmy(at(20)), dmy(at(29)), "2", ""]);
    ws.addRow(["4", "Boundary wall", dmy(at(0)), dmy(at(4)), "", ""]);
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    await importThroughEngine(pm, url("/imports/activity"), file, "programme.xlsx");
    await pm.post(url("/baselines")).send({ name: "Contract baseline" }).expect(201);
  });

  afterAll(async () => {
    // Other test files share the seeded tenant: leave its settings as they were.
    const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(`update projects set settings = '{}' where id = $1`, [projectId]);
    await db.query(`update tenants set settings = '{}' where code = 'navkar'`);
    await db.end();
    await app.close();
  });

  it("projects work not started from today on the project's calendar", async () => {
    const f = await forecast();
    expect(f.dataDate).toBe(today);
    expect(f.calendar).toEqual({ key: "seven_day_week", name: "Seven-day week" });
    // Excavation should have started ten days ago; nothing is recorded, so it runs its 20 days from today.
    expect(byWbs(f, "1")).toMatchObject({ status: "not_started", actualStart: null, delayDays: 10, critical: true });
    expect(dates(f, "1")).toEqual([today, at(19)]);
    expect(dates(f, "2")).toEqual([at(20), at(29)]);
    expect(dates(f, "3")).toEqual([at(30), at(39)]);
    expect(f.baselineFinish).toBe(at(29));
    expect([f.projectedFinish, f.delayDays]).toEqual([at(39), 10]);

    // The schedule screen says why work not started is late: Footings and Columns are pushed by the activity before
    // them, Excavation by nothing but the day. Planned percent is by value where work is linked, by time where not.
    const rows = (await pm.get(url("/activities")).expect(200)).body as { wbs: string; pushedBy: string | null; plannedBasis: string | null }[];
    expect(rows.map((r) => [r.wbs, r.pushedBy, r.plannedBasis])).toEqual([
      ["1", null, "value"],
      ["2", "1", "time"],
      ["3", "2", "time"],
      ["4", null, "time"],
    ]);
  });

  it("sets the actual start from progress and moves the activity, its successors and the project finish", async () => {
    // A quarter done, recorded ten days ago: 15 of 20 days remain from today.
    await record(250, at(-10));
    let f = await forecast();
    expect(byWbs(f, "1")).toMatchObject({ status: "in_progress", actualStart: at(-10), actualFinish: null, projectedStart: at(-10), projectedFinish: at(14), delayDays: 5 });
    expect(dates(f, "2")).toEqual([at(15), at(24)]);
    expect(dates(f, "3")).toEqual([at(25), at(34)]);
    expect([f.projectedFinish, f.delayDays]).toEqual([at(34), 5]);

    // Caught up to half: back on plan.
    await record(250, today);
    f = await forecast();
    expect(byWbs(f, "1").projectedFinish).toBe(at(9));
    expect(dates(f, "3")).toEqual([at(20), at(29)]);
    expect([f.projectedFinish, f.delayDays]).toEqual([at(29), 0]);
  });

  it("gives slack and the critical path", async () => {
    const f = await forecast();
    expect(f.activities.filter((a) => a.critical).map((a) => a.wbs)).toEqual(["1", "2", "3"]);
    expect(f.criticalCount).toBe(3);
    // The boundary wall can slip from day 4 to day 29.
    expect(byWbs(f, "4")).toMatchObject({ slackDays: 25, critical: false });
  });

  it("sets the actual finish once the linked work is complete, and successors follow it", async () => {
    await record(500, today);
    const f = await forecast();
    expect(byWbs(f, "1")).toMatchObject({ status: "done", actualStart: at(-10), actualFinish: today, slackDays: null, critical: false, delayDays: -9 });
    expect(dates(f, "2")).toEqual([at(10), at(19)]);

    // The activity list carries the same figures for the schedule screen.
    const rows = (await pm.get(url("/activities")).expect(200)).body as Forecast["activities"];
    expect(rows.find((r) => r.wbs === "1")).toMatchObject({ actualFinish: today, status: "done" });
    expect(rows.find((r) => r.wbs === "3")).toMatchObject({ projectedFinish: at(29), critical: true, slackDays: 0, delayDays: 0 });
  });

  it("follows the project's calendar choice", async () => {
    await pm.put(url("/settings")).send({}).expect(200);
    const f = await forecast();
    expect(f.calendar.key).toBe("six_day_week");
    // On the six-day week nothing is projected on a Sunday, and the boundary wall's 25 calendar days of slack lose their Sundays.
    const open = f.activities.filter((a) => a.status !== "done");
    for (const a of open) for (const d of [a.projectedStart!, a.projectedFinish!]) expect(new Date(`${d}T00:00:00Z`).getUTCDay(), `${a.wbs} on ${d}`).not.toBe(0);
    expect(byWbs(f, "4").slackDays).toBeLessThan(25);
    expect(byWbs(f, "4").slackDays).toBeGreaterThanOrEqual(20);
    await pm.put(url("/settings")).send({ scheduleCalendar: "seven_day_week" }).expect(200);
  });

  it("keeps calendars a company setting: a project picks one but cannot define its own", async () => {
    const res = await pm.put(url("/settings")).send({ calendars: [SEVEN_DAY], scheduleCalendar: "seven_day_week" }).expect(400);
    expect(res.body.message).toMatch(/company setting/);
  });

  it("keeps the forecast inside the tenant", async () => {
    await other.get(url("/schedule/forecast")).expect(404);
  });
});
