import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, importBoq, loginAs, siteDay as day } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Ready {
  allocationId: string;
  reportedQuantity: string;
  measuredQuantity: string;
  waitingQuantity: string;
  readyQuantity: string;
}

/**
 * Ready to measure (domain model 13): reported quantities that are not in the measurement book yet, on a fresh project.
 * BOQ: 1.1 Slabs 100 m3 @ 1,000, 60 at block A and 40 at block B.
 */
describe("ready to measure", () => {
  let app: INestApplication;
  let pm: Agent;
  let qs: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let projectId: string;
  let slabsA: string;
  let slabsB: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const ready = async () => (await site.get(url("/measurements/ready")).expect(200)).body as Ready[];
  const at = async (id: string) => (await ready()).find((r) => r.allocationId === id);
  const report = (entry: object, note?: string) => site.post(url("/progress-entries")).send({ mode: "allocations", workDate: day(-10), note, entries: [entry] }).expect(201);
  const draft = async (allocationId: string, quantity: string) => (await site.post(url("/measurements")).send({ allocationId, measuredOn: day(-9), rows: [{ quantity }] }).expect(201)).body.id as string;
  const submit = async (id: string) => (await site.post(url(`/measurements/${id}/submit`)).send({}).expect(201)).body.id as string;
  const decide = (agent: Agent, id: string, action: string, comment?: string) => agent.post(`/api/v1/approvals/${id}/decision`).send({ action, comment }).expect(200);

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    qs = await loginAs(app, "qs@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-READY", name: "Ready Tower", vertical: "building", newCustomerName: "Ready Developers" }).expect(201)).body.id;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email in ('qs@navkar.demo', 'site@navkar.demo')
       on conflict do nothing`,
      [projectId],
    );
    const root = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("BOQ");
    for (const r of [["Item No", "Description", "Unit", "Quantity", "Rate"], ["1", "Concrete"], ["1.1", "Slabs", "m3", 100, 1000]]) ws.addRow(r);
    await importBoq(app, pm, projectId, Buffer.from(await wb.xlsx.writeBuffer()));
    const boqItemId = ((await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[]).find((i) => i.code === "1.1")!.id;
    const allocate = async (name: string, quantity: number) => {
      const locationNodeId = (await pm.post(url("/locations")).send({ nodeType: "building", name, parentId: root }).expect(201)).body.id;
      return (await pm.post(url("/allocations")).send({ boqItemId, locationNodeId, quantity }).expect(201)).body.id as string;
    };
    slabsA = await allocate("Block A", 60);
    slabsB = await allocate("Block B", 40);
    const req = (await pm.post(url("/boq/submit")).send({}).expect(201)).body as { id: string };
    await decide(qs, req.id, "approve");
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("lists a reported quantity, and a draft, submitted or approved measurement takes its quantity off", async () => {
    expect(await ready()).toEqual([]);
    await report({ allocationId: slabsA, quantity: 30 });
    expect(await ready()).toEqual([
      expect.objectContaining({ allocationId: slabsA, itemCode: "1.1", locationName: "Block A", unit: "m3", reportedQuantity: "30", measuredQuantity: "0", waitingQuantity: "0", readyQuantity: "30", lastWorkDate: day(-10) }),
    ]);

    const id = await draft(slabsA, "28");
    expect(await at(slabsA)).toMatchObject({ waitingQuantity: "28", readyQuantity: "2" });
    const req = await submit(id);
    expect(await at(slabsA)).toMatchObject({ waitingQuantity: "28", readyQuantity: "2" });
    await decide(pm, req, "approve");
    expect(await at(slabsA)).toMatchObject({ measuredQuantity: "28", waitingQuantity: "0", readyQuantity: "2" });
  });

  it("gives the quantity back when a measurement is rejected or a draft is deleted", async () => {
    await decide(pm, await submit(await draft(slabsA, "2")), "reject", "Not measured jointly");
    expect(await at(slabsA)).toMatchObject({ readyQuantity: "2" });
    const id = await draft(slabsA, "2");
    expect(await at(slabsA)).toBeUndefined();
    await site.delete(url(`/measurements/${id}`)).expect(204);
    expect(await at(slabsA)).toMatchObject({ readyQuantity: "2" });
  });

  it("follows a progress correction, and is empty rather than negative when more is measured than reported", async () => {
    await report({ allocationId: slabsA, quantity: -10 }, "Reported twice");
    expect(await at(slabsA)).toBeUndefined();
    await report({ allocationId: slabsA, quantity: 15 });
    expect(await at(slabsA)).toMatchObject({ reportedQuantity: "35", measuredQuantity: "28", readyQuantity: "7" });
  });

  it("gives a pending correction no room, as saving does", async () => {
    const id = (await site.post(url("/measurements")).send({ allocationId: slabsA, measuredOn: day(-9), rows: [{ quantity: "-5" }], note: "Deducted the opening" }).expect(201)).body.id as string;
    expect(await at(slabsA)).toMatchObject({ waitingQuantity: "0", readyQuantity: "7" });
    await site.delete(url(`/measurements/${id}`)).expect(204);
  });

  it("leaves out progress by stage and accepted AI percents, which are shares and not quantities", async () => {
    await report({ allocationId: slabsB, stage: "started" });
    expect(await at(slabsB)).toBeUndefined();
    await db.query(
      `insert into progress_entries (tenant_id, project_id, allocation_id, quantity, work_date, source) select tenant_id, project_id, id, 5, $2, 'ai_accepted' from allocations where id = $1`,
      [slabsB, day(-10)],
    );
    expect(await at(slabsB)).toBeUndefined();
    // A quantity reported on top counts, without the stage's share.
    await report({ allocationId: slabsB, quantity: 4 });
    expect(await at(slabsB)).toMatchObject({ reportedQuantity: "4", readyQuantity: "4" });
  });

  it("measures work reported by stage directly, and bills only what was approved", async () => {
    // More than was reported as a quantity at block B, within what is reported with the stage's share.
    await decide(pm, await submit(await draft(slabsB, "9")), "approve");
    expect(await at(slabsB)).toBeUndefined();
    const bill = (await pm.post(url("/bills")).send({ billDate: day(-1) }).expect(201)).body as { lines: { allocationId: string; claimedQuantity: string }[] };
    expect(Object.fromEntries(bill.lines.map((l) => [l.allocationId, l.claimedQuantity]))).toEqual({ [slabsA]: "28", [slabsB]: "9" });
  });

  it("never measures more than is reported: on saving, submitting and approving", async () => {
    // Block A: 35 reported, 28 approved, so 7 left.
    const send = (quantity: string) => site.post(url("/measurements")).send({ allocationId: slabsA, measuredOn: day(-9), note: "Test", rows: [{ quantity }] });
    expect((await send("7.01").expect(409)).body.message).toMatch(/35 m3 is reported here and 28 m3 is already in the measurement book, so only 7 m3 more can be measured/);
    // A pending correction gives no room before it is approved.
    const correction = (await send("-5").expect(201)).body.id as string;
    await send("8").expect(409);
    await site.delete(url(`/measurements/${correction}`)).expect(204);
    const id = await draft(slabsA, "7");
    expect((await send("1").expect(409)).body.message).toMatch(/no more can be measured/);
    // Its own quantity does not count against it when it is edited.
    const edit = (quantity: string) => site.put(url(`/measurements/${id}`)).send({ allocationId: slabsA, measuredOn: day(-9), rows: [{ quantity }] });
    await edit("7").expect(200);
    await edit("8").expect(409);
    // The progress is corrected while the measurement waits for its check.
    const req = await submit(id);
    await report({ allocationId: slabsA, quantity: -1 }, "Counted twice");
    expect((await pm.post(`/api/v1/approvals/${req}/decision`).send({ action: "approve" }).expect(409)).body.message).toMatch(/only 6 m3 more/);
    await decide(pm, req, "request_changes", "Lower it to 6");
    await site.post(url(`/measurements/${id}/submit`)).send({}).expect(409);
    await edit("6").expect(200);
    await decide(pm, await submit(id), "approve");
    expect(await at(slabsA)).toBeUndefined();
  });

  it("is hidden from other companies", async () => {
    await other.get(url("/measurements/ready")).expect(404);
  });
});
