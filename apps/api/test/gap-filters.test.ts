import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { type DataGap, dataGapList, type GapRuleKey } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Row = { id: string; gaps: GapRuleKey[] };

/**
 * Fix-link filters (plan B5, ADR 0026): the BOQ, schedule and location lists mark each row with the gap rules it is
 * counted in, so the page a fix link opens shows exactly the rows the gap counts.
 */
describe("gap filters on the list endpoints", () => {
  let app: INestApplication;
  let admin: Agent;
  let planner: Agent;
  let db: Client;
  let n = 0;

  const gaps = async (agent: Agent, projectId: string): Promise<DataGap[]> =>
    dataGapList.parse((await agent.get(`/api/v1/projects/${projectId}/gaps`).expect(200)).body).gaps;
  const countOf = (list: DataGap[], rule: GapRuleKey) => list.find((g) => g.rule === rule)?.count ?? 0;
  const marked = (rows: Row[], rule: GapRuleKey) => rows.filter((r) => r.gaps.includes(rule)).map((r) => r.id);

  const newProject = async () => {
    const id = (await admin.post("/api/v1/projects").send({ code: `GF-${++n}`, name: `Gap filters ${n}`, vertical: "building", newCustomerName: "A developer" }).expect(201)).body.id as string;
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'planner@navkar.demo'`,
      [id],
    );
    return id;
  };
  const addItem = async (projectId: string, values: Record<string, unknown>) =>
    (await admin.post(`/api/v1/projects/${projectId}/boq/items`).send({ name: `Item ${++n}`, ...values }).expect(201)).body as { id: string };
  const addLocation = async (projectId: string, parentId: string | null, nodeType: string) =>
    (await admin.post(`/api/v1/projects/${projectId}/locations`).send({ parentId, nodeType, name: `${nodeType} ${++n}` }).expect(201)).body as { id: string };

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    planner = await loginAs(app, "planner@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("BOQ: marks exactly the items each BOQ item rule counts, leaving out parents, cancelled and vendor items", async () => {
    const id = await newProject();
    const parent = await addItem(id, {});
    const noRateQty = await addItem(id, { parentId: parent.id, unit: "m3" });
    const blankUnit = await addItem(id, { parentId: parent.id, unit: " ", quantity: 4, rate: 10 });
    const complete = await addItem(id, { unit: "m3", quantity: 10, rate: 100 });
    const cancelled = await addItem(id, {});
    await db.query(`update boq_items set status = 'cancelled' where id = $1`, [cancelled.id]);
    const vendor = (
      await db.query(`insert into contracts (tenant_id, project_id, direction, code, name) select tenant_id, id, 'downstream', 'SUB', 'Sub' from projects where id = $1 returning id`, [id])
    ).rows[0].id as string;
    await db.query(`insert into boq_items (tenant_id, project_id, contract_id, path, code, name) select tenant_id, $1, $2, 'v1', 'V1', 'Vendor item' from projects where id = $1`, [id, vendor]);

    const rows = (await admin.get(`/api/v1/projects/${id}/boq`).expect(200)).body as Row[];
    const list = await gaps(admin, id);
    expect(marked(rows, "boq_item_no_rate")).toEqual([noRateQty.id]);
    expect(marked(rows, "boq_item_no_quantity")).toEqual([noRateQty.id]);
    expect(marked(rows, "boq_item_no_unit")).toEqual([blankUnit.id]);
    for (const rule of ["boq_item_no_rate", "boq_item_no_quantity", "boq_item_no_unit"] as const) expect(marked(rows, rule)).toHaveLength(countOf(list, rule));
    expect(rows.find((r) => r.id === complete.id)?.gaps).toEqual([]);
    expect(rows.find((r) => r.id === parent.id)?.gaps).toEqual([]);
  });

  it("BOQ: never tells a role that cannot see rates which items have no rate", async () => {
    const id = await newProject();
    const item = await addItem(id, {});
    const rows = (await planner.get(`/api/v1/projects/${id}/boq`).expect(200)).body as Row[];
    expect(rows.find((r) => r.id === item.id)?.gaps).toEqual(["boq_item_no_quantity", "boq_item_no_unit"]);
  });

  it("schedule: marks exactly the activities with pending linked work, leaving out summaries and linked ones", async () => {
    const id = await newProject();
    const site = await addLocation(id, null, "site");
    const building = await addLocation(id, site.id, "building");
    const tower = await addLocation(id, building.id, "tower");
    const floor = await addLocation(id, tower.id, "floor");
    const item = await addItem(id, { unit: "m3", quantity: 10, rate: 100 });
    // The allocation comes first: made later, it would link the pending activities that name its floor (plan C6).
    const alloc = (await admin.post(`/api/v1/projects/${id}/allocations`).send({ boqItemId: item.id, locationNodeId: floor.id, quantity: 5 }).expect(201)).body as { id: string };
    const insert = `insert into activities (tenant_id, project_id, wbs, name, is_summary, link_location, link_items) select tenant_id, id, $2, $3, $4, $5, $6 from projects where id = $1 returning id`;
    const add = async (...v: unknown[]) => (await db.query(insert, [id, ...v])).rows[0].id as string;
    const pour = await add("1", "Pour", false, "Floor 1", null);
    const shutter = await add("2", "Shutter", false, null, "1.1");
    await add("3", "Summary", true, "Floor 1", null);
    await add("4", "Plain", false, null, null);
    const linked = await add("5", "Linked", false, "Floor 1", null);
    await admin.put(`/api/v1/projects/${id}/activities/${linked}/allocations`).send({ allocationIds: [alloc.id] }).expect(200);

    const rows = (await admin.get(`/api/v1/projects/${id}/activities`).expect(200)).body as Row[];
    expect(marked(rows, "activity_pending_link").sort()).toEqual([pour, shutter].sort());
    expect(marked(rows, "activity_pending_link")).toHaveLength(countOf(await gaps(admin, id), "activity_pending_link"));
  });

  it("locations: marks exactly the leaf locations with no allocation", async () => {
    const id = await newProject();
    const site = await addLocation(id, null, "site");
    const building = await addLocation(id, site.id, "building");
    const tower = await addLocation(id, building.id, "tower");
    const floor1 = await addLocation(id, tower.id, "floor");
    const floor2 = await addLocation(id, tower.id, "floor");
    const item = await addItem(id, { unit: "m3", quantity: 10, rate: 100 });
    await admin.post(`/api/v1/projects/${id}/allocations`).send({ boqItemId: item.id, locationNodeId: floor2.id, quantity: 5 }).expect(201);

    const rows = (await admin.get(`/api/v1/projects/${id}/locations`).expect(200)).body as Row[];
    expect(marked(rows, "location_no_allocations")).toEqual([floor1.id]);
    expect(marked(rows, "location_no_allocations")).toHaveLength(countOf(await gaps(admin, id), "location_no_allocations"));
    expect(rows.find((r) => r.id === site.id)?.gaps).toEqual([]);
  });

  it("exports exactly the rows of a fix-link filter, so the file holds the rows on screen", async () => {
    const id = await newProject();
    await addItem(id, { unit: "m3", quantity: 10, rate: 100 });
    const blank = await addItem(id, { quantity: 4, rate: 10 });
    const res = await admin
      .get(`/api/v1/projects/${id}/boq/export?gap=boq_item_no_unit`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const codeAt = (ws.getRow(1).values as unknown[]).indexOf("Code");
    const codes = Array.from({ length: ws.rowCount - 1 }, (_, i) => ws.getRow(i + 2).getCell(codeAt).value);
    const rows = (await admin.get(`/api/v1/projects/${id}/boq`).expect(200)).body as (Row & { code: string })[];
    expect(codes).toEqual([rows.find((r) => r.id === blank.id)!.code]);
    await admin.get(`/api/v1/projects/${id}/boq/export?gap=activity_pending_link`).expect(400);
  });
});
