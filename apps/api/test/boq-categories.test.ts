import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, dryRunImport, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Item {
  id: string;
  code: string;
  category: string | null;
  doneQuantity: string;
}

const binary = (req: ReturnType<Agent["get"]>) =>
  req.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });

async function workbook(rows: (string | number | null)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOQ");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * BOQ item categories (domain model 9.2): a fixed list per vertical pack, the keys of its stage lists. Set on create,
 * edit and import, exported for round trips, and changed on an item with progress recorded by stage only when a
 * person confirms it (domain model 12.3).
 */
describe("BOQ item categories", () => {
  let app: INestApplication;
  let pm: Agent;
  let building: string;
  let road: string;
  let site: string;
  const today = new Date().toISOString().slice(0, 10);
  const url = (p: string, project = building) => `/api/v1/projects/${project}${p}`;
  const items = async (project = building) => (await pm.get(url("/boq", project)).expect(200)).body as Item[];
  const item = async (code: string, project = building) => (await items(project)).find((i) => i.code === code)!;
  const add = (body: object, project = building) => pm.post(url("/boq/items", project)).send(body);

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    building = (await pm.post("/api/v1/projects").send({ code: "T-CAT", name: "Category Tower", vertical: "building", startDate: "2026-01-01", endDate: "2026-12-31" }).expect(201)).body.id;
    road = (await pm.post("/api/v1/projects").send({ code: "R-CAT", name: "Category Road", vertical: "road", startDate: "2026-01-01", endDate: "2026-12-31" }).expect(201)).body.id;
    site = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
  });
  afterAll(async () => {
    await app.close();
  });

  it("takes a category of the project's vertical pack on create and edit, and refuses any other", async () => {
    expect((await add({ code: "C1", name: "RCC footings", unit: "m3", quantity: 10, rate: 100, category: "structure" }).expect(201)).body.category).toBe("structure");
    expect((await add({ code: "C2", name: "Blockwork", category: " Masonry " }).expect(201)).body.category).toBe("masonry");
    const wrong = await add({ code: "C3", name: "Excavation", category: "earthwork" }).expect(400);
    expect(wrong.body.message).toBe('"earthwork" is not a category of this project. Use one of structure (Structure), masonry (Masonry), finishes (Finishes), or null for none.');
    const c1 = await item("C1");
    expect((await pm.patch(url(`/boq/items/${c1.id}`)).send({ category: "finishes" }).expect(200)).body.category).toBe("finishes");
    expect((await pm.patch(url(`/boq/items/${c1.id}`)).send({ category: null }).expect(200)).body.category).toBeNull();
    await pm.patch(url(`/boq/items/${c1.id}`)).send({ category: "Slab" }).expect(400);
    expect((await item("C1")).category).toBeNull();
    // Roads have no stage lists of their own yet, so no categories.
    expect((await add({ name: "GSB", category: "structure" }, road).expect(400)).body.message).toBe("This project has no categories, so leave the category empty.");
    expect((await add({ name: "GSB", category: null }, road).expect(201)).body.category).toBeNull();
  });

  it("gives a sub-item the category of the item it goes under unless another is given", async () => {
    const parent = (await add({ code: "P1", name: "Concrete works", category: "structure" }).expect(201)).body as Item;
    expect((await add({ parentId: parent.id, name: "RCC columns", unit: "m3", quantity: 5, rate: 10 }).expect(201)).body.category).toBe("structure");
    expect((await add({ parentId: parent.id, name: "PCC", category: null }).expect(201)).body.category).toBeNull();
    expect((await add({ parentId: parent.id, name: "Plaster", category: "finishes" }).expect(201)).body.category).toBe("finishes");
    // The group keeps its category: it is what further sub-items start with.
    expect((await item("P1")).category).toBe("structure");
  });

  it("asks for confirmation before changing the category of an item with progress recorded by stage, and keeps that progress", async () => {
    const slab = (await add({ code: "S1", name: "RCC slab", unit: "m3", quantity: 100, rate: 10, category: "structure" }).expect(201)).body as Item;
    const alloc = (await pm.post(url("/allocations")).send({ boqItemId: slab.id, locationNodeId: site, quantity: 100 }).expect(201)).body.id as string;
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: alloc, stage: "shuttering" }] }).expect(201);

    const refused = await pm.patch(url(`/boq/items/${slab.id}`)).send({ category: "masonry" }).expect(409);
    expect(refused.body).toMatchObject({
      code: "category_change_with_staged_progress",
      stagedUpdates: 1,
      message: "S1 has 1 progress update recorded by stage. They stay as recorded, with their quantities; later updates use the stages of the new category. Confirm to change it.",
    });
    expect((await item("S1")).category).toBe("structure");
    // Setting the category it already has asks for nothing.
    await pm.patch(url(`/boq/items/${slab.id}`)).send({ category: "structure" }).expect(200);

    expect((await pm.patch(url(`/boq/items/${slab.id}`)).send({ category: "masonry", confirmStageChange: true }).expect(200)).body.category).toBe("masonry");
    // Progress values are never overwritten: the shuttering entry stays at 20, and the next update uses masonry's stages.
    expect(Number((await item("S1")).doneQuantity)).toBe(20);
    const next = await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: alloc, stage: "blockwork" }] }).expect(201);
    expect(Number(next.body.entries[0].quantity)).toBe(40);
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: alloc, stage: "slab_cast" }] }).expect(400);

    // Progress recorded as a quantity has no stage, so it asks for nothing.
    const beam = (await add({ code: "S2", name: "RCC beam", unit: "m3", quantity: 10, rate: 10, category: "structure" }).expect(201)).body as Item;
    const beamAlloc = (await pm.post(url("/allocations")).send({ boqItemId: beam.id, locationNodeId: site, quantity: 10 }).expect(201)).body.id as string;
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: beamAlloc, quantity: 3 }] }).expect(201);
    await pm.patch(url(`/boq/items/${beam.id}`)).send({ category: "finishes" }).expect(200);
  });

  describe("import and export", () => {
    let project: string;
    const imports = () => `/api/v1/projects/${project}/imports/boq_item`;

    beforeAll(async () => {
      project = (await pm.post("/api/v1/projects").send({ code: "T-CAT-X", name: "Category Import", vertical: "building", startDate: "2026-01-01", endDate: "2026-12-31" }).expect(201)).body.id;
    });

    it("reads the category column by label or key in any case, refuses unknown values with the allowed ones and notes items left without", async () => {
      const file = await workbook([
        ["Item No.", "Description", "Trade", "Unit", "Qty", "Rate"],
        ["1", "Building works", null, null, null, null],
        ["1.1", "RCC M25 in footings, columns, beams and slabs", "Structure", "m3", 100, 7700],
        ["1.2", "AAC blockwork", "MASONRY", "m3", 50, 6100],
        ["1.3", "Emulsion paint", "finishes", "m2", 400, 165],
        ["1.4", "Excavation", null, "m3", 900, 285],
        ["1.5", "Backfilling", null, "m3", 300, 190],
        ["1.6", "Waterproofing", "Waterproofing", "m2", 200, 450],
      ]);
      const { id, batch, rows } = await dryRunImport(pm, imports(), file, "boq.xlsx");
      expect(rows.find((r) => r.businessKey === "1.6")).toMatchObject({ action: "error", issues: [{ field: "category", column: 2, message: 'Category must be one of Structure, Masonry, Finishes, not "Waterproofing"' }] });
      expect(rows.find((r) => r.businessKey === "1.1")!.values.category).toBe("structure");
      // One note for the file: the group (1) is not counted, the row with an error is not imported.
      expect(batch.warnings).toEqual(["2 BOQ items have no category, so their progress uses Started / Completed. Set it in a Category column (Structure, Masonry, Finishes) or on the BOQ screen."]);
      const done = await pm.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
      expect(done.body.status).toBe("committed");
      const saved = Object.fromEntries((await items(project)).map((i) => [i.code, i.category]));
      expect(saved).toEqual({ "1": null, "1.1": "structure", "1.2": "masonry", "1.3": "finishes", "1.4": null, "1.5": null });
    });

    it("exports categories by label, so the exported file imports back without a change", async () => {
      const exported = (await binary(pm.get(url("/boq/export", project))).expect(200)).body as Buffer;
      const { batch, rows } = await dryRunImport(pm, imports(), exported, "export.xlsx");
      expect(rows.map((r) => r.action)).toEqual(rows.map(() => "skip"));
      expect(batch.counts).toMatchObject({ create: 0, update: 0, error: 0 });
    });

    it("keeps the saved category where the cell is empty, and gives no note when every item has one", async () => {
      const file = await workbook([
        ["Item No.", "Description", "Category", "Unit", "Qty", "Rate"],
        ["1.1", "RCC M25 in footings, columns, beams and slabs", null, "m3", 100, 7700],
        ["1.4", "Excavation", "structure", "m3", 900, 285],
      ]);
      const { batch, rows } = await dryRunImport(pm, imports(), file, "boq.xlsx");
      expect(rows.find((r) => r.businessKey === "1.1")!.action).toBe("skip");
      expect(rows.find((r) => r.businessKey === "1.4")).toMatchObject({ action: "update", values: { category: "structure" }, before: { category: null } });
      expect(batch.warnings).toEqual([]);
    });

    it("refuses a file that changes the category of an item with progress recorded by stage", async () => {
      const node = (await pm.post(url("/locations", project)).send({ nodeType: "site", name: "Site" }).expect(201)).body.id as string;
      const rcc = await item("1.1", project);
      const alloc = (await pm.post(url("/allocations", project)).send({ boqItemId: rcc.id, locationNodeId: node, quantity: 100 }).expect(201)).body.id as string;
      await pm.post(url("/progress-entries", project)).send({ mode: "allocations", workDate: today, entries: [{ allocationId: alloc, stage: "reinforcement" }] }).expect(201);
      const file = await workbook([
        ["Item No.", "Description", "Category", "Unit", "Qty", "Rate"],
        ["1.1", "RCC M25 in footings, columns, beams and slabs", "Masonry", "m3", 100, 7700],
        ["1.5", "Backfilling", "Structure", "m3", 300, 190],
      ]);
      const { rows } = await dryRunImport(pm, imports(), file, "boq.xlsx");
      expect(rows.find((r) => r.businessKey === "1.1")).toMatchObject({
        action: "error",
        issues: [{ field: "category", column: 2, message: "1.1 has 1 progress update recorded by stage, so its category is not changed by a file. Change it on the BOQ screen, which asks you to confirm it." }],
      });
      expect(rows.find((r) => r.businessKey === "1.5")!.action).toBe("update");
      // The same category again is no change, so the row is fine.
      await importThroughEngine(
        pm,
        imports(),
        await workbook([
          ["Item No.", "Description", "Category", "Unit", "Qty", "Rate"],
          ["1.1", "RCC M25 in footings, columns, beams and slabs", "structure", "m3", 100, 7700],
        ]),
      );
    });
  });
});
