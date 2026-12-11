import { type INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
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
});
