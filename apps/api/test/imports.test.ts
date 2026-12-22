import ExcelJS from "exceljs";
import { Client } from "pg";
import { type INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, drainJobs, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** An Excel file with one sheet of rows (the first row is the header). */
async function xlsx(rows: (string | number | null)[][], sheet = "Sheet1"): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Uploads a file and runs its dry run with the suggested mapping; returns the analysis and the batch after the dry run. */
async function dryRun(agent: Agent, url: string, file: Buffer, mapping?: Record<string, number>) {
  const up = await agent.post(`/api/v1${url}`).attach("file", file, "import.xlsx");
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  const a = up.body;
  const res = await agent.post(`/api/v1/imports/batches/${a.batch.id}/dry-run`).send({ sheet: a.sheet, headerRow: a.headerRow, mapping: mapping ?? a.mapping });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { analysis: a, batch: res.body, id: a.batch.id as string };
}

/** Uploads, dry-runs and commits a file; returns the committed batch. */
async function importFile(agent: Agent, url: string, file: Buffer) {
  const { id } = await dryRun(agent, url, file);
  const res = await agent.post(`/api/v1/imports/batches/${id}/commit`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body;
}

const unique = `T${Date.now().toString(36).toUpperCase()}`;

/**
 * The metadata-driven import engine (backlog F1b, domain model 20.2, ADR 0021): upload, mapping, dry run with per-cell
 * errors, business-key matching on re-import, background jobs for large files, the import log and batch revert.
 */
describe("imports", () => {
  let app: INestApplication;
  let db: Client;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let building: string;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    [admin, pm, site, other] = await Promise.all(["admin@navkar.demo", "pm@navkar.demo", "site@navkar.demo", "owner@otherco.demo"].map((e) => loginAs(app, e)));
    building = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id;
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe("parties", () => {
    const acme = `${unique} Acme Cement`;
    const beta = `${unique} Beta Steel`;

    it("dry-runs with create, update, skip and error counts and per-cell errors, then imports", async () => {
      const file = await xlsx([
        ["Supplier register"],
        [],
        ["Company name", "Roles", "GSTIN"],
        [acme, "Vendor", "29AAACA0001A1Z5"],
        [beta, "vendor, subcontractor", null],
        ["Shree Ready Mix Concrete", "Vendor", null],
        [`${unique} Gamma`, "Landlord", null],
      ]);
      const { analysis, batch, id } = await dryRun(admin, "/imports/party", file);
      expect(analysis.headerRow).toBe(2);
      expect(analysis.mapping).toEqual({ name: 0, roles: 1, taxId: 2 });
      expect(analysis.fields.filter((f: { hidden?: boolean }) => !f.hidden).map((f: { key: string }) => f.key)).toEqual(["name", "roles", "taxId"]);
      expect(batch.status).toBe("validated");
      expect(batch.counts).toEqual({ create: 2, update: 0, skip: 1, error: 1 });

      const errors = (await admin.get(`/api/v1/imports/batches/${id}/rows?action=error`).expect(200)).body;
      expect(errors.total).toBe(1);
      expect(errors.rows[0]).toMatchObject({ rowNumber: 7, businessKey: `${unique} Gamma`, issues: [{ field: "roles", column: 1, message: expect.stringContaining("Roles must be one of") }] });

      const done = (await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200)).body;
      expect(done).toMatchObject({ status: "committed", counts: { create: 2, update: 0, skip: 1, error: 1 } });
      const parties = (await admin.get("/api/v1/parties").expect(200)).body as { name: string; roles: string[]; taxId: string | null }[];
      expect(parties.find((p) => p.name === beta)).toMatchObject({ roles: ["vendor", "subcontractor"], taxId: null });
      const audit = (await db.query(`select after from audit_log where action = 'import' and entity_id = $1`, [id])).rows[0];
      expect(audit.after).toMatchObject({ create: 2, skip: 1, error: 1 });
    });

    it("re-imports by name: updates what changed, adds no duplicates, and exports the result", async () => {
      const file = await xlsx([
        ["Name", "Roles", "Tax id"],
        [acme.toUpperCase(), "Vendor", "29AAACA0001A1Z5"],
        [beta, "Vendor", "27BBBCB0002B1Z5"],
      ]);
      const batch = await importFile(admin, "/imports/party", file);
      expect(batch.counts).toEqual({ create: 0, update: 2, skip: 0, error: 0 });
      const rows = (await admin.get(`/api/v1/imports/batches/${batch.id}/rows`).expect(200)).body.rows;
      expect(rows[1]).toMatchObject({ action: "update", values: { roles: ["vendor"], taxId: "27BBBCB0002B1Z5" }, before: { roles: ["vendor", "subcontractor"], taxId: null } });
      const { rows: count } = await db.query(`select count(*)::int as n from parties where lower(name) in (lower($1), lower($2))`, [acme, beta]);
      expect(count[0].n).toBe(2);

      const res = await admin
        .get("/api/v1/parties/export")
        .query({ search: unique })
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on("data", (c: Buffer) => chunks.push(c));
          r.on("end", () => cb(null, Buffer.concat(chunks)));
        })
        .expect(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as ArrayBuffer);
      const names = wb.worksheets[0]!.getColumn(1).values.slice(2);
      expect(names).toEqual(expect.arrayContaining([acme.toUpperCase(), beta]));
    });

    it("reverts an unused batch, restoring updates, and refuses when a record is used or changed since", async () => {
      // The update batch first: restoring it brings back the first import's values.
      const log = (await admin.get("/api/v1/imports").expect(200)).body as { id: string; status: string; counts: { update: number; create: number } }[];
      const updates = log.find((b) => b.status === "committed" && b.counts.update === 2)!;
      const creates = log.find((b) => b.status === "committed" && b.counts.create === 2)!;

      // Out of order: the first batch's records were changed by the second, which is not reverted yet.
      await db.query(`update parties set tax_id = 'CHANGED' where name = $1`, [beta]);
      const changed = await admin.post(`/api/v1/imports/batches/${updates.id}/revert`).expect(409);
      expect(changed.body.message).toBe(`This import cannot be reverted: ${beta} was changed after it.`);
      await db.query(`update parties set tax_id = '27BBBCB0002B1Z5' where name = $1`, [beta]);

      const reverted = (await admin.post(`/api/v1/imports/batches/${updates.id}/revert`).expect(200)).body;
      expect(reverted).toMatchObject({ status: "reverted", revertedBy: { name: "Anita Rao" } });
      const after = (await db.query(`select name, roles, tax_id from parties where name in ($1, $2) order by name`, [acme, beta])).rows;
      expect(after).toEqual([
        { name: acme, roles: ["vendor"], tax_id: "29AAACA0001A1Z5" },
        { name: beta, roles: ["vendor", "subcontractor"], tax_id: null },
      ]);
      await admin.post(`/api/v1/imports/batches/${updates.id}/revert`).expect(409);

      // A created party named as a project's customer is used downstream.
      const project = (await db.query(`select id, customer_party_id from projects where code = 'WFR-01'`)).rows[0];
      await db.query(`update projects set customer_party_id = (select id from parties where name = $1) where id = $2`, [acme, project.id]);
      const used = await admin.post(`/api/v1/imports/batches/${creates.id}/revert`).expect(409);
      expect(used.body.message).toBe(`This import cannot be reverted: Party ${acme} is the customer of a project.`);
      await db.query(`update projects set customer_party_id = $1 where id = $2`, [project.customer_party_id, project.id]);

      await admin.post(`/api/v1/imports/batches/${creates.id}/revert`).expect(200);
      expect((await db.query(`select count(*)::int as n from parties where name in ($1, $2)`, [acme, beta])).rows[0].n).toBe(0);
      expect((await db.query(`select action from audit_log where entity_id = $1 order by at desc limit 1`, [creates.id])).rows[0].action).toBe("revert_import");
    });

    it("saves the mapping per person and entity and suggests it on the next upload", async () => {
      const file = await xlsx([
        ["Firm", "Kind", "Registration"],
        [`${unique} Delta`, "Vendor", "X"],
      ]);
      const up = (await pm.post("/api/v1/imports/party").attach("file", file, "firms.xlsx").expect(201)).body;
      expect(up.mapping).toEqual({});
      await pm.post(`/api/v1/imports/batches/${up.batch.id}/dry-run`).send({ sheet: up.sheet, headerRow: 0, mapping: { name: 0, roles: 1, taxId: 2 } }).expect(200);

      const again = (await pm.post("/api/v1/imports/party").attach("file", file, "firms.xlsx").expect(201)).body;
      expect(again.mapping).toEqual({ name: 0, roles: 1, taxId: 2 });
      // Another person's mapping is their own.
      const theirs = (await admin.post("/api/v1/imports/party").attach("file", file, "firms.xlsx").expect(201)).body;
      expect(theirs.mapping).toEqual({});
      // Only the uploader continues a batch.
      await admin.post(`/api/v1/imports/batches/${again.batch.id}/dry-run`).send({ sheet: again.sheet, headerRow: 0, mapping: again.mapping }).expect(403);
    });

    it("refuses a mapping without the business key, a file that is not a workbook, and a role without create", async () => {
      const file = await xlsx([["Roles"], ["Vendor"]]);
      const up = (await admin.post("/api/v1/imports/party").attach("file", file, "x.xlsx").expect(201)).body;
      const res = await admin.post(`/api/v1/imports/batches/${up.batch.id}/dry-run`).send({ sheet: up.sheet, headerRow: 0, mapping: { roles: 0 } }).expect(400);
      expect(res.body.message).toBe("Map a column to Name: rows are matched to existing records by it.");
      await admin.post("/api/v1/imports/party").attach("file", Buffer.from("name\nAcme"), "x.csv").expect(400);
      await site.post("/api/v1/imports/party").attach("file", file, "x.xlsx").expect(403);
      await admin.post("/api/v1/imports/boq_item").attach("file", file, "x.xlsx").expect(404);
    });

    it("keeps batches to their tenant", async () => {
      const file = await xlsx([["Name"], [`${unique} Tenant check`]]);
      const { id } = await dryRun(admin, "/imports/party", file);
      await other.get(`/api/v1/imports/batches/${id}`).expect(404);
      await other.get(`/api/v1/imports/batches/${id}/rows`).expect(404);
      await other.post(`/api/v1/imports/batches/${id}/commit`).expect(404);
      await other.post(`/api/v1/imports/batches/${id}/revert`).expect(404);
      expect(((await other.get("/api/v1/imports").expect(200)).body as { id: string }[]).map((b) => b.id)).not.toContain(id);
      await other.post(`/api/v1/projects/${building}/imports/location_node`).attach("file", file, "x.xlsx").expect(404);
      // The other tenant's own import of the same name creates its own party.
      const theirs = await importFile(other, "/imports/party", file);
      expect(theirs.counts.create).toBe(1);
    });

    it("runs a large file's dry run and commit as background jobs with followable status", async () => {
      const rows: (string | null)[][] = [["Name", "Roles"]];
      for (let i = 0; i < 1001; i++) rows.push([`${unique} Bulk ${String(i).padStart(4, "0")}`, "Vendor"]);
      const { batch, id } = await dryRun(admin, "/imports/party", await xlsx(rows));
      expect(batch).toMatchObject({ status: "validating", background: true, totalRows: 1001 });
      await drainJobs(app);
      expect((await admin.get(`/api/v1/imports/batches/${id}`).expect(200)).body).toMatchObject({ status: "validated", counts: { create: 1001 } });
      expect((await admin.post(`/api/v1/imports/batches/${id}/commit`).expect(200)).body.status).toBe("committing");
      await drainJobs(app);
      expect((await admin.get(`/api/v1/imports/batches/${id}`).expect(200)).body).toMatchObject({ status: "committed", counts: { create: 1001 } });
      expect((await db.query(`select count(*)::int as n from parties where name like $1`, [`${unique} Bulk %`])).rows[0].n).toBe(1001);
    });
  });

  describe("location nodes", () => {
    const code = (s: string) => `${unique}-${s}`;

    it("imports a tree with parents later in the file, then updates and moves on re-import", async () => {
      const file = await xlsx([
        ["Code", "Location", "Type", "Parent code"],
        [code("T1-F1"), "Floor 1", "Floor", code("T1")],
        [code("T1"), "Tower 1", "tower", code("B")],
        [code("B"), "Building X", "Building", "S1"],
        [code("T2"), "Tower 2", "tower", code("B")],
        [code("Z"), "Zone", "zone", "S1"],
        [code("Q"), "Orphan", "floor", "NOPE"],
      ]);
      const { batch, id } = await dryRun(pm, `/projects/${building}/imports/location_node`, file);
      expect(batch.counts).toEqual({ create: 4, update: 0, skip: 0, error: 2 });
      const errors = (await pm.get(`/api/v1/imports/batches/${id}/rows?action=error`).expect(200)).body.rows;
      expect(errors.map((r: { rowNumber: number; issues: { field: string; column: number; message: string }[] }) => [r.rowNumber, r.issues[0]])).toEqual([
        [6, { field: "nodeType", column: 2, message: "A Zone cannot be placed under a Site." }],
        [7, { field: "parentCode", column: 3, message: "Parent code NOPE is neither in the project nor a row of this file that can be imported." }],
      ]);
      await pm.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
      const nodes = (await pm.get(`/api/v1/projects/${building}/locations`).expect(200)).body as { id: string; code: string; parentId: string | null; depth: number }[];
      const byCode = new Map(nodes.map((n) => [n.code, n]));
      expect(byCode.get(code("T1-F1"))).toMatchObject({ parentId: byCode.get(code("T1"))!.id, depth: 3 });

      // Rename one tower and move the floor to the other; the unchanged rows are skipped.
      const again = await xlsx([
        ["Code", "Location", "Type", "Parent code"],
        [code("B"), "Building X", "building", "S1"],
        [code("T1"), "Tower One", "tower", code("B")],
        [code("T2"), "Tower 2", "tower", code("B")],
        [code("T1-F1"), "Floor 1", "floor", code("T2")],
      ]);
      const second = await importFile(pm, `/projects/${building}/imports/location_node`, again);
      expect(second.counts).toEqual({ create: 0, update: 2, skip: 2, error: 0 });
      const moved = (await db.query(`select n.path::text like p.path::text || '.%' as below, n.parent_id = p.id as child from location_nodes n, location_nodes p where n.code = $1 and p.code = $2`, [code("T1-F1"), code("T2")])).rows[0];
      expect(moved).toEqual({ below: true, child: true });

      // Revert the second batch: the floor goes back under tower 1, which gets its name back.
      await pm.post(`/api/v1/imports/batches/${second.id}/revert`).expect(200);
      const back = (await db.query(`select n.name, p.code as parent from location_nodes n join location_nodes p on p.id = n.parent_id where n.code in ($1, $2) order by n.code`, [code("T1"), code("T1-F1")])).rows;
      expect(back).toEqual([
        { name: "Tower 1", parent: code("B") },
        { name: "Floor 1", parent: code("T1") },
      ]);

      // A location the first batch created, renamed since: deleting it would lose the new name.
      const node = (await db.query(`select id from location_nodes where code = $1`, [code("T1-F1")])).rows[0].id;
      await pm.patch(`/api/v1/projects/${building}/locations/${node}`).send({ name: "First floor" }).expect(200);
      const renamed = await pm.post(`/api/v1/imports/batches/${id}/revert`).expect(409);
      expect(renamed.body.message).toBe(`This import cannot be reverted: ${code("T1-F1")} was changed after it.`);
      await pm.patch(`/api/v1/projects/${building}/locations/${node}`).send({ name: "Floor 1" }).expect(200);

      // The first batch is used once quantities are assigned to one of its locations.
      const item = (await db.query(`select id, tenant_id from boq_items where project_id = $1 and quantity is not null limit 1`, [building])).rows[0];
      const alloc = (await db.query(`insert into allocations (tenant_id, project_id, boq_item_id, location_node_id, quantity) values ($1, $2, $3, $4, 1) returning id`, [item.tenant_id, building, item.id, node])).rows[0].id;
      const refused = await pm.post(`/api/v1/imports/batches/${id}/revert`).expect(409);
      expect(refused.body.message).toBe(`This import cannot be reverted: Location ${code("T1-F1")} has BOQ quantities assigned.`);
      await db.query(`delete from allocations where id = $1`, [alloc]);
      await pm.post(`/api/v1/imports/batches/${id}/revert`).expect(200);
      expect((await db.query(`select count(*)::int as n from location_nodes where code like $1`, [`${unique}-%`])).rows[0].n).toBe(0);

      const log = (await pm.get(`/api/v1/projects/${building}/imports`).expect(200)).body as { id: string; status: string }[];
      expect(log.filter((b) => [id, second.id].includes(b.id)).map((b) => b.status)).toEqual(["reverted", "reverted"]);
      await other.get(`/api/v1/projects/${building}/imports`).expect(404);
    });

    it("matches parent codes in any case, reverts a move, and gives the uploaded file to who may see it", async () => {
      const c = (x: string) => `${unique}-M-${x}`;
      const first = await importFile(pm, `/projects/${building}/imports/location_node`, await xlsx([
        ["Code", "Location", "Type", "Parent code"],
        [c("B"), "Block", "building", "S1"],
        [c("T1"), "Tower 1", "tower", c("B")],
        [c("T2"), "Tower 2", "tower", c("B")],
        [c("F"), "Floor", "floor", c("T1").toLowerCase()],
      ]));
      expect(first.counts.create).toBe(4);
      // Move the floor to tower 2, naming the parent in lower case; reverting moves it back.
      const second = await importFile(pm, `/projects/${building}/imports/location_node`, await xlsx([
        ["Code", "Location", "Type", "Parent code"],
        [c("F"), "Floor", "floor", c("T2").toLowerCase()],
      ]));
      expect(second.counts.update).toBe(1);
      expect((await db.query(`select p.code from location_nodes n join location_nodes p on p.id = n.parent_id where n.code = $1`, [c("F")])).rows[0].code).toBe(c("T2"));
      await pm.post(`/api/v1/imports/batches/${second.id}/revert`).expect(200);
      const parent = (await db.query(`select p.code from location_nodes n join location_nodes p on p.id = n.parent_id where n.code = $1`, [c("F")])).rows[0].code;
      expect(parent).toBe(c("T1"));

      // The file as uploaded goes to its uploader, and to roles that see every field.
      await pm.get(`/api/v1/imports/batches/${first.id}/file`).expect(302);
      await admin.get(`/api/v1/imports/batches/${first.id}/file`).expect(302);
      await pm.post(`/api/v1/imports/batches/${first.id}/revert`).expect(200);
    });
  });
});
