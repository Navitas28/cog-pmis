import ExcelJS from "exceljs";
import { Client } from "pg";
import request from "supertest";
import { type INestApplication } from "@nestjs/common";
import { SYSTEM_ROLES } from "@pmis/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Cell = string | number | null;

/** An Excel file with one sheet of rows (the first row is the header). */
async function xlsx(rows: Cell[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Allocations");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Uploads a file and runs its dry run with the suggested mapping. */
async function dryRun(agent: Agent, projectId: string, file: Buffer) {
  const up = await agent.post(`/api/v1/projects/${projectId}/imports/allocation`).attach("file", file, "allocations.xlsx");
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  const res = await agent.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: up.body.mapping });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { analysis: up.body, batch: res.body, id: up.body.batch.id as string };
}

/** Uploads, dry-runs and commits a file; returns the committed batch. */
async function importFile(agent: Agent, projectId: string, file: Buffer) {
  const { id } = await dryRun(agent, projectId, file);
  const res = await agent.post(`/api/v1/imports/batches/${id}/commit`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

/** Issue messages of a batch's error rows, by row number. */
async function errors(agent: Agent, batchId: string) {
  const rows = (await agent.get(`/api/v1/imports/batches/${batchId}/rows?action=error`).expect(200)).body.rows as { rowNumber: number; issues: { field: string; message: string }[] }[];
  return Object.fromEntries(rows.map((r) => [r.rowNumber, r.issues.map((i) => `${i.field}: ${i.message}`)]));
}

const binary = (req: ReturnType<Agent["get"]>) =>
  req.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

/** The project's allocations export as a header and rows of cell values. */
async function exported(agent: Agent, projectId: string) {
  const res = await binary(agent.get(`/api/v1/projects/${projectId}/allocations/export`)).expect(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body as ArrayBuffer);
  const ws = wb.worksheets[0]!;
  const rows: Cell[][] = [];
  ws.eachRow((row) => rows.push((row.values as Cell[]).slice(1).map((v) => v ?? null)));
  return { file: res.body as Buffer, header: rows[0] as string[], rows: rows.slice(1) };
}

/**
 * Allocation import on the import engine (backlog F1c, domain model 10.4 and 20.2, ADR 0021): allocations matched by
 * item code, location code, layer, chainage range and side, under the same rules as assigning on screen.
 */
describe("allocation import", () => {
  let app: INestApplication;
  let db: Client;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    [admin, pm, site] = await Promise.all(["admin@navkar.demo", "pm@navkar.demo", "site@navkar.demo"].map((e) => loginAs(app, e)));
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe("building", () => {
    let projectId: string;
    const items: Record<string, string> = {};
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
    const allocations = async () =>
      ((await pm.get(url("/allocations")).expect(200)).body as { id: string; itemCode: string; locationCode: string; quantity: string }[])
        .map((a) => ({ ...a, quantity: Number(a.quantity) }))
        .sort((a, b) => `${a.itemCode} ${a.locationCode}`.localeCompare(`${b.itemCode} ${b.locationCode}`));

    beforeAll(async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-ALB", name: "Allocation Tower", vertical: "building" }).expect(201)).body.id;
      const site = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site", code: "S1" }).expect(201)).body.id;
      const block = (await pm.post(url("/locations")).send({ parentId: site, nodeType: "building", name: "Block A", code: "BA" }).expect(201)).body.id;
      const tower = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 1", code: "T1" }).expect(201)).body.id;
      for (const f of ["F1", "F2"]) await pm.post(url("/locations")).send({ parentId: tower, nodeType: "floor", name: `Floor ${f.slice(1)}`, code: f }).expect(201);
      const concrete = (await pm.post(url("/boq/items")).send({ code: "C", name: "Concrete" }).expect(201)).body.id;
      items.slab = (await pm.post(url("/boq/items")).send({ parentId: concrete, code: "C.1", name: "RCC slab", unit: "cum", quantity: 100, rate: 7500 }).expect(201)).body.id;
      items.brick = (await pm.post(url("/boq/items")).send({ code: "B.1", name: "Brickwork", unit: "cum", quantity: 50, rate: 5200 }).expect(201)).body.id;
    });

    it("dry-runs with the rules of assigning on screen, then imports the rows without errors", async () => {
      const file = await xlsx([
        ["Item code", "Location code", "Quantity"],
        ["C.1", "F1", 40],
        ["c.1", "f2", 40],
        ["C", "F1", 5],
        ["X.9", "F1", 5],
        ["B.1", "Z9", 5],
        ["C.1", "T1", 30],
      ]);
      const { analysis, batch, id } = await dryRun(pm, projectId, file);
      expect(analysis.mapping).toEqual({ itemCode: 0, locationCode: 1, quantity: 2 });
      expect(batch.counts).toEqual({ create: 2, update: 0, skip: 0, error: 4 });
      expect(await errors(pm, id)).toEqual({
        4: ["itemCode: BOQ item C has sub-items; only BOQ items without sub-items can be assigned to locations."],
        5: ["itemCode: No BOQ item has code X.9 in this project."],
        6: ["locationCode: No location has code Z9 in this project."],
        7: ["quantity: Only 20 of C.1 is left to assign."],
      });

      const done = (await pm.post(`/api/v1/imports/batches/${id}/commit`).expect(200)).body;
      expect(done).toMatchObject({ status: "committed", counts: { create: 2, error: 4 } });
      expect((await allocations()).map((a) => [a.itemCode, a.locationCode, a.quantity])).toEqual([
        ["C.1", "F1", 40],
        ["C.1", "F2", 40],
      ]);
    });

    it("re-imports by business key: updates what changed, adds no duplicates, and exports the result", async () => {
      const batch = await importFile(
        pm,
        projectId,
        await xlsx([
          ["Item code", "Location code", "Qty"],
          ["c.1", "f1", 50],
          ["C.1", "F2", 40],
          ["B.1", "T1", 20],
        ]),
      );
      expect(batch.counts).toEqual({ create: 1, update: 1, skip: 1, error: 0 });
      const rows = (await pm.get(`/api/v1/imports/batches/${batch.id}/rows?action=update`).expect(200)).body.rows;
      expect(rows[0]).toMatchObject({ values: { quantity: "50" }, before: { quantity: "40" } });
      expect((await allocations()).map((a) => [a.itemCode, a.locationCode, a.quantity])).toEqual([
        ["B.1", "T1", 20],
        ["C.1", "F1", 50],
        ["C.1", "F2", 40],
      ]);

      // The export goes back in unchanged: every row matches its allocation.
      const out = await exported(pm, projectId);
      expect(out.header).toEqual(expect.arrayContaining(["BOQ item code", "Location code", "Quantity", "Rate", "Amount"]));
      expect(out.rows).toHaveLength(3);
      const again = await importFile(pm, projectId, out.file);
      expect(again.counts).toEqual({ create: 0, update: 0, skip: 3, error: 0 });
    });

    it("refuses a quantity below the work reported as done, and a revert while progress exists, then reverts", async () => {
      const brick = (await allocations()).find((a) => a.itemCode === "B.1")!;
      await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: "2026-12-01", entries: [{ allocationId: brick.id, quantity: 8 }] }).expect(201);

      const { id, batch } = await dryRun(pm, projectId, await xlsx([["Item code", "Location code", "Quantity"], ["B.1", "T1", 5]]));
      expect(batch.counts).toEqual({ create: 0, update: 0, skip: 0, error: 1 });
      expect(await errors(pm, id)).toEqual({ 2: ["quantity: Quantity cannot be less than the 8 already reported as done."] });

      const log = (await pm.get(url("/imports")).expect(200)).body as { id: string; entity: string; status: string; counts: { create: number; update: number; skip: number } }[];
      const ours = log.filter((b) => b.entity === "allocation" && b.status === "committed");
      const second = ours.find((b) => b.counts.update === 1)!;
      const first = ours.find((b) => b.counts.create === 2)!;
      const refused = await pm.post(`/api/v1/imports/batches/${second.id}/revert`).expect(409);
      expect(refused.body.message).toBe("This import cannot be reverted: Allocation of B.1 at T1 has progress reported.");

      // Without the progress (append-only on screen; removed here for the test) the batch reverts.
      await db.query(`delete from progress_entries where allocation_id = $1`, [brick.id]);
      await pm.post(`/api/v1/imports/batches/${second.id}/revert`).expect(200);
      expect((await allocations()).map((a) => [a.itemCode, a.locationCode, a.quantity])).toEqual([
        ["C.1", "F1", 40],
        ["C.1", "F2", 40],
      ]);
      await pm.post(`/api/v1/imports/batches/${first.id}/revert`).expect(200);
      expect(await allocations()).toEqual([]);
    });

    it("needs create on the BOQ module to import", async () => {
      await site.post(url("/imports/allocation")).attach("file", await xlsx([["Item code", "Location code", "Quantity"], ["B.1", "T1", 1]]), "a.xlsx").expect(403);
    });
  });

  describe("road", () => {
    let projectId: string;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;

    beforeAll(async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-ALR", name: "Allocation Road", vertical: "road", lengthM: 10_000 }).expect(201)).body.id;
      const pkg = ((await pm.get(url("/locations")).expect(200)).body as { id: string }[])[0]!.id;
      await pm.post(url(`/locations/${pkg}/split`)).send({ childType: "stretch", lengthM: 2500 }).expect(201);
      await pm.post(url("/boq/items")).send({ code: "R.1", name: "Granular sub-base", unit: "cum", quantity: 1000, rate: 1650 }).expect(201);
    });

    it("takes a blank chainage range and side from the location, keeps ranges inside it, and re-imports without duplicates", async () => {
      const header = ["Item code", "Location code", "Quantity", "From chainage", "To chainage", "Side", "Layer"];
      const { id, batch } = await dryRun(
        pm,
        projectId,
        await xlsx([
          header,
          ["R.1", "P1-ST1", 100, null, null, null, "GSB"],
          ["R.1", "P1-ST2", 50, 2600, 2700, "LHS", "gsb"],
          ["R.1", "P1-ST1", 10, 3000, 3100, null, "gsb"],
          ["R.1", "P1-ST1", 10, 100, null, null, "gsb"],
          ["R.1", "P1-ST1", 10, 200, 100, null, "gsb"],
          ["R.1", "P1-ST1", 10, null, null, null, "base"],
        ]),
      );
      expect(batch.counts).toEqual({ create: 2, update: 0, skip: 0, error: 4 });
      expect(await errors(pm, id)).toEqual({
        4: ["fromChainage: The chainage range must lie inside P1-ST1's range, 0 to 2500."],
        5: ["toChainage: Give both the start and the end chainage."],
        6: ["toChainage: The end chainage must not be before the start chainage."],
        7: [expect.stringMatching(/^layer: Layer must be one of /)],
      });
      await pm.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
      const list = (await pm.get(url("/allocations")).expect(200)).body as { locationCode: string; fromChainage: string; toChainage: string; side: string; layer: string }[];
      expect(list.map((a) => [a.locationCode, Number(a.fromChainage), Number(a.toChainage), a.side, a.layer]).sort()).toEqual([
        ["P1-ST1", 0, 2500, "both", "gsb"],
        ["P1-ST2", 2600, 2700, "lhs", "gsb"],
      ]);

      // The same file again, and the export: nothing new.
      const again = await importFile(pm, projectId, await xlsx([header, ["R.1", "P1-ST1", 100, null, null, null, "gsb"]]));
      expect(again.counts).toEqual({ create: 0, update: 0, skip: 1, error: 0 });
      const out = await exported(pm, projectId);
      expect((await importFile(pm, projectId, out.file)).counts).toEqual({ create: 0, update: 0, skip: 2, error: 0 });
    });
  });

  describe("a role without contract money", () => {
    let projectId: string;
    let blind: Agent;

    beforeAll(async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-ALM", name: "Allocation Money", vertical: "building" }).expect(201)).body.id;
      const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
      await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site", code: "S1" }).expect(201);
      await pm.post(url("/boq/items")).send({ code: "M.1", name: "Plaster", unit: "sqm", quantity: 500, rate: 300 }).expect(201);
      const role = (
        await admin
          .post("/api/v1/roles")
          .send({ name: "Allocation clerk", description: "Quantities only", allProjects: false, permissions: SYSTEM_ROLES.project_manager.permissions, fields: [] })
          .expect(201)
      ).body.key;
      const tenant = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
      const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, 'clerk@navkar.demo', '+919000000187', 'Asha Clerk') returning id`, [tenant])).rows[0].id;
      const membership = (await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, $3) returning id`, [tenant, identity, role])).rows[0].id;
      await db.query(`insert into project_members (project_id, membership_id, tenant_id) values ($1, $2, $3)`, [projectId, membership, tenant]);
      blind = request.agent(app.getHttpServer());
      const sent = await blind.post("/api/v1/auth/otp/request").send({ phone: "+919000000187" }).expect(200);
      await blind.post("/api/v1/auth/otp/verify").send({ phone: "+919000000187", code: sent.body.devCode }).expect(200);
    });

    it("imports quantities, while rates and amounts stay out of its export, its batch rows and its file's mapping", async () => {
      const file = await xlsx([
        ["Item code", "Location code", "Quantity", "Rate", "Amount"],
        ["M.1", "S1", 200, 300, 60000],
      ]);
      const { analysis, id } = await dryRun(blind, projectId, file);
      expect(analysis.mapping).toEqual({ itemCode: 0, locationCode: 1, quantity: 2 });
      await blind.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
      const rows = (await blind.get(`/api/v1/imports/batches/${id}/rows`).expect(200)).body.rows;
      expect(Object.keys(rows[0].values).sort()).toEqual(["fromChainage", "itemCode", "locationCode", "quantity", "side", "toChainage"]);

      const theirs = await exported(blind, projectId);
      expect(theirs.header).not.toContain("Rate");
      expect(theirs.header).not.toContain("Amount");
      expect(theirs.header).toContain("Quantity");
      expect((await importFile(blind, projectId, theirs.file)).counts).toEqual({ create: 0, update: 0, skip: 1, error: 0 });
      const ours = await exported(admin, projectId);
      expect(ours.header).toEqual(expect.arrayContaining(["Rate", "Amount"]));
      expect(ours.rows[0]![ours.header.indexOf("Amount")]).toBe(60000);
    });
  });
});
