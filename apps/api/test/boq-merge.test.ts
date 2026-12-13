import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { BoqPairingView, GapRuleKey, ImportBatchView } from "@pmis/shared";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/main";
import { drainJobs, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Item {
  id: string;
  code: string;
  parentId: string | null;
  name: string;
  description: string | null;
  isLeaf: boolean;
  unit: string | null;
  quantity: string | null;
  rate: string | null;
  budgetQuantity: string | null;
  gaps: GapRuleKey[];
}

const mppDoc = JSON.parse(readFileSync(path.join(__dirname, "fixtures", "project-from-mpp.json"), "utf8"));
const unique = Date.now().toString(36).toUpperCase();

/**
 * A BOQ sheet laid out like the customer's contract BOQ that matches project.mpp (Mantri Flora): a code split over two
 * columns ("EXV-" and "1"), lettered sub-items in the second column, quantities per tower, notes and subtotals. Its
 * codes are the contract's, never the schedule's outline numbers.
 */
async function floraBoq(): Promise<Buffer> {
  const rows: (string | number | null)[][] = [
    ["Sl. No.", "Tender item No.", null, "Item Description", "UNIT", "PODIUM", "TOWER A", "TOWER B", "TOWER C", "TOWER D", "TOWER E", "TOTAL QTY", "RATE", "AMOUNT"],
    [null, null, null, "NOTES FOR EARTHWORK EXCAVATION AND FILLING Unless otherwise specified", null, null, null, null, null, null, null, null, null, null],
    ["A", "EXV-", "000", "EXCAVATION", null, null, null, null, null, null, null, null, null, null],
    ["1", "EXV-", "1", "General Excavation by mechanical means (using JCB, Poclains etc.), in all kinds of soils", null, null, null, null, null, null, null, null, null, null],
    [null, null, "a)", "Upto 1.5m depth", "Cum", 8300, 1000, 1000, 1000, 1000, 1000, 13300, 78, 1037400],
    [null, null, "b)", "1.5 m to 3.00 m", "Cum", 8300, 1000, 1000, 1000, 1000, 1000, 13300, 86, 1143800],
    [null, null, "c)", "3.00 m to 4.50 m", "Cum", 4500, 467, 467, 467, 250, 250, 6401, 119, 761719],
    ["2", "EXV-", "2", "General Excavation in Hard rock / boulders (more than 1/2 Cum in size)", null, null, null, null, null, null, null, null, null, null],
    [null, null, "a)", "upto 1.5 m depth", "Cum", null, 167, 167, 167, 150, 150, 801, 1615, 1293615],
    [null, null, "b)", "1.5 m to 3.00 m", "Cum", null, 67, 67, 67, 75, 75, 351, 1744, 612144],
    [null, null, "c)", "3.00 m to 4.50 m", "Cum", null, 8, 8, 8, 8, 8, 40, 1873, 74920],
    ["8", "EXV-", "8", "Carting away surplus excavated earth/Rock, debris", "Cum", null, 8333, 8333, 8333, 2250, 2250, 29499, 26, 766974],
    [null, null, null, "Sub total for Earthwork", null, null, null, null, null, null, null, null, null, 5690572],
    ["B", "CON-", "000", "CONCRETE", null, null, null, null, null, null, null, null, null, null],
    ["15", "CON-", "7", "M25 GRADE CONCRETE", null, null, null, null, null, null, null, null, null, null],
    [null, null, "a)", "Footings and Raft", "Cum", null, 900, 825, 965, 850, 900, 4440, 3577, 15881880],
    ["23", "CON-", "15", "M20 GRADE CONCRETE", null, null, null, null, null, null, null, null, null, null],
    [null, null, "a)", "Bottom slab", "Cum", 80, null, null, null, null, null, 80, 3463, 277040],
    [null, null, "b)", "Walls", "Cum", 55, null, null, null, null, null, 55, 3473, 191015],
    [null, null, "c)", "Top slab", "Cum", 45, null, null, null, null, null, 45, 3463, 155835],
    [null, null, null, "Sub Total for Concrete", null, null, null, null, null, null, null, null, null, 16505770],
  ];
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("BOQ");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * The BOQ Excel merge after a project import (plan C7, shortcut 91): the contract BOQ's rows pair with the draft
 * items the schedule made, by code, then by name, then by hand; paired drafts get unit, quantity and rate, and their
 * gaps clear; a revert brings the drafts back.
 */
describe("BOQ Excel merge into the draft items of a project import", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let server: Server;
  let projectId: string;
  let batchId: string;
  const previous = process.env.SCHEDULE_CONVERTER_URL;
  let tenantSettings: { id: string; settings: unknown } | undefined;
  const boq = async () => (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as Item[];
  const byCode = async () => new Map((await boq()).map((i) => [i.code, i]));
  const pairing = async () => (await pm.get(`/api/v1/imports/batches/${batchId}/boq-pairs`).expect(200)).body as BoqPairingView;

  beforeAll(async () => {
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(mppDoc));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.env.SCHEDULE_CONVERTER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await configureApp(app);
    await app.init();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    tenantSettings = (await db.query(`select t.id, t.settings from tenants t join memberships m on m.tenant_id = t.id join identities i on i.id = m.identity_id where i.email = 'pm@navkar.demo' limit 1`)).rows[0];

    // The project from the sample schedule, as the project import makes it.
    const mpp = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from("merge")]);
    const up = await pm.post("/api/v1/project-imports").field({ code: `MG-${unique}`, name: "Flora residency", vertical: "building" }).attach("file", mpp, "project.mpp").expect(201);
    await drainJobs(app);
    await pm.post(`/api/v1/project-imports/${up.body.id}/commit`).expect(200);
    await drainJobs(app);
    projectId = (await pm.get(`/api/v1/project-imports/${up.body.id}`).expect(200)).body.projectId;
  });

  afterAll(async () => {
    if (tenantSettings) {
      await db.query(`update projects set settings = settings - 'scheduleCalendar' where tenant_id = $1 and code like $2`, [tenantSettings.id, `MG-${unique}%`]);
      await db.query(`update tenants set settings = $2 where id = $1`, [tenantSettings.id, tenantSettings.settings]);
    }
    if (previous === undefined) delete process.env.SCHEDULE_CONVERTER_URL;
    else process.env.SCHEDULE_CONVERTER_URL = previous;
    await db?.end();
    await app?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it("proposes pairs of the file's rows with the draft items, with scores and reasons, and leaves ties to people", async () => {
    const drafts = await byCode();
    expect(drafts.get("1.1.1.1")).toMatchObject({ name: "upto 1.5 m depth", unit: null, quantity: null, rate: null });
    expect(drafts.get("1.1.1.1")!.gaps).toEqual(expect.arrayContaining(["boq_item_no_rate", "boq_item_no_quantity", "boq_item_no_unit"]));

    const up = await pm.post(`/api/v1/projects/${projectId}/imports/boq_item`).attach("file", await floraBoq(), "Mantri Flora BOQ.xlsx").expect(201);
    batchId = up.body.batch.id;
    const dry = await pm.post(`/api/v1/imports/batches/${batchId}/dry-run`).send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: up.body.mapping }).expect(200);
    // Before any pairing every row of the file is a new item: no code is the same.
    expect(dry.body).toMatchObject({ status: "validated", counts: { update: 0, error: 0 } });

    const view = await pairing();
    // Draft items in the order of the BOQ, each followed by its sub-items.
    expect(view.drafts.slice(0, 6).map((x) => x.code)).toEqual(["1.1", "1.1.1", "1.1.1.1", "1.1.1.2", "1.1.1.3", "1.1.2"]);
    const proposed = Object.fromEntries(view.pairs.map((p) => [p.fileKey, [drafts.get(view.drafts.find((x) => x.id === p.draftId)!.code)!.code, p.by]]));
    expect(proposed).toMatchObject({
      "EXV-000": ["1.1", "name"],
      "EXV-1": ["1.1.1", "name"],
      "EXV-1.a": ["1.1.1.1", "name"],
      "EXV-1.b": ["1.1.1.2", "name"],
      "EXV-1.c": ["1.1.1.3", "name"],
      "EXV-2": ["1.1.2", "name"],
      "EXV-2.a": ["1.1.2.1", "name"],
      "CON-000": ["1.2", "name"],
      "CON-7.a": ["1.2.2", "name"],
    });
    const sub = view.pairs.find((p) => p.fileKey === "EXV-2.a")!;
    expect(sub).toMatchObject({ score: 1, confirmed: false, reasons: ["Names match: 4 of 4 words", "Parents paired: EXV-2 with 1.1.2"] });
    // The two "Beams - M20" items tie for the M20 group, and the sump's and the tank's slabs and walls tie: nothing proposed.
    expect(view.ambiguous.map((a) => a.fileKey)).toEqual(["CON-15", "CON-15.a", "CON-15.b", "CON-15.c"]);
    expect(view.unpairedFile).toEqual(expect.arrayContaining(["EXV-8", "CON-7", "CON-15", "CON-15.a"]));
    expect(view.counts).toMatchObject({ code: 0, confirmed: 0, proposed: view.pairs.length });
    expect(view.unpairedDrafts.length).toBe(view.drafts.length - view.pairs.length);
  });

  it("refuses pairs that name a row or item that is not there, or one twice", async () => {
    const view = await pairing();
    const draft = view.drafts[0]!.id;
    await pm.put(`/api/v1/imports/batches/${batchId}/boq-pairs`).send({ pairs: [{ key: "NOPE-1", recordId: draft }] }).expect(400);
    await pm
      .put(`/api/v1/imports/batches/${batchId}/boq-pairs`)
      .send({ pairs: [{ key: "EXV-1", recordId: draft }, { key: "EXV-2", recordId: draft }] })
      .expect(400);
  });

  let checked: ImportBatchView;
  it("applies the confirmed pairs and a pair made by hand to the dry run: paired rows update the drafts", async () => {
    const view = await pairing();
    const sump = (await byCode()).get("1.2.10.1")!;
    const pairs = [...view.pairs.map((p) => ({ key: p.fileKey, recordId: p.draftId })), { key: "CON-15.a", recordId: sump.id }];
    const res = await pm.put(`/api/v1/imports/batches/${batchId}/boq-pairs`).send({ pairs }).expect(200);
    checked = res.body.batch;
    // The two trades have the same names as their drafts: nothing to change.
    expect(checked).toMatchObject({ status: "validated", counts: { update: pairs.length - 2, error: 0 } });
    const after = res.body.pairing as BoqPairingView;
    expect(after.counts).toMatchObject({ confirmed: pairs.length });
    expect(after.pairs.find((p) => p.fileKey === "CON-15.a")).toMatchObject({ draftId: sump.id, by: "manual", confirmed: true });
  });

  it("commits: paired drafts keep their code and name and get unit, quantity, rate and the contract text; their gaps clear", async () => {
    const res = await pm.post(`/api/v1/imports/batches/${batchId}/commit`).expect(200);
    expect(res.body).toMatchObject({ status: "committed" });
    const items = await byCode();
    expect(items.get("1.1.1.1")).toMatchObject({ name: "upto 1.5 m depth", description: "Upto 1.5m depth", unit: "m3", quantity: "13300.0000", rate: "78.00", budgetQuantity: "13300.0000" });
    expect(items.get("1.1.1.1")!.gaps).toEqual([]);
    expect(items.get("1.2.2")).toMatchObject({ name: "Footings and Raft", unit: "m3", quantity: "4440.0000", rate: "3577.00" });
    expect(items.get("1.2.10.1")).toMatchObject({ name: "Bottom slab", quantity: "80.0000", rate: "3463.00" });
    expect(items.get("1.1.1")!.description).toContain("General Excavation by mechanical means");
    // Rows paired with nothing are new items under their own codes; drafts paired with nothing stay drafts with gaps.
    expect(items.get("EXV-8")).toMatchObject({ quantity: "29499.0000", rate: "26.00" });
    expect(items.get("CON-7")).toMatchObject({ isLeaf: false });
    expect(items.get("1.2.2")!.parentId).toBe(items.get("CON-7")!.id);
    expect(items.has("EXV-1.a")).toBe(false);
    expect(items.get("1.1.3.1")!.gaps).toContain("boq_item_no_rate");
    // Activities still name their items by the schedule's codes.
    const linked = (await db.query(`select count(*)::int as n from activities where project_id = $1 and link_items like '%1.1.1%'`, [projectId])).rows[0].n;
    expect(linked).toBeGreaterThan(0);
  });

  it("reverts: the drafts are as the project import made them, and the new items are gone", async () => {
    const res = await pm.post(`/api/v1/imports/batches/${batchId}/revert`).expect(200);
    expect(res.body).toMatchObject({ status: "reverted" });
    const items = await byCode();
    expect(items.get("1.1.1.1")).toMatchObject({ name: "upto 1.5 m depth", description: null, unit: null, quantity: null, rate: null, budgetQuantity: null });
    expect(items.get("1.1.1.1")!.gaps).toEqual(expect.arrayContaining(["boq_item_no_rate"]));
    expect(items.get("1.2.2")!.parentId).toBe(items.get("1.2")!.id);
    expect(items.has("EXV-8")).toBe(false);
    expect(items.has("CON-7")).toBe(false);
    expect(items.size).toBe(59);
    expect((await db.query(`select count(*)::int as n from allocations where project_id = $1`, [projectId])).rows[0].n).toBe(0);
  });
});
