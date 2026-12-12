import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Client } from "pg";
import { extractText, getDocumentProxy } from "unpdf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

interface ReviewRow {
  allocationId: string;
  itemCode: string;
  achieved: number;
  cumulative: number;
  measured: number | null;
}
interface ActivityRow {
  wbs: string;
  name: string;
  status: string;
  plannedStart: string | null;
  plannedFinish: string | null;
  actualStart: string | null;
  actualFinish: string | null;
  plannedPercent: number | null;
  achievedPercent: number | null;
  donePercent: number | null;
  measuredPercent: number | null;
}
interface Review {
  period: { id: string; status: string; start: string; end: string };
  rows: ReviewRow[];
  activities: ActivityRow[];
}

const DAY = 86_400_000;
/** Today at the site (Asia/Kolkata), as the API reads it. */
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dmy = (iso: string) => iso.split("-").reverse().join("-");
/** Last month: the project follows the default rule, calendar months closing on the last day. */
const end = addDays(`${today.slice(0, 7)}-01`, -1);
const start = `${end.slice(0, 7)}-01`;

async function pdfText(body: Buffer) {
  const pdf = await getDocumentProxy(new Uint8Array(body));
  return (await extractText(pdf, { mergePages: true })).text;
}

/**
 * Period snapshots and report (backlog C7, ADR 0017) on a fresh project. BOQ: 1 Excavation 1,000 m3 at 450
 * (budget 380), 2 Concrete 200 m3 at 6,500 (budget 5,200), each allocated in full at the site. Excavation is planned
 * over last month, concrete after it. Last month 300 m3 were excavated and 250 m3 measured.
 */
