import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq, buildSampleTowerBoq } from "../src/boq/sample-boq";
import { createTestApp, importBoq, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

describe("project setup: create, locations, BOQ import, allocation", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
  });
  afterAll(async () => {
    await app.close();
  });

  describe("building project", () => {
    let projectId: string;
    let towerId: string;
    let floorId: string;

    it("creates a project with a new customer and makes the creator a member", async () => {
      const res = await pm
        .post("/api/v1/projects")
        .send({ code: "T-BLD", name: "Test Tower", vertical: "building", newCustomerName: "Test Developer", startDate: "2026-01-01", endDate: "2027-01-01" })
        .expect(201);
      projectId = res.body.id;
      const list = await pm.get("/api/v1/projects").expect(200);
      expect(list.body.some((p: { id: string }) => p.id === projectId)).toBe(true);
    });

    it("rejects a duplicate project code and bad dates", async () => {
      await pm.post("/api/v1/projects").send({ code: "T-BLD", name: "Again", vertical: "building" }).expect(409);
      await pm.post("/api/v1/projects").send({ code: "T-X", name: "X", vertical: "building", startDate: "2027-01-01", endDate: "2026-01-01" }).expect(400);
    });

    it("answers 409, not 500, when two requests create the same new code at once", async () => {
      const body = { code: "T-RACE", name: "Race", vertical: "building" };
      const statuses = (await Promise.all([1, 2, 3].map(() => pm.post("/api/v1/projects").send(body)))).map((r) => r.status).sort();
      expect(statuses).toEqual([201, 409, 409]);
    });

    it("does not let a site engineer create projects", async () => {
      await site.post("/api/v1/projects").send({ code: "T-S", name: "S", vertical: "building" }).expect(403);
    });

    it("builds the location tree following the building pack rules", async () => {
      const siteNode = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "site", name: "Main site" }).expect(201)).body;
      await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "floor", name: "Floor at top" }).expect(400);
      await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: siteNode.id, nodeType: "floor", name: "Floor 1" }).expect(400);
      const b = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: siteNode.id, nodeType: "building", name: "Block A" }).expect(201)).body;
      towerId = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: b.id, nodeType: "tower", name: "Tower 1" }).expect(201)).body.id;
      floorId = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: towerId, nodeType: "floor", name: "Floor 1" }).expect(201)).body.id;
    });

    it("duplicates a typical floor with continuing names", async () => {
      await pm.post(`/api/v1/projects/${projectId}/locations/${floorId}/duplicate`).send({ times: 3 }).expect(201);
      const locs = (await pm.get(`/api/v1/projects/${projectId}/locations`).expect(200)).body as { name: string; nodeType: string; parentId: string }[];
      const floors = locs.filter((l) => l.nodeType === "floor" && l.parentId === towerId).map((l) => l.name);
      expect(floors.sort()).toEqual(["Floor 1", "Floor 2", "Floor 3", "Floor 4"]);
    });

    it("continues the code sequence apart from the name sequence when duplicating", async () => {
      // A tower whose first floor is "Floor 0" with code F1: copies are Floor 1, Floor 2 with codes F2, F3, not F1-c.
      const all = (await pm.get(`/api/v1/projects/${projectId}/locations`).expect(200)).body as { id: string; parentId: string }[];
      const buildingId = all.find((l) => l.id === towerId)!.parentId;
      const tower = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: buildingId, nodeType: "tower", name: "Tower 9" }).expect(201)).body;
      const ground = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: tower.id, nodeType: "floor", name: "Floor 0" }).expect(201)).body;
      await pm.post(`/api/v1/projects/${projectId}/locations/${ground.id}/duplicate`).send({ times: 2 }).expect(201);
      const locs = (await pm.get(`/api/v1/projects/${projectId}/locations`).expect(200)).body as { name: string; code: string; parentId: string }[];
      const floors = locs.filter((l) => l.parentId === tower.id).map((l) => [l.name, l.code.slice(tower.code.length)]).sort();
      expect(floors).toEqual([["Floor 0", "-F1"], ["Floor 1", "-F2"], ["Floor 2", "-F3"]]);
    });

    let leafId: string;
    it("imports a messy BOQ through the import engine: upload, dry run, commit", async () => {
      const file = await buildSampleBoq("building");
      const { analysis, checked, batch } = await importBoq(app, pm, projectId, file);
      expect(analysis.headerRow).toBe(3);
      // 17 items; the subtotal row is left out with its reason, and the continued description is part of 1.2.
      expect(checked.counts).toEqual({ create: 17, update: 0, skip: 1, error: 0 });
      expect(batch.counts.create).toBe(17);
      const subtotal = (await pm.get(`/api/v1/imports/batches/${batch.id}/rows?action=skip`).expect(200)).body.rows;
      expect(subtotal.map((r: { rowNumber: number; issues: { message: string }[] }) => [r.rowNumber, r.issues[0]!.message])).toEqual([[12, "Total or tax row"]]);

      // Importing the same file again changes nothing instead of duplicating.
      const again = await importBoq(app, pm, projectId, file);
      expect(again.batch.counts).toEqual({ create: 0, update: 0, skip: 18, error: 0 });

      const boq = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as { code: string; amount: string; isLeaf: boolean; id: string; description: string | null; unit: string | null }[];
      expect(boq).toHaveLength(17);
      const parent = boq.find((i) => i.code === "1.1")!;
      const kids = boq.filter((i) => ["1.1.a", "1.1.b", "1.1.c"].includes(i.code));
      expect(Number(parent.amount)).toBeCloseTo(kids.reduce((s, k) => s + Number(k.amount), 0), 2);
      expect(Number(parent.amount)).toBeCloseTo(1850 * 290 + 420 * 640 + 160 * 1180, 2);
      expect(boq.find((i) => i.code === "1.2")).toMatchObject({ description: "including watering and compaction", unit: "m3" });
      leafId = boq.find((i) => i.code === "2.2")!.id;
    });

    it("rejects a non-Excel upload with a clear message", async () => {
      const r = await pm.post(`/api/v1/projects/${projectId}/imports/boq_item`).attach("file", Buffer.from("not excel"), "boq.xlsx").expect(400);
      expect(r.body.message).toMatch(/cannot be imported/i);
    });

    it("allocates quantities and never exceeds the item quantity", async () => {
      await pm.post(`/api/v1/projects/${projectId}/allocations`).send({ boqItemId: leafId, locationNodeId: floorId, quantity: 1000 }).expect(201);
      const over = await pm.post(`/api/v1/projects/${projectId}/allocations`).send({ boqItemId: leafId, locationNodeId: floorId, quantity: 500 }).expect(409);
      expect(over.body.message).toBe("Only 240 is left to assign for this item");
      const d = await pm.post(`/api/v1/projects/${projectId}/allocations/distribute`).send({ boqItemId: leafId, parentNodeId: towerId, nodeType: "floor" }).expect(201);
      expect(d.body.created).toBe(4);
      // Listed in the order of the location tree, as the assignment drawer shows them.
      const allocs = (await pm.get(`/api/v1/projects/${projectId}/allocations?boqItemId=${leafId}`).expect(200)).body as { locationName: string }[];
      expect(allocs.map((a) => a.locationName)).toEqual(["Floor 1", "Floor 1", "Floor 2", "Floor 3", "Floor 4"]);
      const boq = (await pm.get(`/api/v1/projects/${projectId}/boq`)).body as { id: string; allocatedQuantity: string; quantity: string }[];
      const item = boq.find((i) => i.id === leafId)!;
      expect(Number(item.allocatedQuantity)).toBeCloseTo(Number(item.quantity), 3);
      await pm.patch(`/api/v1/projects/${projectId}/boq/items/${leafId}`).send({ quantity: 100 }).expect(409);
    });

    it("deletes draft items but never confirmed ones, including confirmed sub-items", async () => {
      const base = `/api/v1/projects/${projectId}/boq`;
      const parent = (await pm.post(`${base}/items`).send({ name: "Delete check" }).expect(201)).body as { id: string };
      const child = (await pm.post(`${base}/items`).send({ parentId: parent.id, name: "Confirmed child", unit: "m3", quantity: 10, rate: 100 }).expect(201)).body as { id: string };
      const draft = (await pm.post(`${base}/items`).send({ parentId: parent.id, name: "Draft child", unit: "m3", quantity: 5, rate: 100 }).expect(201)).body as { id: string };
      // Confirmation goes through the approval engine (test/approvals.test.ts); here only its outcome matters.
      const db = new Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
      await db.query(`update boq_items set status = 'confirmed' where id = $1`, [child.id]);
      await db.end();

      const own = await pm.delete(`${base}/items/${child.id}`).expect(409);
      expect(own.body.message).toBe("Confirmed items cannot be deleted. They stay on the contract and are changed through a variation.");
      const viaParent = await pm.delete(`${base}/items/${parent.id}`).expect(409);
      expect(viaParent.body.message).toBe("This item has confirmed sub-items, so it cannot be deleted.");

      await pm.delete(`${base}/items/${draft.id}`).expect(204);
      const boq = (await pm.get(base).expect(200)).body as { id: string }[];
      expect(boq.some((i) => i.id === draft.id)).toBe(false);
      expect(boq.some((i) => i.id === child.id)).toBe(true);
    });

    it("keeps every new endpoint inside the tenant", async () => {
      await other.get(`/api/v1/projects/${projectId}/locations`).expect(404);
      await other.get(`/api/v1/projects/${projectId}/boq`).expect(404);
      await other.get(`/api/v1/projects/${projectId}/allocations`).expect(404);
      await other.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "site", name: "x" }).expect(404);
    });
  });

  describe("road project", () => {
    let projectId: string;
    let pkgId: string;

    it("creates a road project with an alignment and a first package over the full length", async () => {
      const res = await pm.post("/api/v1/projects").send({ code: "T-RD", name: "Test Road", vertical: "road", newCustomerName: "Test Authority", lengthM: 12000 }).expect(201);
      projectId = res.body.id;
      const locs = (await pm.get(`/api/v1/projects/${projectId}/locations`)).body as { id: string; nodeType: string; fromChainage: string; toChainage: string }[];
      expect(locs).toHaveLength(1);
      expect(locs[0]!.nodeType).toBe("package");
      expect(Number(locs[0]!.toChainage)).toBe(12000);
      pkgId = locs[0]!.id;
    });

    it("splits a package into stretches by chainage and rejects ranges outside the parent", async () => {
      const r = await pm.post(`/api/v1/projects/${projectId}/locations/${pkgId}/split`).send({ childType: "stretch", lengthM: 5000 }).expect(201);
      expect(r.body.created).toHaveLength(3);
      const locs = (await pm.get(`/api/v1/projects/${projectId}/locations`)).body as { name: string; nodeType: string; toChainage: string }[];
      expect(locs.filter((l) => l.nodeType === "stretch").map((l) => l.name)).toEqual(["0+000 to 5+000", "5+000 to 10+000", "10+000 to 12+000"]);
      await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: pkgId, nodeType: "stretch", name: "Bad", fromChainage: 11000, toChainage: 13000 }).expect(400);
    });

    it("distributes a layer item over stretches by length", async () => {
      await importBoq(app, pm, projectId, await buildSampleBoq("road"), { fileName: "road.xlsx" });
      const boq = (await pm.get(`/api/v1/projects/${projectId}/boq`)).body as { id: string; code: string }[];
      const gsb = boq.find((i) => i.code === "B1")!;
      await pm.post(`/api/v1/projects/${projectId}/allocations/distribute`).send({ boqItemId: gsb.id, parentNodeId: pkgId, nodeType: "stretch", layer: "gsb" }).expect(201);
      const allocs = (await pm.get(`/api/v1/projects/${projectId}/allocations?boqItemId=${gsb.id}`)).body as { quantity: string; layer: string }[];
      expect(allocs.map((x) => Math.round(Number(x.quantity)))).toEqual([15500, 15500, 6200]);
      expect(allocs.every((x) => x.layer === "gsb")).toBe(true);
    });
  });

  describe("tower-wise .xls BOQ with quantity per location", () => {
    let projectId: string;
    const nodes: Record<string, string> = {};

    it("matches location columns to towers by name and creates allocations on import", async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-TWR", name: "Tower BOQ test", vertical: "building" }).expect(201)).body.id;
      const site = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "site", name: "Site" }).expect(201)).body;
      const bldg = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: site.id, nodeType: "building", name: "Block 1" }).expect(201)).body;
      for (const name of ["Podium", "Tower A", "Tower B"]) {
        nodes[name] = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: bldg.id, nodeType: "tower", name }).expect(201)).body.id;
      }

      const codes = new Map(((await pm.get(`/api/v1/projects/${projectId}/locations`).expect(200)).body as { id: string; code: string }[]).map((n) => [n.id, n.code]));
      const field = (name: string) => `location.${codes.get(nodes[name]!)}`;

      const file = buildSampleTowerBoq();
      const { analysis, checked, batch } = await importBoq(app, pm, projectId, file, { fileName: "tower.xls" });
      expect(analysis.sheet).toBe("BOQ");
      // Location columns are matched to the towers by name; "Tender item No." beats "Sl. No." for the code.
      expect(analysis.mapping).toMatchObject({ code: 1, name: 3, unit: 4, [field("Podium")]: 5, [field("Tower A")]: 6, [field("Tower B")]: 7, quantity: 8, rate: 9 });
      const group = (analysis.fields as { key: string; group?: string }[]).find((f) => f.key === field("Tower A"));
      expect(group?.group).toBe("Quantity per location");
      expect(checked.counts.error).toBe(0);
      const rows = (await pm.get(`/api/v1/imports/batches/${batch.id}/rows?limit=100`).expect(200)).body.rows as { action: string; values: Record<string, unknown>; issues: { message: string }[] }[];
      expect(rows.filter((r) => r.action === "skip").map((r) => r.issues[0]!.message)).toEqual(expect.arrayContaining(["Note", "Priced row without a code (check in Excel)", "Quantity-only row without a code"]));
      // EXV-1.a/b 3+3, EXV-2 2, CON-1.a/b 2+2, CON-2.a/b/b2 3+2+2, CON-3 3
      expect(rows.reduce((n, r) => n + Object.keys(r.values).filter((k) => k.startsWith("location.") && r.values[k] !== null).length, 0)).toBe(22);

      const boq = (await pm.get(`/api/v1/projects/${projectId}/boq`)).body as { id: string; code: string; quantity: string; allocatedQuantity: string }[];
      const item = boq.find((i) => i.code === "EXV-1.a")!;
      expect(Number(item.allocatedQuantity)).toBe(Number(item.quantity));
      const allocs = (await pm.get(`/api/v1/projects/${projectId}/allocations?boqItemId=${item.id}`)).body as { locationName: string; quantity: string }[];
      expect(allocs.map((x) => [x.locationName, Number(x.quantity)]).sort()).toEqual([["Podium", 8300], ["Tower A", 1000], ["Tower B", 1000]]);
      const total = (await pm.get(`/api/v1/projects/${projectId}/allocations`)).body as unknown[];
      expect(total).toHaveLength(22);

      // Re-import changes nothing and never doubles the allocations.
      const again = await importBoq(app, pm, projectId, file, { fileName: "tower.xls" });
      expect(again.batch.counts.create + again.batch.counts.update).toBe(0);
      expect((await pm.get(`/api/v1/projects/${projectId}/allocations?boqItemId=${item.id}`)).body).toHaveLength(3);
    });

    it("offers only this project's locations as quantity columns", async () => {
      const other = (await pm.get("/api/v1/projects")).body.find((x: { code: string }) => x.code === "WFR-01");
      const mine = new Set(((await pm.get(`/api/v1/projects/${projectId}/locations`)).body as { code: string }[]).map((n) => n.code));
      const foreign = ((await pm.get(`/api/v1/projects/${other.id}/locations`)).body as { code: string }[]).find((n) => !mine.has(n.code))!.code;
      const up = await pm.post(`/api/v1/projects/${projectId}/imports/boq_item`).attach("file", buildSampleTowerBoq(), "tower.xls").expect(201);
      const r = await pm
        .post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`)
        .send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: { code: 1, name: 3, unit: 4, quantity: 8, rate: 9, [`location.${foreign}`]: 5 } })
        .expect(400);
      expect(r.body.message).toMatch(/is not a column this file can fill/);
    });
  });
});

