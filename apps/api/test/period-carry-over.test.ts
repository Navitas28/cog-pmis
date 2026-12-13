import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Client } from "pg";
import { extractText, getDocumentProxy } from "unpdf";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, importBoq, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

interface Row {
  allocationId: string;
  locationName: string;
  plan: number;
  carriedOver: number;
  target: number;
  targetSet: boolean;
  achieved: number;
  variance: number;
  status: "behind" | "on_target" | "ahead" | "unplanned" | "none";
  behind: boolean;
  reason: string | null;
  recoveryAction: string | null;
  task: { id: string; status: string; assigneeName: string | null; dueDate: string } | null;
}
interface Review {
  period: { id: string; status: string; summary: { behind: number; targetValue: number } };
  rows: Row[];
}

const DAY = 86_400_000;
/** Today at the site (Asia/Kolkata), as the API reads it. */
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const dmy = (iso: string) => iso.split("-").reverse().join("-");
/** Last month, so the period can be closed. */
const end = addDays(`${today.slice(0, 7)}-01`, -1);
const start = `${end.slice(0, 7)}-01`;

/**
 * Carried-over work, work done without a target and reviews while the period is open (the first period of a customer
 * project whose programme started before it). Item 2.2 is allocated 124 m3 on each of Floor 0 to Floor 4.
 * Floor 1's structure was planned two months before the period, Floor 2's the month before (50 m3 of it done),
 * Floor 3's half before and half inside it, Floor 4's inside it. Floor 0 has no activity, yet 23 m3 were done in the period.
 */
