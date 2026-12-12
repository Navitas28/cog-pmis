import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq, buildSampleTowerBoq } from "../src/boq/sample-boq";
import { createTestApp, loginAs } from "./helpers";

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

    let leafId: string;
    it("imports a messy BOQ in three steps: analyse, preview, commit", async () => {
      const file = await buildSampleBoq("building");
      const a = await pm.post(`/api/v1/projects/${projectId}/boq/import/analyse`).attach("file", file, "boq.xlsx").expect(200);
      expect(a.body.headerDetected).toBe(true);
      const opts = { headerRow: String(a.body.headerRow), mapping: JSON.stringify(a.body.mapping) };

      const p = await pm.post(`/api/v1/projects/${projectId}/boq/import/preview`).attach("file", file, "boq.xlsx").field(opts).expect(200);
      expect(p.body.errorCount).toBe(0);
      expect(p.body.newCount).toBe(p.body.items.length);

      const c = await pm.post(`/api/v1/projects/${projectId}/boq/import/commit`).attach("file", file, "boq.xlsx").field(opts).expect(201);
      expect(c.body.created).toBe(p.body.items.length);

      // Importing the same file again updates instead of duplicating.
      const again = await pm.post(`/api/v1/projects/${projectId}/boq/import/commit`).attach("file", file, "boq.xlsx").field(opts).expect(201);
      expect(again.body.created).toBe(0);
      expect(again.body.updated).toBe(p.body.items.length);

      const boq = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as { code: string; amount: string; isLeaf: boolean; id: string }[];
      const parent = boq.find((i) => i.code === "1.1")!;
      const kids = boq.filter((i) => ["1.1.a", "1.1.b", "1.1.c"].includes(i.code));
      expect(Number(parent.amount)).toBeCloseTo(kids.reduce((s, k) => s + Number(k.amount), 0), 2);
      expect(Number(parent.amount)).toBeCloseTo(1850 * 290 + 420 * 640 + 160 * 1180, 2);
      leafId = boq.find((i) => i.code === "2.2")!.id;
    });

    it("rejects a non-Excel upload with a clear message", async () => {
      const r = await pm.post(`/api/v1/projects/${projectId}/boq/import/analyse`).attach("file", Buffer.from("not excel"), "boq.xlsx").expect(400);
      expect(r.body.message).toMatch(/could not be read/i);
    });

    it("allocates quantities and never exceeds the item quantity", async () => {
      await pm.post(`/api/v1/projects/${projectId}/allocations`).send({ boqItemId: leafId, locationNodeId: floorId, quantity: 1000 }).expect(201);
      const over = await pm.post(`/api/v1/projects/${projectId}/allocations`).send({ boqItemId: leafId, locationNodeId: floorId, quantity: 500 }).expect(409);
      expect(over.body.message).toBe("Only 240 is left to assign for this item");
      const d = await pm.post(`/api/v1/projects/${projectId}/allocations/distribute`).send({ boqItemId: leafId, parentNodeId: towerId, nodeType: "floor" }).expect(201);
      expect(d.body.created).toBe(4);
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
      const file = await buildSampleBoq("road");
      const a = await pm.post(`/api/v1/projects/${projectId}/boq/import/analyse`).attach("file", file, "road.xlsx").expect(200);
      const opts = { headerRow: String(a.body.headerRow), mapping: JSON.stringify(a.body.mapping) };
      await pm.post(`/api/v1/projects/${projectId}/boq/import/commit`).attach("file", file, "road.xlsx").field(opts).expect(201);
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

      const file = buildSampleTowerBoq();
      const a = await pm.post(`/api/v1/projects/${projectId}/boq/import/analyse`).attach("file", file, "tower.xls").expect(200);
      expect(a.body.sheet).toBe("BOQ");
      expect(a.body.looksLikeBoq).toBe(true);
      const cols = a.body.locationColumns as { index: number; header: string; suggestedLocationId: string | null }[];
      expect(cols.map((c) => [c.header, c.suggestedLocationId])).toEqual([
        ["PODIUM", nodes.Podium],
        ["TOWER A", nodes["Tower A"]],
        ["TOWER B", nodes["Tower B"]],
      ]);
      const locationColumns = JSON.stringify(Object.fromEntries(cols.map((c) => [String(c.index), c.suggestedLocationId])));
      const fields = { headerRow: String(a.body.headerRow), mapping: JSON.stringify(a.body.mapping), sheet: a.body.sheet, locationColumns };

      const p = await pm.post(`/api/v1/projects/${projectId}/boq/import/preview`).attach("file", file, "tower.xls").field(fields).expect(200);
      expect(p.body.errorCount).toBe(0);
      // EXV-1.a/b 3+3, EXV-2 2, CON-1.a/b 2+2, CON-2.a/b/b2 3+2+2, CON-3 3
      expect(p.body.allocationCount).toBe(22);

      const c = await pm.post(`/api/v1/projects/${projectId}/boq/import/commit`).attach("file", file, "tower.xls").field(fields).expect(201);
      expect(c.body.allocationsCreated).toBe(22);
      const boq = (await pm.get(`/api/v1/projects/${projectId}/boq`)).body as { id: string; code: string; quantity: string; allocatedQuantity: string }[];
      const item = boq.find((i) => i.code === "EXV-1.a")!;
      expect(Number(item.allocatedQuantity)).toBe(Number(item.quantity));
      const allocs = (await pm.get(`/api/v1/projects/${projectId}/allocations?boqItemId=${item.id}`)).body as { locationName: string; quantity: string }[];
      expect(allocs.map((x) => [x.locationName, Number(x.quantity)]).sort()).toEqual([["Podium", 8300], ["Tower A", 1000], ["Tower B", 1000]]);

      // Re-import replaces allocations instead of doubling them.
      const again = await pm.post(`/api/v1/projects/${projectId}/boq/import/commit`).attach("file", file, "tower.xls").field(fields).expect(201);
      expect(again.body.updated).toBe(c.body.created);
      const allocs2 = (await pm.get(`/api/v1/projects/${projectId}/allocations?boqItemId=${item.id}`)).body as unknown[];
      expect(allocs2).toHaveLength(3);
    });

    it("rejects a location from another project in the column mapping", async () => {
      const other = (await pm.get("/api/v1/projects")).body.find((x: { code: string }) => x.code === "WFR-01");
      const foreign = (await pm.get(`/api/v1/projects/${other.id}/locations`)).body[0].id;
      const file = buildSampleTowerBoq();
      const r = await pm
        .post(`/api/v1/projects/${projectId}/boq/import/preview`)
        .attach("file", file, "tower.xls")
        .field({ headerRow: "1", mapping: JSON.stringify({ code: 1, name: 3, unit: 4, quantity: 8, rate: 9, amount: 10 }), locationColumns: JSON.stringify({ "5": foreign }) })
        .expect(400);
      expect(r.body.message).toMatch(/does not belong to this project/);
    });
  });
});