describe("period snapshots and report", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let projectId: string;
  let excavation: string;
  let periodId: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const decide = (agent: Agent, requestId: string, action: string) => agent.post(`/api/v1/approvals/${requestId}/decision`).send({ action });
  const review = async () => (await pm.get(url(`/periods/${periodId}`)).expect(200)).body as Review;
  const report = (version: string, agent = pm) =>
    agent
      .get(url(`/periods/${periodId}/report?version=${version}`))
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
  const measure = async (allocationId: string, quantity: string, measuredOn: string) => {
    const m = (await site.post(url("/measurements")).send({ allocationId, measuredOn, rows: [{ quantity }] }).expect(201)).body as { id: string };
    const req = (await site.post(url(`/measurements/${m.id}/submit`)).send({}).expect(201)).body as { id: string };
    await decide(pm, req.id, "approve").expect(200);
  };
  const record = (allocationId: string, quantity: number, workDate: string) =>
    pm.post(url("/progress-entries")).send({ mode: "allocations", workDate, entries: [{ allocationId, quantity }] }).expect(201);

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    const qs = await loginAs(app, "qs@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-PREP", name: "Report Plaza", vertical: "building" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email in ('qs@navkar.demo', 'site@navkar.demo')
       on conflict do nothing`,
      [projectId],
    );
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("BOQ");
    ws.addRow(["Item No", "Description", "Unit", "Quantity", "Rate", "Budget rate"]);
    ws.addRow(["1", "Excavation in soil", "m3", 1000, 450, 380]);
    ws.addRow(["2", "Concrete in footings", "m3", 200, 6500, 5200]);
    const file = Buffer.from(await wb.xlsx.writeBuffer());
    const a = await pm.post(url("/boq/import/analyse")).attach("file", file, "boq.xlsx").expect(200);
    await pm.post(url("/boq/import/commit")).attach("file", file, "boq.xlsx").field({ headerRow: String(a.body.headerRow), mapping: JSON.stringify(a.body.mapping) }).expect(201);
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    const allocate = async (code: string, quantity: number) =>
      (await pm.post(url("/allocations")).send({ boqItemId: items.find((i) => i.code === code)!.id, locationNodeId: siteNode, quantity }).expect(201)).body.id as string;
    excavation = await allocate("1", 1000);
    await allocate("2", 200);
    const req = (await pm.post(url("/boq/submit")).send({}).expect(201)).body as { id: string };
    await decide(qs, req.id, "approve").expect(200);

    const prog = new ExcelJS.Workbook();
    const ps = prog.addWorksheet("Programme");
    ps.addRow(["WBS", "Activity", "Start", "Finish", "Predecessors", "BOQ items"]);
    ps.addRow(["1", "Excavation", dmy(start), dmy(end), "", "1"]);
    ps.addRow(["2", "Footing concrete", dmy(addDays(end, 1)), dmy(addDays(end, 30)), "1", "2"]);
    await importThroughEngine(pm, url("/imports/activity"), Buffer.from(await prog.xlsx.writeBuffer()), "programme.xlsx");
    await pm.post(url("/baselines")).send({ name: "Contract baseline" }).expect(201);

    await record(excavation, 300, addDays(start, 4));
    await measure(excavation, "250", addDays(start, 9));
    periodId = (await pm.post(url("/periods")).send({ startDate: start }).expect(201)).body.id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("refuses a report before the period is closed", async () => {
    await report("internal").expect(409);
  });

  it("freezes measured quantity per allocation and a snapshot per activity at close", async () => {
    const live = await review();
    expect(live.activities.find((a) => a.wbs === "1")).toMatchObject({ status: "in_progress", actualStart: addDays(start, 4), donePercent: 30, measuredPercent: 25 });

    const closed = (await pm.post(url(`/periods/${periodId}/close`)).expect(201)).body as { snapshots: number; activitySnapshots: number };
    expect(closed).toMatchObject({ snapshots: 2, activitySnapshots: 2 });

    const r = await review();
    expect(r.rows.find((x) => x.allocationId === excavation)).toMatchObject({ achieved: 300, cumulative: 300, measured: 250 });
    const exc = r.activities.find((a) => a.wbs === "1")!;
    expect(exc).toMatchObject({ name: "Excavation", status: "in_progress", plannedStart: start, plannedFinish: end, actualStart: addDays(start, 4), actualFinish: null });
    expect([exc.plannedPercent, exc.achievedPercent, exc.donePercent, exc.measuredPercent]).toEqual([100, 30, 30, 25]);
    expect(r.activities.find((a) => a.wbs === "2")).toMatchObject({ status: "not_started", donePercent: 0, plannedPercent: 0 });

    await expect(db.query(`update period_activity_snapshots set done_percent = 0 where period_id = $1`, [periodId])).rejects.toThrow(/frozen/);
    await expect(db.query(`update period_snapshots set measured_quantity = 0 where period_id = $1`, [periodId])).rejects.toThrow(/frozen/);
  });

  it("generates the internal version with rates, amounts, budget cost and margin", async () => {
    // The shortfall is reviewed first: reason and recovery action show in the report.
    const owner = (await db.query(`select id from identities where email = 'pm@navkar.demo'`)).rows[0].id as string;
    await pm
      .put(url(`/periods/${periodId}/variances/${excavation}`))
      .send({ reason: "material", recoveryAction: "Hire a second excavator for 12,000 a day", ownerId: owner, dueDate: addDays(today, 7) })
      .expect(200);
    const res = await report("internal").expect(200);
    expect(res.headers["content-type"]).toBe("application/pdf");
    expect(res.headers["content-disposition"]).toBe(`attachment; filename="T-PREP-period-${start}-to-${end}-internal.pdf"`);
    const text = await pdfText(res.body as Buffer);
    expect(text).toContain("Report Plaza");
    expect(text).toContain("Internal");
    expect(text).toContain("Excavation in soil");
    // Rate, achieved amount (300 x 450), budget cost (300 x 380) and margin.
    for (const figure of ["450.00", "1,35,000", "1,14,000", "21,000", "Margin", "Material", "Hire a second excavator"]) expect(text).toContain(figure);
  });

  it("generates the customer version with quantities and progress but no rates, amounts, costs or margins", async () => {
    const res = await report("customer", site).expect(200);
    const text = await pdfText(res.body as Buffer);
    expect(text).toContain("Report Plaza");
    expect(text).toContain("Excavation in soil");
    expect(text).toContain("Excavation");
    expect(text).toMatch(/\b300\b/);
    expect(text).toMatch(/\b250\b/);
    // Shares of all allocated work weighted by value, without showing the values: excavation is 450,000 of 1,750,000.
    expect(text).toMatch(/Planned by .{11} 25\.7%/);
    expect(text).toMatch(/Done by .{11} 7\.7%/);
    expect(text).toMatch(/Measured by .{11} 6\.4%/);
    for (const figure of ["450", "6,500", "380", "5,200", "1,35,000", "1,14,000", "21,000"]) expect(text).not.toContain(figure);
    expect(text).not.toMatch(/rate|amount|cost|margin|value|budget|₹/i);
    // The variance reason is shown; the recovery action is free text for the team and stays internal.
    expect(text).toContain("Material");
    expect(text).not.toContain("Hire a second excavator");
  });

  it("gives the same report after new entries are recorded in the closed period", async () => {
    const before = { internal: (await report("internal").expect(200)).body as Buffer, customer: (await report("customer").expect(200)).body as Buffer };
    await record(excavation, 50, end);
    await measure(excavation, "40", end);
    const after = { internal: (await report("internal").expect(200)).body as Buffer, customer: (await report("customer").expect(200)).body as Buffer };
    expect(await pdfText(after.internal)).toBe(await pdfText(before.internal));
    expect(await pdfText(after.customer)).toBe(await pdfText(before.customer));
    expect(Buffer.compare(after.internal, before.internal)).toBe(0);
    expect(Buffer.compare(after.customer, before.customer)).toBe(0);
    // The live measurement book did move.
    const measured = await db.query(`select sum(quantity)::int as q from measurements where allocation_id = $1 and status = 'approved'`, [excavation]);
    expect(measured.rows[0].q).toBe(290);
  });

  it("keeps the internal version to project managers, checks the version and stays inside the tenant", async () => {
    await report("internal", site).expect(403);
    await report("summary").expect(400);
    await report("customer", other).expect(404);
  });
});
