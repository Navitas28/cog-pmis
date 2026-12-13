import ExcelJS from "exceljs";
import { type INestApplication } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addSystemRoles, createTestApp, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Cell = string | number | null;

/** An Excel file with one sheet of rows (the first row is the header). */
async function xlsx(rows: Cell[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const unique = Date.now().toString(36).toUpperCase();

/**
 * Pending linked work (plan C6): an activity whose location and BOQ items name work that has no quantity assigned yet
 * links itself when that allocation is created, on screen or by import, and the import's revert takes the links away.
 */
describe("pending linked work", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let other: Agent;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    // A company of its own with one admin, so the seeded companies keep their projects as other tests expect.
    const tenantId = (await db.query(`insert into tenants (code, name) values ($1, 'Pending Links Builders') returning id`, [`pending-${unique.toLowerCase()}`])).rows[0].id;
    await addSystemRoles(db, tenantId);
    const party = (await db.query(`insert into parties (tenant_id, name, roles) values ($1, 'Pending Links Builders', '{own}') returning id`, [tenantId])).rows[0].id;
    const email = `owner-${unique.toLowerCase()}@pending.test`;
    const identity = (await db.query(`insert into identities (home_tenant_id, email, name, password_hash) values ($1, $2, 'Pending Owner', $3) returning id`, [tenantId, email, await bcrypt.hash("pending-pass-1", 4)])).rows[0].id;
    await db.query(`insert into memberships (tenant_id, identity_id, party_id, role) values ($1, $2, $3, 'admin')`, [tenantId, identity, party]);
    other = request.agent(app.getHttpServer());
    await other.post("/api/v1/auth/login").send({ email, password: "pending-pass-1" }).expect(200);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  /**
   * A project with a tower of two floors, a slab item and a brick item, and a schedule that names work with no quantity
   * assigned yet: 1 slab at floor 1, 2 slab in the tower, 3 brickwork at floor 1, 4 nothing.
   */
  async function setup(agent: Agent, code: string) {
    const projectId = (await agent.post("/api/v1/projects").send({ code: `${code}-${unique}`, name: "Pending links", vertical: "building", startDate: "2026-09-01", endDate: "2027-06-30" }).expect(201)).body.id as string;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
    const site = (await agent.post(url("/locations")).send({ nodeType: "site", name: "Main site", code: "S1" }).expect(201)).body.id;
    const block = (await agent.post(url("/locations")).send({ parentId: site, nodeType: "building", name: "Block A", code: "BA" }).expect(201)).body.id;
    const tower = (await agent.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 1", code: "T1" }).expect(201)).body.id;
    const nodes: Record<string, string> = { T1: tower };
    for (const f of ["F1", "F2"]) nodes[f] = (await agent.post(url("/locations")).send({ parentId: tower, nodeType: "floor", name: `Floor ${f.slice(1)}`, code: f }).expect(201)).body.id;
    const items: Record<string, string> = {};
    items["C.1"] = (await agent.post(url("/boq/items")).send({ code: "C.1", name: "RCC slab", unit: "cum", quantity: 100, rate: 7500 }).expect(201)).body.id;
    items["B.1"] = (await agent.post(url("/boq/items")).send({ code: "B.1", name: "Brickwork", unit: "cum", quantity: 50, rate: 5200 }).expect(201)).body.id;
    await importThroughEngine(
      agent,
      url("/imports/activity"),
      await xlsx([
        ["WBS", "Activity", "Start", "Finish", "Location", "BOQ items"],
        ["1", "Slab floor 1", "01-10-2026", "10-10-2026", "F1", "C.1"],
        ["2", "Slab tower", "01-10-2026", "30-10-2026", "Tower 1", "C.1"],
        ["3", "Brick floor 1", "11-10-2026", "20-10-2026", "F1", "B.1"],
        ["4", "Survey", "01-09-2026", "05-09-2026", null, null],
      ]),
    );
    /** Allocation ids linked to each activity, by WBS. */
    const links = async () => {
      const res = await db.query(
        `select a.wbs, coalesce(array_agg(aa.allocation_id::text order by aa.allocation_id) filter (where aa.allocation_id is not null), '{}') as ids
         from activities a left join activity_allocations aa on aa.activity_id = a.id and aa.tenant_id = a.tenant_id
         where a.project_id = $1 group by a.wbs order by a.wbs`,
        [projectId],
      );
      return Object.fromEntries(res.rows.map((r: { wbs: string; ids: string[] }) => [r.wbs, r.ids]));
    };
    const assign = async (item: string, node: string, quantity = 10) => (await agent.post(url("/allocations")).send({ boqItemId: items[item], locationNodeId: nodes[node], quantity }).expect(201)).body.id as string;
    const autoLinks = async (wbs?: string) =>
      (await db.query(`select a.after from audit_log a join activities t on t.id = a.entity_id where a.action = 'auto_link' and t.project_id = $1 and ($2::text is null or t.wbs = $2) order by a.at`, [projectId, wbs ?? null])).rows.map((r) => r.after);
    return { projectId, url, nodes, items, links, assign, autoLinks };
  }

  it("links pending activities when an allocation is assigned on screen, with the default weight, and audits it", async () => {
    const p = await setup(pm, "PL1");
    expect(await p.links()).toEqual({ "1": [], "2": [], "3": [], "4": [] });
    const alloc = await p.assign("C.1", "F1");
    expect(await p.links()).toEqual({ "1": [alloc], "2": [alloc], "3": [], "4": [] });
    const weights = (await db.query(`select weight::text as w from activity_allocations where allocation_id = $1`, [alloc])).rows.map((r) => r.w);
    expect(weights).toEqual(["1.0000", "1.0000"]);
    expect(await p.autoLinks("1")).toEqual([{ links: [{ allocationId: alloc, weight: 1 }] }]);
  });

  it("leaves linked activities, and activities whose names match no new work, as they are", async () => {
    const p = await setup(pm, "PL2");
    const f1 = await p.assign("C.1", "F1");
    // The tower activity is linked now, so the second floor's slab does not join it; nothing is linked twice.
    await p.assign("C.1", "F2");
    expect(await p.links()).toEqual({ "1": [f1], "2": [f1], "3": [], "4": [] });
    // Brickwork on floor 2 is not what activity 3 names (floor 1), so it stays pending.
    await p.assign("B.1", "F2", 5);
    expect((await p.links())["3"]).toEqual([]);
    expect(await p.autoLinks()).toHaveLength(2);
  });

  it("links pending activities to every allocation a spread over floors creates", async () => {
    const p = await setup(pm, "PL3");
    await pm.post(p.url("/allocations/distribute")).send({ boqItemId: p.items["C.1"], parentNodeId: p.nodes.T1, nodeType: "floor" }).expect(201);
    const ids = (await db.query(`select a.id from allocations a join location_nodes n on n.id = a.location_node_id where a.project_id = $1 order by n.code`, [p.projectId])).rows.map((r) => r.id as string);
    expect(await p.links()).toEqual({ "1": [ids[0]], "2": [...ids].sort(), "3": [], "4": [] });
  });

  it("drops the links with an allocation removed on screen, so the activity is pending again", async () => {
    const p = await setup(pm, "PL4");
    const f1 = await p.assign("C.1", "F1");
    await pm.delete(p.url(`/allocations/${f1}`)).expect(204);
    expect(await p.links()).toEqual({ "1": [], "2": [], "3": [], "4": [] });
    const again = await p.assign("C.1", "F1");
    expect((await p.links())["1"]).toEqual([again]);
  });

  it("links pending activities to allocations an import creates, and its revert takes away only those links", async () => {
    const p = await setup(pm, "PL5");
    const batch = await importThroughEngine(
      pm,
      p.url("/imports/allocation"),
      await xlsx([
        ["Item code", "Location code", "Quantity"],
        ["C.1", "F1", 10],
        ["B.1", "F1", 5],
      ]),
    );
    const ids = Object.fromEntries((await db.query(`select b.code, a.id from allocations a join boq_items b on b.id = a.boq_item_id where a.project_id = $1`, [p.projectId])).rows.map((r) => [r.code, r.id]));
    expect(await p.links()).toEqual({ "1": [ids["C.1"]], "2": [ids["C.1"]], "3": [ids["B.1"]], "4": [] });
    expect(await p.autoLinks("3")).toEqual([{ links: [{ allocationId: ids["B.1"], weight: 1 }], importBatchId: batch.id }]);

    // Links the import made do not count as use of its allocations, so it reverts, and the activities are pending again.
    await pm.post(`/api/v1/imports/batches/${batch.id}/revert`).expect(200);
    expect(await p.links()).toEqual({ "1": [], "2": [], "3": [], "4": [] });
    // Work assigned on screen afterwards links them again.
    const f1 = await p.assign("C.1", "F1");
    expect((await p.links())["1"]).toEqual([f1]);
  });

  it("refuses to revert an allocation import once someone linked its allocations by hand", async () => {
    const p = await setup(pm, "PL6");
    const batch = await importThroughEngine(
      pm,
      p.url("/imports/allocation"),
      await xlsx([
        ["Item code", "Location code", "Quantity"],
        ["C.1", "F2", 10],
      ]),
    );
    const f2 = (await db.query(`select id from allocations where project_id = $1`, [p.projectId])).rows[0].id;
    // The tower activity linked itself; activity 4 is linked to the same work by hand afterwards.
    expect((await p.links())["2"]).toEqual([f2]);
    const survey = (await db.query(`select id from activities where project_id = $1 and wbs = '4'`, [p.projectId])).rows[0].id;
    await pm.put(p.url(`/activities/${survey}/allocations`)).send({ allocationIds: [f2] }).expect(200);
    const refused = await pm.post(`/api/v1/imports/batches/${batch.id}/revert`).expect(409);
    expect(refused.body.message).toBe("This import cannot be reverted: Allocation of C.1 at F2 is linked to an activity.");
    expect((await p.links())["2"]).toEqual([f2]);
  });

  it("deletes a draft item activities name: refused while it is assigned, then audited, and the activities keep the name as pending", async () => {
    const p = await setup(pm, "PL8");
    const f1 = await p.assign("B.1", "F1");
    const refused = await pm.delete(p.url(`/boq/items/${p.items["B.1"]}`)).expect(409);
    expect(refused.body.message).toMatch(/quantities assigned to locations/);
    await pm.delete(p.url(`/allocations/${f1}`)).expect(204);
    await pm.delete(p.url(`/boq/items/${p.items["B.1"]}`)).expect(204);
    const audit = (await db.query(`select action from audit_log where entity_type = 'boq_item' and entity_id = $1`, [p.items["B.1"]])).rows.map((r) => r.action);
    expect(audit).toContain("delete");
    const named = (await db.query(`select link_items from activities where project_id = $1 and wbs = '3'`, [p.projectId])).rows[0].link_items;
    expect(named).toBe("B.1");
    // An item added again with the same code links the activity once its quantity is placed.
    p.items["B.1"] = (await pm.post(p.url("/boq/items")).send({ code: "B.1", name: "Brickwork", unit: "cum", quantity: 50, rate: 5200 }).expect(201)).body.id;
    const again = await p.assign("B.1", "F1");
    expect((await p.links())["3"]).toEqual([again]);
  });

  it("never links another tenant's activities", async () => {
    const mine = await setup(pm, "PL7");
    const theirs = await setup(other, "PL7");
    await mine.assign("C.1", "F1");
    expect((await mine.links())["1"]).toHaveLength(1);
    expect(await theirs.links()).toEqual({ "1": [], "2": [], "3": [], "4": [] });
    // Nor can another tenant assign work in this project.
    await other.post(mine.url("/allocations")).send({ boqItemId: mine.items["C.1"], locationNodeId: mine.nodes.F2, quantity: 10 }).expect(404);
    expect((await theirs.links())["1"]).toEqual([]);
  });
});
