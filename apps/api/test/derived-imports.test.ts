import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { IMPORT_JOB_THRESHOLD } from "@pmis/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RequestContext } from "../src/common/request-context";
import { ImportsService } from "../src/imports/imports.service";
import { tableJsonBytes } from "../src/imports/readers/table-json.reader";
import { loadAccess } from "../src/roles/access";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

const unique = Date.now().toString(36).toUpperCase();

/**
 * Derived batches (plan C1, domain model 20.2): tables the API builds itself run through the import engine as normal
 * batches, with a dry run, commit and revert, so a project import reuses every adapter's rules and its revert.
 */
describe("derived import batches", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let imports: ImportsService;
  let ctx: RequestContext;
  let projectId: string;

  /** The service context of a demo user, as a background job rebuilds it from their membership. */
  async function contextOf(email: string): Promise<RequestContext> {
    const { rows } = await db.query(`select m.id, m.tenant_id, m.identity_id, m.role from memberships m join identities i on i.id = m.identity_id where i.email = $1 and m.active limit 1`, [email]);
    const m = rows[0];
    const access = await loadAccess(imports["db"], m.tenant_id, m.id);
    return { tenantId: m.tenant_id, identityId: m.identity_id, membershipId: m.id, role: m.role, source: "ui", access: access! };
  }

  const locations = async () =>
    (await db.query(`select code, name, node_type from location_nodes where project_id = $1 and tenant_id = $2 order by code`, [projectId, ctx.tenantId])).rows as { code: string; name: string; node_type: string }[];

  const items = async () => (await db.query(`select code, name from boq_items where project_id = $1 and tenant_id = $2 order by code`, [projectId, ctx.tenantId])).rows as { code: string; name: string }[];

  const activities = async () =>
    (await db.query(`select wbs, name, planned_start::text as start, link_location, link_items from activities where project_id = $1 and tenant_id = $2 order by wbs`, [projectId, ctx.tenantId])).rows as { wbs: string; name: string; start: string | null; link_location: string | null; link_items: string | null }[];

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    imports = app.get(ImportsService);
    pm = await loginAs(app, "pm@navkar.demo");
    ctx = await contextOf("pm@navkar.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: `DI-${unique}`, name: "Derived imports", vertical: "building", startDate: "2026-09-01", endDate: "2027-06-30" }).expect(201)).body.id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("runs a location table through the engine: dry run, commit and revert", async () => {
    const before = await locations();
    const checked = await imports.createDerivedBatch(ctx, {
      entity: "location_node",
      projectId,
      tables: [
        {
          name: "Locations",
          rows: [
            ["Code", "Name", "Type", "Parent"],
            ["S", "Site", "site", null],
            ["B", "Block 1", "building", "S"],
            ["TA", "Tower A", "tower", "B"],
            ["TA-GF", "Ground floor", "floor", "TA"],
          ],
        },
      ],
      mapping: { code: 0, name: 1, nodeType: 2, parentCode: 3 },
    });
    expect(checked).toMatchObject({ entity: "location_node", projectId, status: "validated", counts: { create: 4, update: 0, skip: 0, error: 0 } });

    const saved = await imports.commit(ctx, checked.id);
    expect(saved).toMatchObject({ status: "committed", counts: { create: 4 } });
    expect(await locations()).toEqual([
      { code: "B", name: "Block 1", node_type: "building" },
      { code: "S", name: "Site", node_type: "site" },
      { code: "TA", name: "Tower A", node_type: "tower" },
      { code: "TA-GF", name: "Ground floor", node_type: "floor" },
    ]);

    expect(await imports.revert(ctx, checked.id)).toMatchObject({ status: "reverted" });
    expect(await locations()).toEqual(before);
  });

  it("surfaces a BOQ item table's dry-run errors per row, commits the good rows and reverts them", async () => {
    const checked = await imports.createDerivedBatch(ctx, {
      entity: "boq_item",
      projectId,
      fileName: "project.mpp - BOQ items",
      tables: [
        { name: "Read me", rows: [["Nothing here"]] },
        {
          name: "BOQ items",
          rows: [
            ["Item code", "Item", "Parent", "Unit", "Qty"],
            ["1", "Excavation", null, null, null],
            ["1.1", "Excavation in soil", "1", "cum", 120],
            ["1.2", "Excavation in rock", "1", "cum", "lots"],
          ],
        },
      ],
      sheet: "BOQ items",
      mapping: { code: 0, name: 1, parentCode: 2, unit: 3, quantity: 4 },
    });
    expect(checked).toMatchObject({ fileName: "project.mpp - BOQ items", status: "validated", sheet: "BOQ items", headerRow: 0, counts: { create: 2, error: 1 } });
    const errors = (await imports.rows(ctx, checked.id, { action: "error", offset: 0, limit: 10 })).rows;
    expect(errors).toMatchObject([{ rowNumber: 4, businessKey: "1.2", issues: expect.arrayContaining([{ field: "quantity", column: 4, message: "Quantity is not a number" }]) }]);

    expect(await imports.commit(ctx, checked.id)).toMatchObject({ status: "committed", counts: { create: 2, error: 1 } });
    expect(await items()).toEqual([
      { code: "1", name: "Excavation" },
      { code: "1.1", name: "Excavation in soil" },
    ]);
    await imports.revert(ctx, checked.id);
    expect(await items()).toEqual([]);
  });

  it("chains location, BOQ item and activity batches as a project import does, and reverts them in reverse order", async () => {
    const run = async (input: Parameters<ImportsService["createDerivedBatch"]>[1]) => {
      const checked = await imports.createDerivedBatch(ctx, input);
      expect(checked.counts.error, JSON.stringify(await imports.rows(ctx, checked.id, { action: "error", offset: 0, limit: 5 }))).toBe(0);
      return imports.commit(ctx, checked.id, { inline: true });
    };
    const locs = await run({
      entity: "location_node",
      projectId,
      tables: [{ name: "Locations", rows: [["Code", "Name", "Type", "Parent"], ["S", "Site", "site", null], ["B", "Block 1", "building", "S"], ["TB", "Tower B", "tower", "B"]] }],
      mapping: { code: 0, name: 1, nodeType: 2, parentCode: 3 },
    });
    const boq = await run({
      entity: "boq_item",
      projectId,
      tables: [{ name: "BOQ items", rows: [["Code", "Name", "Parent"], ["2", "Concrete", null], ["2.1", "Concrete in columns", "2"]] }],
      mapping: { code: 0, name: 1, parentCode: 2 },
    });
    const acts = await run({
      entity: "activity",
      projectId,
      tables: [
        {
          name: "Activities",
          rows: [
            ["WBS", "Name", "Start", "Finish", "Predecessors", "Location", "Items"],
            ["1", "Tower B", null, null, null, null, null],
            ["1.1", "Columns", "2026-10-01", "2026-10-10", null, "TB", "2.1"],
            ["1.2", "Slab", "2026-10-11", "2026-10-20", "1.1", "TB", "2.1"],
          ],
        },
      ],
      mapping: { wbs: 0, name: 1, plannedStart: 2, plannedFinish: 3, predecessors: 4, location: 5, boqItems: 6 },
    });
    expect([locs.status, boq.status, acts.status]).toEqual(["committed", "committed", "committed"]);
    expect(await activities()).toEqual([
      { wbs: "1", name: "Tower B", start: "2026-10-01", link_location: null, link_items: null },
      { wbs: "1.1", name: "Columns", start: "2026-10-01", link_location: "TB", link_items: "2.1" },
      { wbs: "1.2", name: "Slab", start: "2026-10-11", link_location: "TB", link_items: "2.1" },
    ]);
    const log = (await imports.projectLog(ctx, projectId)).map((b) => b.id);
    expect(log.slice(0, 3)).toEqual([acts.id, boq.id, locs.id]);

    for (const id of [acts.id, boq.id, locs.id]) expect(await imports.revert(ctx, id)).toMatchObject({ status: "reverted" });
    expect([await activities(), await items(), await locations()]).toEqual([[], [], []]);
  });

  it("checks and saves a table over the background-job size in the call, for a caller that is a job already", async () => {
    const rows = Array.from({ length: IMPORT_JOB_THRESHOLD + 1 }, (_, i) => [`9.${i + 1}`, `Task ${i + 1}`, "2026-11-02", "2026-11-06"]);
    const checked = await imports.createDerivedBatch(ctx, { entity: "activity", projectId, tables: [{ name: "Activities", rows: [["WBS", "Name", "Start", "Finish"], ["9", "Large", null, null], ...rows] }], mapping: { wbs: 0, name: 1, plannedStart: 2, plannedFinish: 3 } });
    expect(checked).toMatchObject({ status: "validated", background: true, counts: { create: IMPORT_JOB_THRESHOLD + 2, error: 0 } });
    expect(await imports.commit(ctx, checked.id, { inline: true })).toMatchObject({ status: "committed" });
    expect((await activities()).length).toBe(IMPORT_JOB_THRESHOLD + 2);
    await imports.revert(ctx, checked.id);
    expect(await activities()).toEqual([]);
  });

  it("refuses a mapping the engine would refuse from a person, and never saves it as the person's mapping", async () => {
    const saved = async () => (await db.query(`select mapping from import_mappings where tenant_id = $1 and identity_id = $2 and entity = 'location_node'`, [ctx.tenantId, ctx.identityId])).rows;
    const before = await saved();
    const table = { name: "Locations", rows: [["Code", "Name", "Type"], ["X", "X", "site"]] };
    await expect(imports.createDerivedBatch(ctx, { entity: "location_node", projectId, tables: [table], mapping: { name: 1, nodeType: 2 } })).rejects.toThrow("Map a column to Code: rows are matched to existing records by it.");
    await expect(imports.createDerivedBatch(ctx, { entity: "location_node", projectId, tables: [table], mapping: { code: 0, name: 7, nodeType: 2 } })).rejects.toThrow(/mapped to a column the sheet does not have/);
    await expect(imports.createDerivedBatch(ctx, { entity: "location_node", projectId, tables: [table], sheet: "Nope", mapping: { code: 0 } })).rejects.toThrow('The file has no sheet "Nope".');
    const ok = await imports.createDerivedBatch(ctx, { entity: "location_node", projectId, tables: [table], mapping: { code: 0, name: 1, nodeType: 2 } });
    expect(ok.status).toBe("validated");
    expect(await saved()).toEqual(before);
  });

  it("never takes a table file as an upload", async () => {
    const file = tableJsonBytes([{ name: "Locations", rows: [["Code", "Name", "Type"], ["X", "X", "site"]] }]);
    const res = await pm.post(`/api/v1/projects/${projectId}/imports/location_node`).attach("file", file, "tables.json");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("This file cannot be imported. Upload a .xlsx or .xls file.");
  });

  it("keeps derived batches in their tenant", async () => {
    const other = await contextOf("owner@otherco.demo");
    const table = { name: "Locations", rows: [["Code", "Name", "Type"], ["S9", "Site 9", "site"]] };
    await expect(imports.createDerivedBatch(other, { entity: "location_node", projectId, tables: [table], mapping: { code: 0, name: 1, nodeType: 2 } })).rejects.toThrow(/not found/i);
    const mine = await imports.createDerivedBatch(ctx, { entity: "location_node", projectId, tables: [table], mapping: { code: 0, name: 1, nodeType: 2 } });
    await expect(imports.get(other, mine.id)).rejects.toThrow("Import not found");
    await expect(imports.commit(other, mine.id, { inline: true })).rejects.toThrow("Import not found");
    expect((await db.query(`select tenant_id from import_batches where id = $1`, [mine.id])).rows[0].tenant_id).toBe(ctx.tenantId);
  });
});
