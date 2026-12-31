import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
import { createTestApp, dryRunImport, importBoq, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Loc = { id: string; parentId: string | null; nodeType: string; code: string; name: string; fromChainage: string | null; toChainage: string | null; side: string | null };

/** Road locations: packages with a chainage range, splitting by length, and every query kept inside the tenant. */
describe("road locations", () => {
  let app: INestApplication;
  let pm: Agent;
  let db: Client;
  let otherTenantId: string;
  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    otherTenantId = (await db.query(`select id from tenants where code = 'otherco'`)).rows[0].id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  const newRoad = async (code: string, lengthM?: number) =>
    (await pm.post("/api/v1/projects").send({ code, name: `Road ${code}`, vertical: "road", newCustomerName: "Road Authority", ...(lengthM ? { lengthM } : {}) }).expect(201)).body.id as string;
  const locations = async (projectId: string) => (await pm.get(`/api/v1/projects/${projectId}/locations`).expect(200)).body as Loc[];

  /**
   * A location row of another company carrying this project's id: nothing stops such a row in the database (no
   * key ties a project to its tenant), so every query on location nodes must filter by tenant_id as well.
   */
  const strayNode = async (projectId: string, parent: { id: string; path: string } | null, values: { nodeType: string; code: string; from?: number; to?: number }) => {
    const id = randomUUID();
    const path = `${parent ? `${parent.path}.` : ""}${id.replace(/-/g, "")}`;
    await db.query(
      `insert into location_nodes (id, tenant_id, project_id, parent_id, node_type, code, name, path, sort, from_chainage, to_chainage, side)
       values ($1, $2, $3, $4, $5, $6, 'Stray', $7::ltree, 1, $8, $9, 'both')`,
      [id, otherTenantId, projectId, parent?.id ?? null, values.nodeType, values.code, path, values.from ?? null, values.to ?? null],
    );
    return id;
  };
  const pathOf = async (id: string) => String((await db.query(`select path::text as path from location_nodes where id = $1`, [id])).rows[0].path);

  describe("tenant_id on every location query", () => {
    let projectId: string;
    let pkgId: string;
    beforeAll(async () => {
      projectId = await newRoad("T-RLT", 12000);
      pkgId = (await locations(projectId))[0]!.id;
      const pkg = { id: pkgId, path: await pathOf(pkgId) };
      // Another company's stretch under this package (codes are unique in a project whatever the tenant).
      await strayNode(projectId, pkg, { nodeType: "stretch", code: "STRAY-ST", from: 0, to: 12000 });
    });
    afterAll(async () => {
      await db.query(`delete from location_nodes where project_id = $1 and tenant_id = $2`, [projectId, otherTenantId]);
    });

    it("splits a package as if another company's stretch under it were not there", async () => {
      await pm.post(`/api/v1/projects/${projectId}/locations/${pkgId}/split`).send({ childType: "stretch", lengthM: 6000 }).expect(201);
      const stretches = (await locations(projectId)).filter((l) => l.nodeType === "stretch");
      expect(stretches.map((s) => s.code)).toEqual(["P1-ST1", "P1-ST2"]);
    });

    it("spreads an item only over this company's locations", async () => {
      await importBoq(app, pm, projectId, await buildSampleBoq("road"), { fileName: "road.xlsx" });
      const item = ((await pm.get(`/api/v1/projects/${projectId}/boq`)).body as { id: string; code: string }[]).find((i) => i.code === "B1")!;
      const res = await pm.post(`/api/v1/projects/${projectId}/allocations/distribute`).send({ boqItemId: item.id, parentNodeId: pkgId, nodeType: "stretch", layer: "gsb" }).expect(201);
      expect(res.body.created).toBe(2);
      const stray = await db.query(`select count(*)::int as n from allocations a join location_nodes n on n.id = a.location_node_id where n.tenant_id = $1 and a.project_id = $2`, [otherTenantId, projectId]);
      expect(stray.rows[0].n).toBe(0);
    });

    it("refuses to spread under another company's location", async () => {
      const strayPkg = await strayNode(projectId, null, { nodeType: "package", code: "P9", from: 0, to: 12000 });
      const item = ((await pm.get(`/api/v1/projects/${projectId}/boq`)).body as { id: string; code: string }[]).find((i) => i.code === "B2")!;
      await pm.post(`/api/v1/projects/${projectId}/allocations/distribute`).send({ boqItemId: item.id, parentNodeId: strayPkg, nodeType: "stretch" }).expect(404);
    });

    it("numbers new locations and their codes among this company's rows only", async () => {
      const created = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: pkgId, nodeType: "structure", name: "Culvert", fromChainage: 3850, toChainage: 3850 }).expect(201)).body;
      expect(created.code).toBe("P1-CS1");
      // Two of this company's children (the stretches) come before it; the other company's stretch is not counted.
      expect(created.sort).toBe(3);
    });
  });

  describe("split by length", () => {
    let projectId: string;
    let pkgId: string;
    beforeAll(async () => {
      projectId = await newRoad("T-RLS", 10000);
      pkgId = (await locations(projectId))[0]!.id;
    });

    it("refuses a second split of a package that already has stretches, and adds nothing", async () => {
      await pm.post(`/api/v1/projects/${projectId}/locations/${pkgId}/split`).send({ childType: "stretch", lengthM: 2500 }).expect(201);
      const again = await pm.post(`/api/v1/projects/${projectId}/locations/${pkgId}/split`).send({ childType: "stretch", lengthM: 5000 }).expect(409);
      expect(again.body.message).toBe("Package 1 already has stretches over its chainage. Delete them first to split it again.");
      expect((await locations(projectId)).filter((l) => l.nodeType === "stretch")).toHaveLength(4);
    });

    it("splits a package whose only children are structures at a point", async () => {
      const pkg2 = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "package", name: "Package 2", fromChainage: 10000, toChainage: 14000 }).expect(201)).body;
      await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: pkg2.id, nodeType: "structure", name: "Culvert", fromChainage: 11200, toChainage: 11200 }).expect(201);
      const r = await pm.post(`/api/v1/projects/${projectId}/locations/${pkg2.id}/split`).send({ childType: "stretch", lengthM: 2000 }).expect(201);
      expect(r.body.created).toHaveLength(2);
    });
  });

  describe("a package takes a chainage range, a structure a point", () => {
    let projectId: string;
    beforeAll(async () => {
      projectId = await newRoad("T-RLP");
    });

    it("gives a package added by hand its range and side, like a new project's first package", async () => {
      const pkg = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "package", name: "Package 1", fromChainage: 0, toChainage: 8000 }).expect(201)).body;
      expect([Number(pkg.fromChainage), Number(pkg.toChainage), pkg.side]).toEqual([0, 8000, "both"]);
      await pm.post(`/api/v1/projects/${projectId}/locations/${pkg.id}/split`).send({ childType: "stretch", lengthM: 4000 }).expect(201);
    });

    it("refuses a package given a single point or a range backwards", async () => {
      const point = await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "package", name: "Point", fromChainage: 3000, toChainage: 3000 }).expect(400);
      expect(point.body.message).toBe("End chainage must be greater than start chainage");
      await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "package", name: "Half", fromChainage: 3000 }).expect(400);
    });

    it("keeps a package without chainage, as a schedule import makes it", async () => {
      const pkg = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "package", name: "Package X" }).expect(201)).body;
      expect(pkg).toMatchObject({ fromChainage: null, toChainage: null });
    });

    it("imports a package with its range and a structure at a point from Excel, as the export writes them", async () => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Locations");
      for (const r of [
        ["Code", "Location", "Type", "Parent code", "From chainage", "To chainage"],
        ["P7", "Package 7", "package", null, 20000, 30000],
        ["P7-CS1", "Culvert", "structure", "P7", 21000, 21000],
        ["P7-CS2", "Bridge", "structure", "P7", 22000, 22400],
      ]) ws.addRow(r);
      const { batch, rows } = await dryRunImport(pm, `/projects/${projectId}/imports/location_node`, Buffer.from(await wb.xlsx.writeBuffer()));
      expect(batch.counts).toMatchObject({ create: 2, error: 1 });
      expect(rows.find((r) => r.businessKey === "P7-CS2")!.issues.map((i) => i.message)).toEqual(["A Structure sits at one chainage: give the same start and end."]);
    });

    it("refuses a structure given a range instead of a point", async () => {
      const pkg = (await locations(projectId)).find((l) => l.name === "Package 1")!;
      const res = await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: pkg.id, nodeType: "structure", name: "Bridge", fromChainage: 1000, toChainage: 1200 }).expect(400);
      expect(res.body.message).toBe("A structure sits at one chainage: give the same start and end");
    });
  });

  it("refuses a location code already used in the project, on adding and on renaming", async () => {
    const projectId = await newRoad("T-DUPCODE");
    const url = `/api/v1/projects/${projectId}/locations`;
    await pm.post(url).send({ nodeType: "package", name: "First", code: "DUP" }).expect(201);
    const again = await pm.post(url).send({ nodeType: "package", name: "Second", code: "DUP" }).expect(409);
    expect(again.body.message).toBe('Code "DUP" is already used in this project');
    const other = (await pm.post(url).send({ nodeType: "package", name: "Third", code: "OTHER" }).expect(201)).body as Loc;
    await pm.patch(`${url}/${other.id}`).send({ code: "DUP" }).expect(409);
  });
});