describe("period review: carried-over and unplanned work", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let db: Client;
  let projectId: string;
  let periodId: string;
  let ownerId: string;
  const floor: Record<string, string> = {};
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const review = async () => (await pm.get(url(`/periods/${periodId}`)).expect(200)).body as Review;
  const rowAt = (r: Review, name: string) => r.rows.find((x) => x.locationName === name);
  const record = (allocationId: string, quantity: number, workDate: string) =>
    pm.post(url("/progress-entries")).send({ mode: "allocations", workDate, entries: [{ allocationId, quantity }] }).expect(201);
  const variance = (name: string, body: Record<string, unknown> = {}, agent = pm) =>
    agent.put(url(`/periods/${periodId}/variances/${floor[name]}`)).send({ reason: "labour", recoveryAction: "Add a second shuttering gang", ownerId, dueDate: addDays(today, 7), ...body });

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    const qs = await loginAs(app, "qs@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    ownerId = (await db.query(`select id from identities where email = 'site@navkar.demo'`)).rows[0].id;
    projectId = (await pm.post("/api/v1/projects").send({ code: `T-CARRY-${Date.now().toString(36)}`, name: "Carry Heights", vertical: "building" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email in ('qs@navkar.demo', 'site@navkar.demo')
       on conflict do nothing`,
      [projectId],
    );
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const block = (await pm.post(url("/locations")).send({ parentId: siteNode, nodeType: "building", name: "Block A" }).expect(201)).body.id;
    const tower = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 1" }).expect(201)).body.id;
    const nodes: Record<string, string> = {};
    for (let i = 0; i <= 4; i++) nodes[`Floor ${i}`] = (await pm.post(url("/locations")).send({ parentId: tower, nodeType: "floor", name: `Floor ${i}` }).expect(201)).body.id;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("BOQ");
    ws.addRow(["Item No", "Description", "Unit", "Quantity", "Rate"]);
    ws.addRow(["2.2", "RCC in slabs and beams", "m3", 620, 6500]);
    await importBoq(app, pm, projectId, Buffer.from(await wb.xlsx.writeBuffer()));
    const item = ((await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[]).find((i) => i.code === "2.2")!.id;
    for (const [name, node] of Object.entries(nodes)) {
      floor[name] = (await pm.post(url("/allocations")).send({ boqItemId: item, locationNodeId: node, quantity: 124 }).expect(201)).body.id;
    }
    const req = (await pm.post(url("/boq/submit")).send({}).expect(201)).body as { id: string };
    await qs.post(`/api/v1/approvals/${req.id}/decision`).send({ action: "approve" }).expect(200);

    const prog = new ExcelJS.Workbook();
    const ps = prog.addWorksheet("Programme");
    ps.addRow(["WBS", "Activity", "Start", "Finish", "Predecessors", "Location", "BOQ items"]);
    ps.addRow(["1", "Floor 1 structure", dmy(addDays(start, -60)), dmy(addDays(start, -47)), "", "Tower 1 > Floor 1", "2.2"]);
    ps.addRow(["2", "Floor 2 structure", dmy(addDays(start, -30)), dmy(addDays(start, -17)), "", "Tower 1 > Floor 2", "2.2"]);
    ps.addRow(["3", "Floor 3 structure", dmy(addDays(start, -7)), dmy(addDays(start, 6)), "", "Tower 1 > Floor 3", "2.2"]);
    ps.addRow(["4", "Floor 4 structure", dmy(addDays(start, 7)), dmy(addDays(start, 20)), "", "Tower 1 > Floor 4", "2.2"]);
    await importThroughEngine(pm, url("/imports/activity"), Buffer.from(await prog.xlsx.writeBuffer()), "programme.xlsx");
    await pm.post(url("/baselines")).send({ name: "Contract baseline" }).expect(201);

    await record(floor["Floor 2"]!, 50, addDays(start, -20));
    await record(floor["Floor 0"]!, 23, addDays(start, 1));
    periodId = (await pm.post(url("/periods")).send({ startDate: start }).expect(201)).body.id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("lists work planned before the period and not done as carried over, and proposes it in the target", async () => {
    const r = await review();
    expect(rowAt(r, "Floor 1")).toMatchObject({ plan: 0, carriedOver: 124, target: 124, targetSet: true, achieved: 0, variance: -124, status: "behind", behind: true });
    // Only the part not done before the period is carried over.
    expect(rowAt(r, "Floor 2")).toMatchObject({ plan: 0, carriedOver: 74, target: 74, status: "behind" });
    const f3 = rowAt(r, "Floor 3")!;
    expect(f3.carriedOver).toBeGreaterThan(0);
    expect(f3.plan).toBeGreaterThan(0);
    expect(f3.carriedOver + f3.plan).toBeCloseTo(124, 3);
    expect(f3.target).toBeCloseTo(124, 3);
    expect(rowAt(r, "Floor 4")).toMatchObject({ plan: 124, carriedOver: 0, target: 124, status: "behind" });
    expect(r.period.summary.behind).toBe(4);
    // Every floor's 124 m3 at 6,500 is targeted, Floor 2 less the 50 m3 done before.
    expect(r.period.summary.targetValue).toBe((124 * 4 - 50) * 6500);
  });

  it("shows work done with nothing planned or targeted as unplanned, ahead of a zero target", async () => {
    const r = await review();
    expect(rowAt(r, "Floor 0")).toMatchObject({ plan: 0, carriedOver: 0, target: 0, targetSet: false, achieved: 23, variance: 23, status: "unplanned", behind: false });
  });

  it("reviews carried-over work against the proposed target when no target was stored", async () => {
    // A period opened before carried-over work was proposed has no target row for it.
    await db.query(`delete from period_targets where period_id = $1 and allocation_id = $2`, [periodId, floor["Floor 1"]]);
    const row = rowAt(await review(), "Floor 1")!;
    expect(row).toMatchObject({ carriedOver: 124, target: 124, targetSet: false, variance: -124, status: "behind" });
  });

  it("records a reason and recovery action while the period is open, kept through target changes", async () => {
    await variance("Floor 1", {}, site).expect(403);
    await variance("Floor 0").expect(400);
    await variance("Floor 1", { reason: "weather" }).expect(400);
    const saved = (await variance("Floor 1").expect(200)).body as { taskId: string };
    let row = rowAt(await review(), "Floor 1")!;
    expect(row).toMatchObject({ reason: "labour", recoveryAction: "Add a second shuttering gang", target: 124, targetSet: true });
    expect(row.task).toMatchObject({ id: saved.taskId, status: "open", assigneeName: "Ravi Kumar" });
    // The owner has it in their tasks right away.
    const mine = (await site.get("/api/v1/tasks?scope=mine&status=open").expect(200)).body as { id: string }[];
    expect(mine.some((t) => t.id === saved.taskId)).toBe(true);

    await pm.put(url(`/periods/${periodId}/targets`)).send({ targets: [{ allocationId: floor["Floor 1"], targetQuantity: 100 }] }).expect(200);
    row = rowAt(await review(), "Floor 1")!;
    expect(row).toMatchObject({ target: 100, reason: "labour" });

    // Editing it updates the same task.
    await variance("Floor 1", { recoveryAction: "Add a second shuttering gang and work Sundays" }).expect(200);
    row = rowAt(await review(), "Floor 1")!;
    expect(row.task!.id).toBe(saved.taskId);
    expect(row.recoveryAction).toBe("Add a second shuttering gang and work Sundays");
  });

  it("freezes carried-over work and the open review into the snapshot at close", async () => {
    // Floor 3 has no stored target either: the proposed one it is reviewed against is the one frozen.
    await db.query(`delete from period_targets where period_id = $1 and allocation_id = $2`, [periodId, floor["Floor 3"]]);
    const live = await review();
    expect(rowAt(live, "Floor 3")).toMatchObject({ targetSet: false, status: "behind" });
    await pm.post(url(`/periods/${periodId}/close`)).expect(201);
    const closed = await review();
    expect(closed.period.status).toBe("closed");
    const pick = (r: Review) => r.rows.map((x) => [x.locationName, x.plan, x.carriedOver, x.target, x.achieved, x.status, x.reason]);
    expect(pick(closed)).toEqual(pick(live));
    expect(rowAt(closed, "Floor 1")!.task!.id).toBe(rowAt(live, "Floor 1")!.task!.id);

    // A late entry dated before the period changes neither the frozen carried-over work nor the report.
    await record(floor["Floor 1"]!, 10, addDays(start, -3));
    expect(rowAt(await review(), "Floor 1")).toMatchObject({ carriedOver: 124, target: 100 });

    // The review continues on the snapshot; items not behind still need none.
    await variance("Floor 2", { reason: "material" }).expect(200);
    await variance("Floor 0").expect(400);
  });

  it("never works out a proposed target again for a snapshot frozen without one", async () => {
    // A period closed before carried-over work was proposed froze no target for it: it stays reviewed against zero.
    const before = (await review()).period.summary.behind;
    // Past the trigger that keeps snapshots frozen, to stand in for such a snapshot.
    await db.query("begin");
    await db.query("set local session_replication_role = replica");
    await db.query(`update period_snapshots set target_quantity = null where period_id = $1 and allocation_id = $2`, [periodId, floor["Floor 3"]]);
    await db.query("commit");
    const r = await review();
    expect(rowAt(r, "Floor 3")).toMatchObject({ target: 0, status: "none", behind: false });
    expect(rowAt(r, "Floor 3")!.carriedOver).toBeGreaterThan(0);
    expect(r.period.summary.behind).toBe(before - 1);
    await variance("Floor 3").expect(400);
  });

  it("prints carried-over work and its review in the period report", async () => {
    const res = await pm
      .get(url(`/periods/${periodId}/report?version=customer`))
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const text = (await extractText(await getDocumentProxy(new Uint8Array(res.body as Buffer)), { mergePages: true })).text;
    expect(text).toContain("Carried over");
    for (const f of ["Floor 0", "Floor 1", "Floor 2", "Floor 3", "Floor 4"]) expect(text).toContain(f);
    expect(text).toContain("Labour");
    expect(text).toContain("Material");
  });
});
