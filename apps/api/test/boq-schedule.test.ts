import ExcelJS from "exceljs";
import { type INestApplication } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addSystemRoles, createTestApp, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const unique = Date.now().toString(36).toUpperCase();
const PERIOD = { start: "2027-01-01", finish: "2027-06-30" };

async function xlsx(rows: (string | number | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Building the schedule from the BOQ on tentative dates (ADR 0046). */
describe("schedule from the BOQ", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let site: Agent;
  let other: Agent;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    // A company of its own, with one admin.
    const tenantId = (await db.query(`insert into tenants (code, name) values ($1, 'Other Builders') returning id`, [`bs-${unique.toLowerCase()}`])).rows[0].id;
    await addSystemRoles(db, tenantId);
    const party = (await db.query(`insert into parties (tenant_id, name, roles) values ($1, 'Other Builders', '{own}') returning id`, [tenantId])).rows[0].id;
    const email = `owner-${unique.toLowerCase()}@bs.test`;
    const identity = (await db.query(`insert into identities (home_tenant_id, email, name, password_hash) values ($1, $2, 'Owner', $3) returning id`, [tenantId, email, await bcrypt.hash("other-pass-1", 4)])).rows[0].id;
    await db.query(`insert into memberships (tenant_id, identity_id, party_id, role) values ($1, $2, $3, 'admin')`, [tenantId, identity, party]);
    other = request.agent(app.getHttpServer());
    await other.post("/api/v1/auth/login").send({ email, password: "other-pass-1" }).expect(200);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  /** A project with two floors and the BOQ 1 > 1.1, 1.2 and 2. */
  async function setup(code: string, dates: object = { startDate: "2027-01-01", endDate: "2027-06-30" }) {
    const id = (await pm.post("/api/v1/projects").send({ code: `${code}-${unique}`, name: "From BOQ", vertical: "building", ...dates }).expect(201)).body.id as string;
    const url = (p: string) => `/api/v1/projects/${id}${p}`;
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Site", code: "S1" }).expect(201)).body.id;
    const block = (await pm.post(url("/locations")).send({ parentId: siteNode, nodeType: "building", name: "Block", code: "BA" }).expect(201)).body.id;
    const tower = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower", code: "T1" }).expect(201)).body.id;
    const nodes: Record<string, string> = {};
    for (const f of ["F1", "F2"]) nodes[f] = (await pm.post(url("/locations")).send({ parentId: tower, nodeType: "floor", name: `Floor ${f}`, code: f }).expect(201)).body.id;
    const items: Record<string, string> = {};
    const add = async (c: string, body: object) => (items[c] = (await pm.post(url("/boq/items")).send({ code: c, ...body }).expect(201)).body.id);
    await add("1", { name: "Concrete" });
    await add("1.1", { parentId: items["1"], name: "Slab", unit: "cum", quantity: 100, rate: 1000 });
    await add("1.2", { parentId: items["1"], name: "Columns", unit: "cum", quantity: 50, rate: 1000 });
    await add("2", { name: "Brickwork", unit: "cum", quantity: 10, rate: 500 });
    const assign = async (item: string, node: string, quantity: number) => (await pm.post(url("/allocations")).send({ boqItemId: items[item], locationNodeId: nodes[node], quantity }).expect(201)).body.id as string;
    const preview = async () => (await pm.get(url("/schedule/from-boq")).expect(200)).body;
    const build = async (body: object = {}) => pm.post(url("/schedule/from-boq")).send({ revision: (await preview()).revision, ...PERIOD, ...body });
    const activities = async () => (await pm.get(url("/activities")).expect(200)).body as { id: string; wbs: string; name: string; parentId: string | null; isSummary: boolean; plannedStart: string; plannedFinish: string; linkCount: number; donePercent: number | null; linkItems: string | null }[];
    const links = async (wbs: string) =>
      (await db.query(`select aa.allocation_id as id from activity_allocations aa join activities a on a.id = aa.activity_id where a.project_id = $1 and a.wbs = $2 order by 1`, [id, wbs])).rows.map((r) => r.id as string);
    const tentative = async () => (await pm.get(url("/schedule/origin")).expect(200)).body.tentative as boolean;
    return { id, url, items, nodes, add, assign, preview, build, activities, links, tentative };
  }

  it("previews without saving, from the project's dates, or none where it has none", async () => {
    const p = await setup("BS1");
    await p.assign("1.1", "F1", 60);
    expect(await p.preview()).toMatchObject({
      blocked: null,
      start: "2027-01-01",
      finish: "2027-06-30",
      problems: [],
      rows: [
        { code: "1", parent: null, depth: 0, isSummary: true, assigned: false },
        { code: "1.1", parent: "1", depth: 1, isSummary: false, assigned: true },
        { code: "1.2", parent: "1", depth: 1, isSummary: false, assigned: false },
        { code: "2", parent: null, depth: 0, isSummary: false, assigned: false },
      ],
    });
    expect(await p.activities()).toEqual([]);
    const undated = await setup("BS1B", {});
    expect(await undated.preview()).toMatchObject({ start: null, finish: null });
  });

  it("creates the BOQ's hierarchy with the overall dates and the ones changed, linked so progress counts", async () => {
    const p = await setup("BS2");
    const slab = await p.assign("1.1", "F1", 100);
    const res = await p.build({ dates: [{ start: "2027-02-01", finish: "2027-02-28", codes: ["1.1", "1.2"] }] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: "committed", counts: { create: 4, update: 0, error: 0 }, fileName: "Schedule from BOQ" });
    const acts = await p.activities();
    expect(acts.map((a) => [a.wbs, a.name, a.isSummary, a.plannedStart, a.plannedFinish, a.linkItems])).toEqual([
      ["1", "Concrete", true, "2027-02-01", "2027-02-28", null],
      ["1.1", "Slab", false, "2027-02-01", "2027-02-28", "1.1"],
      ["1.2", "Columns", false, "2027-02-01", "2027-02-28", "1.2"],
      ["2", "Brickwork", false, "2027-01-01", "2027-06-30", "2"],
    ]);
    expect(acts[1]!.parentId).toBe(acts[0]!.id);
    expect(await p.links("1.1")).toEqual([slab]);
    await db.query(`insert into progress_entries (tenant_id, project_id, allocation_id, quantity, source, work_date) select tenant_id, project_id, id, 25, 'manual', '2026-12-01' from allocations where id = $1`, [slab]);
    expect((await p.activities())[1]).toMatchObject({ linkCount: 1, donePercent: 25 });
  });

  it("links work assigned later, every time, but never adds to links chosen by hand", async () => {
    const p = await setup("BS3");
    expect((await p.build()).status).toBe(200);
    const f1 = await p.assign("1.1", "F1", 40);
    const f2 = await p.assign("1.1", "F2", 40);
    expect(await p.links("1.1")).toEqual([f1, f2].sort());
    expect(await p.links("1.2")).toEqual([]);
    const id = (await p.activities()).find((a) => a.wbs === "1.1")!.id;
    await pm.put(p.url(`/activities/${id}/allocations`)).send({ allocationIds: [f1] }).expect(200);
    await p.assign("1.1", "F2", 5);
    expect(await p.links("1.1")).toEqual([f1]);
  });

  it("leaves links whose weight was set by hand, even when they cover all of the item's work", async () => {
    const p = await setup("BS3B");
    await p.build();
    const f1 = await p.assign("1.1", "F1", 40);
    const id = (await p.activities()).find((a) => a.wbs === "1.1")!.id;
    await pm.put(p.url(`/activities/${id}/allocations`)).send({ allocationIds: [f1], weights: { [f1]: 3 } }).expect(200);
    await p.assign("1.1", "F2", 5);
    expect(await p.links("1.1")).toEqual([f1]);
  });

  it("gives back the links as they were when a later allocation import is reverted", async () => {
    const p = await setup("BS4");
    await p.build();
    const f1 = await p.assign("1.1", "F1", 40);
    const batch = await importThroughEngine(pm, p.url("/imports/allocation"), await xlsx([["Item code", "Location code", "Quantity"], ["1.1", "F2", 10]]));
    expect(await p.links("1.1")).toHaveLength(2);
    await pm.post(`/api/v1/imports/batches/${batch.id}/revert`).expect(200);
    expect(await p.links("1.1")).toEqual([f1]);
  });

  it("is only for a project without activities, also when two people save at once", async () => {
    const p = await setup("BS5");
    const { revision } = await p.preview();
    const both = await Promise.all([1, 2].map(() => pm.post(p.url("/schedule/from-boq")).send({ revision, ...PERIOD })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await p.activities()).toHaveLength(4);
    expect(await p.preview()).toMatchObject({ blocked: "has_activities", rows: [] });
    expect((await pm.post(p.url("/schedule/from-boq")).send({ revision, ...PERIOD })).status).toBe(409);
  });

  it("refuses wrong dates, items that take none, a BOQ changed since the preview, and an empty BOQ", async () => {
    const p = await setup("BS6");
    expect((await p.build({ finish: "2026-12-31" })).status).toBe(400);
    expect((await p.build({ dates: [{ start: "2026-12-01", finish: "2027-02-01", codes: ["2"] }] })).status).toBe(400);
    expect((await p.build({ dates: [{ ...PERIOD, codes: ["1"] }] })).body.message).toMatch(/not an item that takes dates/);
    const { revision } = await p.preview();
    await p.add("3", { name: "Late item" });
    expect((await pm.post(p.url("/schedule/from-boq")).send({ revision, ...PERIOD }).expect(409)).body.message).toMatch(/changed since this preview/);
    expect(await p.activities()).toEqual([]);
    const empty = (await pm.post("/api/v1/projects").send({ code: `BS6E-${unique}`, name: "Empty", vertical: "building" }).expect(201)).body.id;
    expect((await pm.get(`/api/v1/projects/${empty}/schedule/from-boq`).expect(200)).body).toMatchObject({ blocked: "no_items", rows: [] });
    expect((await pm.post(`/api/v1/projects/${empty}/schedule/from-boq`).send({ revision: "none", ...PERIOD })).status).toBe(400);
  });

  it("is tentative until a baseline is frozen or a schedule imported, and reverts from the import log", async () => {
    const p = await setup("BS7");
    expect(await p.tentative()).toBe(false);
    const batch = (await p.build()).body;
    expect(await p.tentative()).toBe(true);
    await pm.post(`/api/v1/imports/batches/${batch.id}/revert`).expect(200);
    expect(await p.activities()).toEqual([]);
    expect(await p.tentative()).toBe(false);

    expect((await p.build()).status).toBe(200);
    await importThroughEngine(pm, p.url("/imports/activity"), await xlsx([["WBS", "Activity", "Start", "Finish"], ["2", "Brickwork", "01-03-2027", "31-03-2027"]]));
    expect(await p.tentative()).toBe(false);
    const brick = (await p.activities()).find((a) => a.wbs === "2")!;
    expect(brick).toMatchObject({ plannedStart: "2027-03-01", linkItems: "2" });
    // Its links still follow the BOQ item after the dates came from a file.
    const a = await p.assign("2", "F1", 4);
    const b = await p.assign("2", "F2", 4);
    expect(await p.links("2")).toEqual([a, b].sort());

    const q = await setup("BS7B");
    await q.assign("1.1", "F1", 100);
    await q.build();
    await pm.post(q.url("/baselines")).send({ name: "First" }).expect(201);
    expect(await q.tentative()).toBe(false);
  });

  it("changes planned dates on the schedule, with the summaries above them, and audits each change", async () => {
    const p = await setup("BS9");
    await p.build();
    const id = Object.fromEntries((await p.activities()).map((a) => [a.wbs, a.id]));
    const patch = (dates: object[]) => pm.patch(p.url("/activities/dates")).send({ dates });
    const spans = async () => Object.fromEntries((await p.activities()).map((a) => [a.wbs, `${a.plannedStart} ${a.plannedFinish}`]));
    // Dates may lie outside the ones the schedule was built with.
    expect((await patch([{ start: "2027-02-01", finish: "2027-08-15", activityIds: [id["1.1"], id["1.2"]] }]).expect(200)).body).toEqual({ updated: 2 });
    expect(await spans()).toEqual({ "1": "2027-02-01 2027-08-15", "1.1": "2027-02-01 2027-08-15", "1.2": "2027-02-01 2027-08-15", "2": "2027-01-01 2027-06-30" });
    const audit = (await db.query(`select before, after from audit_log where entity_type = 'activity' and entity_id = $1 and action = 'update'`, [id["1.1"]])).rows;
    expect(audit).toEqual([{ before: { plannedStart: "2027-01-01", plannedFinish: "2027-06-30" }, after: { plannedStart: "2027-02-01", plannedFinish: "2027-08-15" } }]);
    expect((await patch([{ start: "2027-02-01", finish: "2027-08-15", activityIds: [id["1.1"]] }]).expect(200)).body).toEqual({ updated: 0 });
    expect(await p.tentative()).toBe(true);

    // All or nothing, and never a summary, another project's activity, or dates the wrong way round.
    const before = await spans();
    const q = await setup("BS9B");
    await q.build();
    const foreign = (await q.activities())[1]!.id;
    const good = { start: "2027-03-01", finish: "2027-03-31", activityIds: [id["2"]] };
    await patch([good, { ...good, activityIds: [id["1"]] }]).expect(400);
    await patch([good, { ...good, activityIds: [foreign] }]).expect(404);
    await patch([{ ...good, finish: "2027-02-01" }]).expect(400);
    await patch([good, good]).expect(400);
    expect([403, 404]).toContain((await site.patch(p.url("/activities/dates")).send({ dates: [good] })).status);
    await other.patch(p.url("/activities/dates")).send({ dates: [good] }).expect(404);
    expect(await spans()).toEqual(before);
  });

  it("keeps a frozen baseline's dates when planned dates change", async () => {
    const p = await setup("BS10");
    await p.assign("1.1", "F1", 100);
    await p.build();
    await pm.post(p.url("/baselines")).send({ name: "First" }).expect(201);
    const id = (await p.activities()).find((a) => a.wbs === "2")!.id;
    await pm.patch(p.url("/activities/dates")).send({ dates: [{ start: "2027-04-01", finish: "2027-09-30", activityIds: [id] }] }).expect(200);
    expect((await p.activities()).find((a) => a.wbs === "2")).toMatchObject({ plannedStart: "2027-04-01", baselineStart: "2027-01-01", baselineFinish: "2027-06-30" });
  });

  it("is refused to a role that cannot create schedules, and to another company", async () => {
    const p = await setup("BS8");
    const { revision } = await p.preview();
    expect([403, 404]).toContain((await site.get(p.url("/schedule/from-boq"))).status);
    expect([403, 404]).toContain((await site.post(p.url("/schedule/from-boq")).send({ revision, ...PERIOD })).status);
    await other.get(p.url("/schedule/from-boq")).expect(404);
    await other.get(p.url("/schedule/origin")).expect(404);
    await other.post(p.url("/schedule/from-boq")).send({ revision, ...PERIOD }).expect(404);
    expect(await p.activities()).toEqual([]);
  });
});
