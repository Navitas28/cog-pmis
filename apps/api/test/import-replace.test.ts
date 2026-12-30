import type { INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, drainJobs, dryRunImport, importThroughEngine, importViaEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const unique = Date.now().toString(36).toUpperCase();

async function xlsx(rows: (string | number | null)[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Sheet");
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const HEAD = ["WBS", "Task name", "Start", "Finish", "Predecessors"];
const FIRST = [HEAD, ["1", "Concrete", null, null, null], ["1.1", "Slab", "2027-01-01", "2027-01-31", null], ["1.2", "Columns", "2027-02-01", "2027-02-28", "1.1"], ["2", "Brickwork", "2027-03-01", "2027-03-31", "1.2FS+3d"]];
/** 1.1 is the same, 2 changes, 3 is new, 1.2 is not in the file. */
const SECOND = [HEAD, ["1", "Concrete", null, null, null], ["1.1", "Slab", "2027-01-01", "2027-01-31", null], ["2", "Brick walls", "2027-04-01", "2027-04-30", null], ["3", "Paint", "2027-05-01", "2027-05-31", "2"]];

/** Importing a schedule over one that is there: override or rebase (ADR 0047). */
describe("importing over existing activities", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let site: Agent;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  async function setup(code: string, rows = FIRST) {
    const id = (await pm.post("/api/v1/projects").send({ code: `${code}-${unique}`, name: "Replace", vertical: "building" }).expect(201)).body.id as string;
    const url = (p: string) => `/api/v1/projects/${id}${p}`;
    if (rows.length) await importThroughEngine(pm, url("/imports/activity"), await xlsx(rows), "first.xlsx");
    /** Everything about the schedule but the order of its rows in the database. */
    const state = async () => ({
      activities: (await db.query(`select * from activities where project_id = $1 order by wbs`, [id])).rows,
      dependencies: (await db.query(`select d.* from activity_dependencies d join activities a on a.id = d.successor_id where a.project_id = $1 order by predecessor_id, successor_id`, [id])).rows,
      links: (await db.query(`select l.* from activity_allocations l join activities a on a.id = l.activity_id where a.project_id = $1 order by activity_id, allocation_id`, [id])).rows,
    });
    const names = async () => (await state()).activities.map((a) => `${a.wbs} ${a.name}`);
    const idOf = async (wbs: string) => (await state()).activities.find((a) => a.wbs === wbs)!.id as string;
    const check = async (table: (string | number | null)[][] = SECOND) => {
      const { id: batch } = await dryRunImport(pm, url("/imports/activity"), await xlsx(table), "second.xlsx");
      const comparison = (await pm.get(`/api/v1/imports/batches/${batch}/comparison`).expect(200)).body;
      const commit = (replace: object) => pm.post(`/api/v1/imports/batches/${batch}/commit`).send({ replace: { revision: comparison.revision, ...replace } });
      const revert = () => pm.post(`/api/v1/imports/batches/${batch}/revert`);
      return { batch, comparison, commit, revert };
    };
    return { id, url, state, names, idOf, check };
  }
  const choices = (o: object = {}) => ({ mode: "rebase", missing: { default: "keep", except: [] }, changed: { default: "file", except: [] }, added: { default: "add", except: [] }, ...o });

  it("asks only when there are activities, and says which ones the file does not have", async () => {
    const empty = await (await setup("IR0", [])).check();
    expect(empty.comparison).toMatchObject({ asks: false, existing: 0, missing: [] });
    const p = await setup("IR1");
    const { comparison } = await p.check();
    expect(comparison).toMatchObject({ asks: true, existing: 4, inUse: { count: 0, reasons: [] }, missing: [{ businessKey: "1.2", parentId: null, inUse: null, values: { name: "Columns", plannedStart: "2027-02-01" } }] });
    // A file with an error in a row still has that activity.
    const broken = await p.check([HEAD, ["1.2", "Columns", "not a date", null, null]]);
    expect(broken.comparison.missing.map((m: { businessKey: string }) => m.businessKey)).toEqual(["1", "1.1", "2"]);
  });

  it("override replaces every activity, and a revert brings the old ones back exactly", async () => {
    const p = await setup("IR2");
    const before = await p.state();
    const c = await p.check();
    const res = await c.commit({ mode: "override" });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: "committed", counts: { create: 4, update: 0, skip: 0, error: 0 }, removed: 4 });
    expect(await p.names()).toEqual(["1 Concrete", "1.1 Slab", "2 Brick walls", "3 Paint"]);
    const old = new Set(before.activities.map((a) => a.id));
    expect((await p.state()).activities.some((a) => old.has(a.id))).toBe(false);
    // The rows of the file only, as before.
    expect((await pm.get(`/api/v1/imports/batches/${c.batch}/rows`).expect(200)).body.total).toBe(4);
    await c.revert().expect(200);
    expect(await p.state()).toEqual(before);
  });

  it("rebase follows the choice for each difference, and a revert undoes all of it", async () => {
    const p = await setup("IR3");
    const before = await p.state();
    // Remove what is missing, keep 2 as it was (row 4), leave 3 out (row 5). Row 2, the summary, changes with its activities.
    const strict = await p.check();
    const res = await strict.commit(choices({ missing: { default: "remove", except: [] }, changed: { default: "file", except: [4] }, added: { default: "add", except: [5] } }));
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ removed: 1, counts: { create: 0, update: 1, error: 0 } });
    expect(await p.names()).toEqual(["1 Concrete", "1.1 Slab", "2 Brickwork"]);
    // The summary follows what is left under it.
    expect((await p.state()).activities[0]!.planned_finish).not.toEqual(before.activities[0]!.planned_finish);
    await strict.revert().expect(200);
    expect(await p.state()).toEqual(before);

    // Everything from the file, and the missing one stays.
    const open = await p.check();
    expect((await open.commit(choices()).expect(200)).body).toMatchObject({ removed: 0, counts: { create: 1, update: 1 } });
    expect(await p.names()).toEqual(["1 Concrete", "1.1 Slab", "1.2 Columns", "2 Brick walls", "3 Paint"]);
    await open.revert().expect(200);
    expect(await p.state()).toEqual(before);

    // The same differences the other way round: missing goes, changes and new rows come.
    const all = await p.check();
    expect((await all.commit(choices({ missing: { default: "keep", except: [await p.idOf("1.2")] } })).expect(200)).body).toMatchObject({ removed: 1, counts: { create: 1, update: 2 } });
    expect(await p.names()).toEqual(["1 Concrete", "1.1 Slab", "2 Brick walls", "3 Paint"]);
    await all.revert().expect(200);
    expect(await p.state()).toEqual(before);
  });

  it("never removes an activity in use, nor the summary above it", async () => {
    const p = await setup("IR4");
    await db.query(`update activities set actual_start = '2027-02-02' where id = $1`, [await p.idOf("1.2")]);
    const before = await p.state();
    const c = await p.check([HEAD, ["9", "Handover", "2027-06-01", "2027-06-30", null]]);
    expect(c.comparison).toMatchObject({ inUse: { count: 1, reasons: ["Activity 1.2 has actual dates recorded."] } });
    const refused = await c.commit({ mode: "override" });
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain("Activity 1.2 has actual dates recorded.");
    expect(await p.state()).toEqual(before);
    await c.commit(choices({ missing: { default: "remove", except: [] } })).expect(200);
    expect(await p.names()).toEqual(["1 Concrete", "1.2 Columns", "9 Handover"]);
    await c.revert().expect(200);
    expect(await p.state()).toEqual(before);
  });

  it("saves nothing when the schedule changed since, or the file cannot stand on its own", async () => {
    const p = await setup("IR5");
    const c = await p.check();
    await importThroughEngine(pm, p.url("/imports/activity"), await xlsx([HEAD, ["7", "Added meanwhile", "2027-06-01", "2027-06-30", null]]));
    const late = await c.commit({ mode: "override" });
    expect(late.status).toBe(409);
    expect(late.body.message).toContain("changed since");
    const before = await p.state();
    // Dates only: fine for activities that are there, no names to make new ones from.
    const dates = await p.check([["WBS", "Start", "Finish"], ["1.1", "2027-01-05", "2027-01-31"]]);
    expect((await dates.commit({ mode: "override" })).status).toBe(409);
    expect(await p.state()).toEqual(before);
    // And refused to a role that may not import.
    expect([403, 404]).toContain((await site.post(`/api/v1/imports/batches/${dates.batch}/commit`).send({ replace: { mode: "override", revision: dates.comparison.revision } })).status);
    // Other entities have no such choice, and without one an import only adds and updates.
    await pm.post(`/api/v1/imports/batches/${dates.batch}/commit`).expect(200);
    expect((await p.names()).length).toBe(before.activities.length);
  });

  it("saves nothing when records appeared after a check that had nothing to ask", async () => {
    const p = await setup("IR9", []);
    const c = await p.check();
    await importThroughEngine(pm, p.url("/imports/activity"), await xlsx(FIRST));
    const res = await pm.post(`/api/v1/imports/batches/${c.batch}/commit`).send({ revision: c.comparison.revision });
    expect(res.status).toBe(409);
    expect(res.body.message).toContain("changed since");
    expect((await p.names()).length).toBe(FIRST.length - 1);
  });

  it("saves nothing when the choices would drop a row that was to be added", async () => {
    const p = await setup("IR10");
    const before = await p.state();
    const c = await p.check([[...HEAD, "Parent"], ["P", "Finishes", null, null, null, null], ["N1", "Plaster", "2027-06-01", "2027-06-30", null, "P"]]);
    const fourth = (await pm.get(`/api/v1/imports/batches/${c.batch}/rows`).expect(200)).body.rows.find((r: { businessKey: string }) => r.businessKey === "P").rowNumber;
    const res = await c.commit(choices({ added: { default: "add", except: [fourth] } }));
    expect(res.status).toBe(409);
    expect(res.body.message).toContain("cannot be saved");
    expect(await p.state()).toEqual(before);
  });

  it("follows the choice in a background job, with thousands of records named in it", async () => {
    const p = await setup("IR8", []);
    const rows = (name: string, from: number) => [HEAD, ...Array.from({ length: 1100 }, (_, i) => [`${i + from}`, `${name} ${i + from}`, "2027-01-01", "2027-01-31", null])];
    await importViaEngine(app, pm, `/projects/${p.id}/imports/activity`, await xlsx(rows("Old", 1)));
    const { id: batch } = await importViaEngine(app, pm, `/projects/${p.id}/imports/activity`, await xlsx(rows("New", 101)), { commit: false });
    const { revision, missing } = (await pm.get(`/api/v1/imports/batches/${batch}/comparison`).expect(200)).body;
    expect(missing).toHaveLength(100);
    // Some 4,000 ids are more than the 100 kB a request body holds by default.
    const except = Array.from({ length: 4000 }, (_, i) => missing[i % 40].id);
    const res = await pm.post(`/api/v1/imports/batches/${batch}/commit`).send({ replace: { revision, ...choices({ missing: { default: "remove", except }, changed: { default: "saved", except: [2] } }) } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe("committing");
    await drainJobs(app);
    expect((await pm.get(`/api/v1/imports/batches/${batch}`).expect(200)).body).toMatchObject({ status: "committed", removed: 60, counts: { create: 100, update: 1, skip: 999 } });
    expect((await p.state()).activities).toHaveLength(1140);
  }, 60_000);

  it("refuses to revert when a removed activity's code is taken again", async () => {
    const p = await setup("IR6");
    const c = await p.check();
    await c.commit(choices({ missing: { default: "remove", except: [] } })).expect(200);
    await importThroughEngine(pm, p.url("/imports/activity"), await xlsx([HEAD, ["1.2", "Another", "2027-06-01", "2027-06-30", null]]));
    const res = await c.revert();
    expect(res.status).toBe(409);
    expect(res.body.message).toContain("1.2 was added again");
  });

  it("replaces a schedule built from the BOQ with its links, and gives both back", async () => {
    const p = await setup("IR7", []);
    const siteNode = (await pm.post(p.url("/locations")).send({ nodeType: "site", name: "Site", code: "S1" }).expect(201)).body.id;
    const item = (await pm.post(p.url("/boq/items")).send({ code: "1", name: "Slab", unit: "cum", quantity: 100, rate: 1000 }).expect(201)).body.id;
    await pm.post(p.url("/allocations")).send({ boqItemId: item, locationNodeId: siteNode, quantity: 100 }).expect(201);
    const preview = (await pm.get(p.url("/schedule/from-boq")).expect(200)).body;
    await pm.post(p.url("/schedule/from-boq")).send({ revision: preview.revision, start: "2027-01-01", finish: "2027-06-30" }).expect(200);
    const before = await p.state();
    expect(before.links).toHaveLength(1);
    const c = await p.check();
    await c.commit({ mode: "override" }).expect(200);
    expect((await pm.get(p.url("/schedule/origin")).expect(200)).body.tentative).toBe(false);
    await c.revert().expect(200);
    expect(await p.state()).toEqual(before);
    expect((await pm.get(p.url("/schedule/origin")).expect(200)).body.tentative).toBe(true);
  });
});
