import { type INestApplication } from "@nestjs/common";
import { SYSTEM_ROLES } from "@pmis/shared";
import ExcelJS from "exceljs";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, importBoq, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Item {
  id: string;
  code: string;
  parentId: string | null;
  name: string;
  depth: number;
  isLeaf: boolean;
  unit: string | null;
  quantity: string | null;
  rate: string | null;
  budgetQuantity: string | null;
  budgetRate: string | null;
  allocatedQuantity: string;
}
interface BatchRow {
  rowNumber: number;
  action: string;
  businessKey: string;
  values: Record<string, unknown>;
  before: Record<string, unknown> | null;
  issues: { field: string; message: string; level?: string }[];
}

async function xlsx(rows: (string | number | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOQ");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * The BOQ item import on the import engine (backlog F1c, ADR 0021): import, re-import by code, export and revert,
 * field visibility, quantities per location and the tree. The old importer's sheet reading is tested in
 * src/boq/boq-import-rows.test.ts; confirmed BOQs and variations in variations.test.ts; 10,000 rows in boq-tree.test.ts.
 */
describe("BOQ item import", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let noCost: Agent;
  let projectId: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const boq = async () => (await pm.get(url("/boq")).expect(200)).body as Item[];
  const item = async (code: string) => (await boq()).find((i) => i.code === code);
  const rowsOf = async (agent: Agent, id: string) => (await agent.get(`/api/v1/imports/batches/${id}/rows?limit=200`).expect(200)).body.rows as BatchRow[];
  const revert = (id: string) => pm.post(`/api/v1/imports/batches/${id}/revert`);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-BOQI", name: "BOQ import", vertical: "building" }).expect(201)).body.id;

    // A quantity surveyor whose role has the project manager's permissions and contract money, but not cost.
    const tenant = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
    await db.query(`insert into roles (tenant_id, key, name, system, all_projects, permissions, fields) values ($1, 'boq_import_no_cost', 'QS without cost', false, false, $2, $3)`, [
      tenant,
      JSON.stringify(SYSTEM_ROLES.project_manager.permissions),
      JSON.stringify(["contract_money"]),
    ]);
    const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, 'boqqs@navkar.demo', '+919000000177', 'Kavya QS') returning id`, [tenant])).rows[0].id;
    const membership = (await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, 'boq_import_no_cost') returning id`, [tenant, identity])).rows[0].id;
    await db.query(`insert into project_members (project_id, membership_id, tenant_id) values ($1, $2, $3)`, [projectId, membership, tenant]);
    noCost = request.agent(app.getHttpServer());
    const sent = await noCost.post("/api/v1/auth/otp/request").send({ phone: "+919000000177" }).expect(200);
    await noCost.post("/api/v1/auth/otp/verify").send({ phone: "+919000000177", code: sent.body.devCode }).expect(200);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("imports, re-imports by code (updates, no duplicates), exports and reverts", async () => {
    const header = ["Item No", "Description", "Unit", "Qty", "Rate", "Budget rate"];
    const first = await importBoq(app, pm, projectId, await xlsx([header, ["1", "Concrete"], ["1.1", "Slabs", "Cum", 100, 1000, 800], ["1.2", "Columns", "Cum", 50, 2000, null]]));
    expect(first.batch.counts).toEqual({ create: 3, update: 0, skip: 0, error: 0 });
    expect(await item("1.1")).toMatchObject({ unit: "m3", quantity: "100.0000", rate: "1000.00", budgetQuantity: "100.0000", budgetRate: "800.00" });
    expect(await item("1")).toMatchObject({ isLeaf: false, quantity: null });

    const second = await importBoq(app, pm, projectId, await xlsx([header, ["1", "Concrete"], ["1.1", "Slabs", "Cum", 120, 1000, 800], ["1.2", "Columns", "Cum", 50, 2000, null], ["1.3", "Beams", "Cum", 10, 1500, null]]));
    expect(second.batch.counts).toEqual({ create: 1, update: 1, skip: 2, error: 0 });
    const updated = (await rowsOf(pm, second.id)).find((r) => r.action === "update")!;
    expect(updated).toMatchObject({ businessKey: "1.1", before: { quantity: "100" } });
    const items = await boq();
    expect(items.map((i) => i.code)).toEqual(["1", "1.1", "1.2", "1.3"]);
    expect(items.find((i) => i.code === "1.1")!.quantity).toBe("120.0000");
    // The budget quantity is the item's own once set: a re-import of the quantity leaves it.
    expect(items.find((i) => i.code === "1.1")!.budgetQuantity).toBe("100.0000");

    // The export imports back without a change.
    const exported = await pm.get(url("/boq/export")).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    const back = await importBoq(app, pm, projectId, exported.body as Buffer, { fileName: "export.xlsx" });
    expect(back.batch.counts).toMatchObject({ create: 0, update: 0, error: 0 });

    // Revert the second import: the new item goes, the changed quantity comes back.
    await revert(second.id).expect(200);
    expect((await boq()).map((i) => [i.code, i.quantity])).toEqual([
      ["1", null],
      ["1.1", "100.0000"],
      ["1.2", "50.0000"],
    ]);
    await revert(second.id).expect(409);
    // The first import goes as a whole once nothing uses its items.
    await revert(first.id).expect(200);
    expect(await boq()).toEqual([]);
  });

  it("a subtotal row is left out but keeps its text, so the check shows which row it was", async () => {
    const res = await importBoq(
      app,
      pm,
      projectId,
      await xlsx([
        ["Item No", "Description", "Unit", "Qty", "Rate"],
        ["31", "Earthwork"],
        ["31.1", "Excavation", "cum", 10, 100],
        [null, "Sub Total - Earthwork"],
      ]),
    );
    expect(res.batch.counts).toMatchObject({ create: 2, skip: 1, error: 0 });
    const left = (await rowsOf(pm, res.id)).find((r) => r.rowNumber === 4)!;
    expect(left).toMatchObject({ action: "skip", recordId: null, businessKey: "", values: { name: "Sub Total - Earthwork" } });
    expect(left.issues.map((i) => i.message)).toContain("Total or tax row");
    await revert(res.id).expect(200);
  });

  it("reports bad numbers and repeated codes per cell, and imports the other rows", async () => {
    const res = await importBoq(
      app,
      pm,
      projectId,
      await xlsx([
        ["Item No", "Description", "Unit", "Qty", "Rate"],
        ["21", "Concrete", "cum", "abc", 100],
        ["22", "Steel", "MT", 3, -5],
        ["23", "Duplicate", "MT", 1, 1],
        ["23", "Duplicate again", "MT", 1, 1],
        ["24", "Fine", "MT", 1, 1],
      ]),
    );
    expect(res.batch.counts).toEqual({ create: 2, update: 0, skip: 0, error: 3 });
    const errors = (await rowsOf(pm, res.id)).filter((r) => r.action === "error").map((r) => [r.rowNumber, r.issues.filter((i) => !i.level).map((i) => [i.field, i.message])[0]]);
    expect(errors).toEqual([
      [2, ["quantity", "Quantity is not a number"]],
      [3, ["rate", "Rate must be at least 0"]],
      [5, ["code", "Row 4 has the same code; each row must be different."]],
    ]);
    await revert(res.id).expect(200);
  });

  it("a role without cost: the budget rate column is not read, with a warning, and nothing is written to it", async () => {
    const file = await xlsx([["Code", "Description", "Unit", "Qty", "Rate", "Budget rate"], ["5", "Masonry"], ["5.1", "Block work", "Cum", 40, 6000, 5200]]);
    const { analysis, checked, batch, id } = await importBoq(app, noCost, projectId, file);
    expect(analysis.mapping).not.toHaveProperty("budgetRate");
    expect(analysis.ignored).toEqual([{ column: 5, header: "Budget rate" }]);
    // The sample under the headers leaves the hidden column's cells out.
    expect(analysis.sample.map((r: (string | null)[]) => r[5])).toEqual([null, null]);
    expect(checked.warnings).toEqual([
      'Column "Budget rate" is not read: your role does not see this field.',
      // The file has no category column, so the item records progress by the default stages (domain model 9.2).
      "1 BOQ item has no category, so its progress uses Started / Completed. Set it in a Category column (Structure, Masonry, Finishes) or on the BOQ screen.",
    ]);
    expect(batch.counts).toEqual({ create: 2, update: 0, skip: 0, error: 0 });
    expect((await rowsOf(noCost, id)).every((r) => !("budgetRate" in r.values))).toBe(true);
    const leaf = (await db.query(`select budget_rate, rate from boq_items where project_id = $1 and code = '5.1'`, [projectId])).rows[0];
    expect(leaf).toEqual({ budget_rate: null, rate: "6000.00" });

    // A budget rate set by someone who sees cost survives the other role's re-import.
    await db.query(`update boq_items set budget_rate = 4800 where project_id = $1 and code = '5.1'`, [projectId]);
    const again = await importBoq(app, noCost, projectId, await xlsx([["Code", "Description", "Unit", "Qty", "Rate", "Budget rate"], ["5.1", "Block work", "Cum", 45, 6000, null]]));
    expect(again.batch.counts).toEqual({ create: 0, update: 1, skip: 0, error: 0 });
    expect((await db.query(`select budget_rate from boq_items where project_id = $1 and code = '5.1'`, [projectId])).rows[0].budget_rate).toBe("4800.00");
    await revert(again.id).expect(200);
    // Deleting the item it created would lose that budget rate.
    expect((await revert(id).expect(409)).body.message).toBe("This import cannot be reverted: 5.1 was changed after it.");
    await db.query(`update boq_items set budget_rate = null where project_id = $1 and code = '5.1'`, [projectId]);
    await revert(id).expect(200);

    // Without contract money either, rates are not read: the items come in with quantities only.
    await db.query(`update roles set fields = '[]' where key = 'boq_import_no_cost'`);
    try {
      const blind = await importBoq(app, noCost, projectId, file);
      expect(blind.checked.warnings).toEqual(expect.arrayContaining(['Column "Rate" is not read: your role does not see this field.']));
      expect(blind.analysis.sample.map((r: (string | null)[]) => r[4])).toEqual([null, null]);
      expect((await db.query(`select rate, quantity from boq_items where project_id = $1 and code = '5.1'`, [projectId])).rows[0]).toEqual({ rate: null, quantity: "40.0000" });
      await revert(blind.id).expect(200);
    } finally {
      await db.query(`update roles set fields = '["contract_money"]' where key = 'boq_import_no_cost'`);
    }
  });

  it("an existing leaf that gets sub-items becomes a group; parent codes move items; a leaf with allocations does not", async () => {
    const header = ["Code", "Description", "Unit", "Qty", "Rate", "Parent code"];
    await importBoq(app, pm, projectId, await xlsx([header, ["7", "Finishes"], ["7.1", "Plaster", "Sqm", 100, 400], ["8", "Painting", "Sqm", 50, 150]]));
    // 8 gets sub-items in the file, with its own quantity emptied by its row; 7.1 moves under 8 by its parent code.
    const grow = await importBoq(app, pm, projectId, await xlsx([header, ["8", "Painting", null, null, null], ["8.1", "Primer", "Sqm", 50, 60], ["7.1", "Plaster", "Sqm", 100, 400, "8"]]));
    expect(grow.batch.counts).toEqual({ create: 1, update: 2, skip: 0, error: 0 });
    const items = await boq();
    const eight = items.find((i) => i.code === "8")!;
    expect(eight).toMatchObject({ isLeaf: false, quantity: null, rate: null, unit: null });
    expect(items.find((i) => i.code === "7.1")).toMatchObject({ parentId: eight.id, depth: 1 });
    expect(items.find((i) => i.code === "7")).toMatchObject({ isLeaf: true });
    // Reverting brings 8 back as a leaf with its quantity and 7.1 under 7.
    await revert(grow.id).expect(200);
    const back = await boq();
    expect(back.find((i) => i.code === "8")).toMatchObject({ isLeaf: true, quantity: "50.0000", rate: "150.00" });
    expect(back.find((i) => i.code === "7.1")!.parentId).toBe(back.find((i) => i.code === "7")!.id);

    // A leaf with quantities at locations cannot get sub-items.
    const node = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Site" }).expect(201)).body.id;
    await pm.post(url("/allocations")).send({ boqItemId: back.find((i) => i.code === "8")!.id, locationNodeId: node, quantity: 10 }).expect(201);
    const refused = await importBoq(app, pm, projectId, await xlsx([header, ["8.1", "Primer", "Sqm", 50, 60]]), { commit: false });
    expect(refused.checked.counts.error).toBe(1);
    expect((await rowsOf(pm, refused.id))[0]!.issues.map((i) => i.message)).toEqual(["8 has quantities assigned to locations, so it cannot get sub-items. Remove its allocations first."]);
  });

  it("quantities per location become allocations; a re-import changes them, keeps those with work, and a revert restores them", async () => {
    const site = ((await pm.get(url("/locations")).expect(200)).body as { id: string; nodeType: string }[]).find((n) => n.nodeType === "site")!.id;
    const block = (await pm.post(url("/locations")).send({ parentId: site, nodeType: "building", name: "Block Q" }).expect(201)).body.id;
    for (const name of ["Tower P", "Tower Q"]) await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name }).expect(201);
    const header = ["Code", "Description", "Unit", "Tower P", "Tower Q", "Qty", "Rate"];
    const first = await importBoq(app, pm, projectId, await xlsx([header, ["9", "Waterproofing"], ["9.1", "Terrace", "Sqm", 60, 40, null, 410]]));
    expect(first.batch.counts).toEqual({ create: 2, update: 0, skip: 0, error: 0 });
    const leaf = (await item("9.1"))!;
    // The quantity is the sum of the location columns when the total is empty.
    expect(leaf).toMatchObject({ quantity: "100.0000", allocatedQuantity: "100.0000" });
    const allocs = async () =>
      ((await pm.get(url(`/allocations?boqItemId=${leaf.id}`)).expect(200)).body as { id: string; locationName: string; quantity: string }[]).map((a) => [a.locationName, Number(a.quantity), a.id] as const).sort();

    // Progress on Tower Q: its allocation stays as it is on the next import, with a warning.
    const q = (await allocs()).find((a) => a[0] === "Tower Q")!;
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: "2026-06-01", entries: [{ allocationId: q[2], quantity: 5 }] }).expect(201);
    const second = await importBoq(app, pm, projectId, await xlsx([header, ["9", "Waterproofing"], ["9.1", "Terrace", "Sqm", 50, 30, 100, 410]]));
    expect(second.batch.counts).toEqual({ create: 0, update: 1, skip: 1, error: 0 });
    const row = (await rowsOf(pm, second.id)).find((r) => r.action === "update")!;
    expect(row.issues.map((i) => [i.level, i.message])).toContainEqual(["warning", expect.stringMatching(/^The quantity at .+ was kept: progress is already reported\.$/)]);
    expect((await allocs()).map((a) => [a[0], a[1]])).toEqual([
      ["Tower P", 50],
      ["Tower Q", 40],
    ]);

    await revert(second.id).expect(200);
    expect((await allocs()).map((a) => [a[0], a[1]])).toEqual([
      ["Tower P", 60],
      ["Tower Q", 40],
    ]);
    // The first import made an allocation that now has work on it: it cannot be reverted.
    const refused = await revert(first.id).expect(409);
    expect(refused.body.message).toMatch(/progress is already reported/);
  });
});
