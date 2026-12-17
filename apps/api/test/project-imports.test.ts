import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { type INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import type { DataGap, ProjectImportView, ScheduleDocument } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.module";
import { configureApp } from "../src/main";
import { DB } from "../src/common/db.module";
import { PROJECT_IMPORT_QUEUE_OPTIONS } from "../src/project-imports/project-imports.service";
import { projectForecast } from "../src/schedule/forecast.service";
import { drainJobs, loginAs, siteDay } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

const fixture = (name: string) => JSON.parse(readFileSync(path.join(__dirname, "fixtures", name), "utf8")) as ScheduleDocument;
const mppDoc = fixture("project-from-mpp.json");
const p6Doc = fixture("schedule-p6-handwritten.json");
const roadXml = readFileSync(path.join(__dirname, "../../../docs/guides/files/sample-road-schedule.xml"));
const unique = Date.now().toString(36).toUpperCase();
let codes = 0;
const code = () => `PI-${unique}-${++codes}`;
/** Bytes that read as an MS Project binary file (an OLE compound file named .mpp); the stub converter answers for it. */
let files = 0;
const mpp = () => Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.from(`file ${++files}`)]);
const xer = () => Buffer.from(`ERMHDR\t19.12\t2027-01-04\tProject\tadmin\t${++files}\n%T\tPROJECT\n`);

/**
 * Project import (plan C4, ADR 0026): a project from one schedule file, over child import batches, against a stub
 * schedule converter that answers with the converted sample project.mpp and hand-written P6 documents.
 */
describe("project import", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let server: Server;
  let answer: { status: number; body: unknown } = { status: 200, body: mppDoc };
  const previous = process.env.SCHEDULE_CONVERTER_URL;
  let tenantSettings: { id: string; settings: unknown } | undefined;

  const upload = (agent: Agent, file: Buffer, fileName: string, fields: Record<string, string> = {}) =>
    agent
      .post("/api/v1/project-imports")
      .field({ code: code(), name: "Flora residency", vertical: "building", ...fields })
      .attach("file", file, fileName);
  const get = async (agent: Agent, id: string): Promise<ProjectImportView> => (await agent.get(`/api/v1/project-imports/${id}`).expect(200)).body;
  /** Uploads and runs the conversion job; answers with the import after it. */
  const converted = async (agent: Agent, file: Buffer, fileName: string, fields: Record<string, string> = {}) => {
    const res = await upload(agent, file, fileName, fields).expect(201);
    expect(res.body).toMatchObject({ status: "uploaded", converted: false, preview: null });
    await drainJobs(app);
    return get(agent, res.body.id);
  };
  const committed = async (agent: Agent, id: string) => {
    expect((await agent.post(`/api/v1/project-imports/${id}/commit`).expect(200)).body.status).toBe("committing");
    await drainJobs(app);
    return get(agent, id);
  };
  const count = async (table: string, projectId: string, where = "true") => Number((await db.query(`select count(*)::int as n from ${table} where project_id = $1 and ${where}`, [projectId])).rows[0].n);

  beforeAll(async () => {
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.writeHead(answer.status, { "content-type": "application/json" });
        res.end(JSON.stringify(answer.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.env.SCHEDULE_CONVERTER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // One retry a second after a passing conversion failure, so a test sees both the retry and the last attempt.
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PROJECT_IMPORT_QUEUE_OPTIONS)
      .useValue({ retryLimit: 1, retryDelay: 1, retryBackoff: false })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await configureApp(app);
    await app.init();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    tenantSettings = (await db.query(`select t.id, t.settings from tenants t join memberships m on m.tenant_id = t.id join identities i on i.id = m.identity_id where i.email = 'pm@navkar.demo' limit 1`)).rows[0];
  });

  afterAll(async () => {
    // Commits add the files' calendars to the company's calendars; other test files expect the seeded ones.
    // Their projects go back to the company's schedule calendar, so the company's settings stay consistent.
    if (tenantSettings) {
      await db.query(`update projects set settings = settings - 'scheduleCalendar' where tenant_id = $1 and code like $2`, [tenantSettings.id, `PI-${unique}-%`]);
      await db.query(`update tenants set settings = $2 where id = $1`, [tenantSettings.id, tenantSettings.settings]);
    }
    if (previous === undefined) delete process.env.SCHEDULE_CONVERTER_URL;
    else process.env.SCHEDULE_CONVERTER_URL = previous;
    await db?.end();
    await app?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  let sample: ProjectImportView;
  it("converts the sample project.mpp and previews towers, floors, draft BOQ items, activities, links, calendar and baseline", async () => {
    answer = { status: 200, body: mppDoc };
    sample = await converted(pm, mpp(), "project.mpp", { newCustomerName: `Customer ${unique}` });
    expect(sample).toMatchObject({ status: "previewed", error: null, converted: true, reader: "converted_schedule", needsProject: false, projectKey: "1", fileName: "project.mpp" });
    const p = sample.preview!;
    expect(p.levels.map((l) => l.role)).toEqual(["activity_only", "boq_group", "boq_item", "location", "sub_item"]);
    expect(p.locations.map((l) => l.name)).toEqual(expect.arrayContaining(["Tower A", "Tower B", "Tower C", "Tower D", "Tower E", "Basement", "Ground floor", "Terrace", "LMR"]));
    expect(p.locations[0]).toMatchObject({ name: "Flora residency", nodeType: "site", parentCode: null });
    expect(p.boqItems).toHaveLength(59);
    expect(p.activities).toMatchObject({ count: 166 });
    expect(p.links).toBe(126);
    expect(p.calendar).toEqual({ name: "Standard", workdays: ["mon", "tue", "wed", "thu", "fri"], holidays: [], hoursPerDay: 8, holidaysLeftOut: 0 });
    expect(p.baseline).toEqual({ present: true, name: null });
    expect(p.dates).toEqual({ start: "2026-12-11", finish: "2027-11-05" });
    expect(p.inferred.map((i) => i.key)).toEqual(expect.arrayContaining(["baseline_from_file", "calendar_from_file", "locations_added", "floor_ranges", "dates_from_file"]));
    expect(p.issues.map((i) => i.kind)).toEqual(expect.arrayContaining(["duplicate_name", "possible_typo", "merged_names", "range"]));
  });

  it("changes the preview when the person changes an outline role", async () => {
    const res = await pm.put(`/api/v1/project-imports/${sample.id}/roles`).send({ levels: { "5": "activity_only" }, branches: [{ under: "1.2.17", role: "activity_only" }] }).expect(200);
    const p = (res.body as ProjectImportView).preview!;
    expect(res.body.roles).toEqual({ levels: { "5": "activity_only" }, branches: [{ under: "1.2.17", role: "activity_only" }] });
    expect(p.levels.find((l) => l.level === 5)).toMatchObject({ role: "activity_only", proposed: "sub_item" });
    expect(p.outline.find((n) => n.outlineNumber === "1.2.17")).toMatchObject({ role: "activity_only", roleSource: "branch" });
    expect(p.boqItems.some((b) => b.name === "upto 1.5 m depth")).toBe(false);
    expect(p.boqItems.some((b) => b.name === "SWIMMING POOL")).toBe(false);
    expect(p.boqItems.length).toBeLessThan(59);
    // Back to the proposal for the commit.
    expect((await pm.put(`/api/v1/project-imports/${sample.id}/roles`).send({}).expect(200)).body.preview.boqItems).toHaveLength(59);
  });

  it("commits the sample: the project with its locations, draft BOQ items, activities, links, calendar and baseline 1 from the file", async () => {
    const done = await committed(pm, sample.id);
    sample = done;
    expect(done).toMatchObject({ status: "committed", error: null, result: { failure: null, baseline: { from: "file" }, calendar: { added: true } } });
    const projectId = done.projectId!;
    expect(done.result!.steps.map((s) => [s.entity, s.created, s.errors])).toEqual([
      ["location_node", 22, 0],
      ["boq_item", 59, 0],
      ["activity", 166, 0],
    ]);
    expect(await count("location_nodes", projectId)).toBe(22);
    expect(await count("boq_items", projectId, "rate is null and quantity is null and unit is null")).toBe(59);
    expect(await count("activities", projectId)).toBe(166);
    expect(Number((await db.query(`select count(*)::int as n from activity_dependencies d join activities a on a.id = d.successor_id where a.project_id = $1`, [projectId])).rows[0].n)).toBe(126);
    expect(await count("activities", projectId, "link_location = 'TA' and link_items = '1.1.1.1'")).toBe(1);

    // Baseline 1 holds the file's baseline dates: the root task's baseline finish, not its current one.
    const base = (await db.query(`select b.name, b.active, ba.planned_start::text as start, ba.planned_finish::text as finish from baselines b join baseline_activities ba on ba.baseline_id = b.id join activities a on a.id = ba.activity_id where b.project_id = $1 and a.external_id = '1'`, [projectId])).rows;
    const fileBaseline = mppDoc.projects[0]!.baselines[0]!.activities.find((a) => a.activityId === "1")!;
    expect(base).toEqual([{ name: "Baseline 1", active: true, start: fileBaseline.start!.slice(0, 10), finish: fileBaseline.finish!.slice(0, 10) }]);

    // The calendar of the file is the project's schedule calendar.
    const settings = (await pm.get(`/api/v1/projects/${projectId}/settings`).expect(200)).body.effective;
    const cal = settings.calendars.find((c: { key: string }) => c.key === settings.scheduleCalendar);
    expect(cal).toMatchObject({ name: "Standard", workdays: ["mon", "tue", "wed", "thu", "fri"], holidays: [] });

    // The schedule calculation gives back the file's own dates: on the file's start day, before anything could be
    // recorded, every activity is projected to finish on its finish in the file, and the project on 5 Nov 2027.
    const file = new Map(mppDoc.projects[0]!.activities.map((a) => [a.id, a.finish!.slice(0, 10)]));
    const tenantId = (await db.query(`select tenant_id from projects where id = $1`, [projectId])).rows[0].tenant_id;
    const externalIds = new Map((await db.query(`select id, external_id from activities where project_id = $1`, [projectId])).rows.map((r) => [r.id, r.external_id]));
    const onStart = await projectForecast(app.get(DB), tenantId, projectId, { calendar: cal, dataDate: "2026-12-11" });
    expect(onStart).toMatchObject({ projectedFinish: "2027-11-05", baselineFinish: "2027-11-05", delayDays: 0 });
    expect(onStart.activities.filter((a) => a.projectedFinish !== file.get(externalIds.get(a.id)))).toEqual([]);

    // Data gaps: rates missing blocks bills; the calendar has no holidays.
    const gaps = (await pm.get(`/api/v1/projects/${projectId}/gaps`).expect(200)).body.gaps as DataGap[];
    expect(gaps.find((g) => g.rule === "boq_item_no_rate")).toMatchObject({ severity: "blocking", count: 46 }); // the leaf items: 59 less 2 trades and 11 items with sub-items
    expect(gaps.map((g) => g.rule)).toEqual(expect.arrayContaining(["calendar_no_holidays"]));
    expect(gaps.map((g) => g.rule)).not.toContain("contract_no_customer");
    const bill = await pm.post(`/api/v1/projects/${projectId}/bills`).send({ billDate: siteDay(-1) });
    expect(bill.status, JSON.stringify(bill.body)).toBe(409);
    expect(bill.body.gaps.map((g: DataGap) => g.rule)).toContain("boq_item_no_rate");

    // The import log of the project shows the three steps.
    const log = (await pm.get(`/api/v1/projects/${projectId}/imports`).expect(200)).body as { entity: string; fileName: string }[];
    expect(log.map((b) => b.entity).sort()).toEqual(["activity", "boq_item", "location_node"]);
    expect(log.find((b) => b.entity === "activity")!.fileName).toBe("project.mpp - Activities");
    // The project import shows its steps as the import log does.
    expect(done.batches.map((b) => [b.entity, b.status, b.counts.create])).toEqual([
      ["location_node", "committed", 22],
      ["boq_item", "committed", 59],
      ["activity", "committed", 166],
    ]);
  });

  it("refuses to revert once something else was added to the project, and changes nothing", async () => {
    const projectId = sample.projectId!;
    const root = (await db.query(`select id from location_nodes where project_id = $1 and parent_id is null`, [projectId])).rows[0].id;
    const added = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: root, nodeType: "building", name: "Clubhouse", code: "CLUB" }).expect(201)).body;
    const res = await pm.post(`/api/v1/project-imports/${sample.id}/revert`).expect(409);
    expect(res.body.message).toBe("This import cannot be reverted: Locations were added to the project after the import.");
    expect((await get(pm, sample.id)).status).toBe("committed");
    expect(await count("activities", projectId)).toBe(166);
    expect(await count("baselines", projectId)).toBe(1);
    await pm.delete(`/api/v1/projects/${projectId}/locations/${added.id}`).expect(204);
  });

  it("refuses to revert once a BOQ item it created was edited, names the item, and changes nothing", async () => {
    const projectId = sample.projectId!;
    const item = (await db.query(`select id, code from boq_items where project_id = $1 and code = '1.1.1.1'`, [projectId])).rows[0];
    await pm.patch(`/api/v1/projects/${projectId}/boq/items/${item.id}`).send({ unit: "cum", quantity: 100, rate: 500000 }).expect(200);
    const res = await pm.post(`/api/v1/project-imports/${sample.id}/revert`).expect(409);
    expect(res.body.message).toBe(`This import cannot be reverted: ${item.code} was changed after it.`);
    expect((await get(pm, sample.id)).status).toBe("committed");
    expect(await count("boq_items", projectId)).toBe(59);
    expect(await count("activities", projectId)).toBe(166);
    expect(await count("baselines", projectId)).toBe(1);
    expect((await db.query(`select status from import_batches where parent_import_id = $1 order by created_at`, [sample.id])).rows.map((r) => r.status)).toEqual(["committed", "committed", "committed"]);
    // Back as the import left it: the revert below goes through.
    await pm.patch(`/api/v1/projects/${projectId}/boq/items/${item.id}`).send({ unit: null, quantity: null, rate: null }).expect(200);
  });

  it("checks what was added inside the revert's own transaction: a record being saved holds the revert back, then stops it, and nothing changes", async () => {
    const projectId = sample.projectId!;
    const writer = new Client({ connectionString: process.env.DATABASE_URL });
    await writer.connect();
    try {
      // Someone saves a task on the project while the revert runs: their transaction is still open.
      await writer.query("begin");
      await writer.query(`insert into tasks (tenant_id, project_id, title) select tenant_id, id, 'Saved meanwhile' from projects where id = $1`, [projectId]);
      let settled = false;
      const revert = pm
        .post(`/api/v1/project-imports/${sample.id}/revert`)
        .then((r) => r)
        .finally(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 700));
      // The revert waits for the writer instead of checking past a record it cannot see yet.
      expect(settled).toBe(false);
      await writer.query("commit");
      const res = await revert;
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.message).toBe("This import cannot be reverted: Tasks were added to the project after the import.");
      expect((await get(pm, sample.id)).status).toBe("committed");
      expect((await db.query(`select status from projects where id = $1`, [projectId])).rows[0].status).not.toBe("archived");
      expect(await count("activities", projectId)).toBe(166);
      expect(await count("baselines", projectId)).toBe(1);
      expect((await db.query(`select status from import_batches where parent_import_id = $1 order by created_at`, [sample.id])).rows.map((r) => r.status)).toEqual(["committed", "committed", "committed"]);
    } finally {
      await writer.query("rollback").catch(() => undefined);
      await db.query(`delete from tasks where project_id = $1 and title = 'Saved meanwhile'`, [projectId]);
      await writer.end();
    }
  });

  it("waits for an edit in flight to a record it made, then sees the change and refuses, changing nothing", async () => {
    const projectId = sample.projectId!;
    const item = (await db.query(`select id, code from boq_items where project_id = $1 and code = '1.1.1.1'`, [projectId])).rows[0];
    const writer = new Client({ connectionString: process.env.DATABASE_URL });
    await writer.connect();
    try {
      await writer.query("begin");
      await writer.query(`update boq_items set rate = 500000 where id = $1`, [item.id]);
      let settled = false;
      const revert = pm
        .post(`/api/v1/project-imports/${sample.id}/revert`)
        .then((r) => r)
        .finally(() => (settled = true));
      await new Promise((resolve) => setTimeout(resolve, 700));
      expect(settled).toBe(false);
      await writer.query("commit");
      const res = await revert;
      expect(res.status, JSON.stringify(res.body)).toBe(409);
      expect(res.body.message).toBe(`This import cannot be reverted: ${item.code} was changed after it.`);
      expect((await get(pm, sample.id)).status).toBe("committed");
      expect(await count("boq_items", projectId)).toBe(59);
    } finally {
      await writer.query("rollback").catch(() => undefined);
      await db.query(`update boq_items set rate = null where id = $1`, [item.id]);
      await writer.end();
    }
  });

  it("can still be reverted after the project's customer was set", async () => {
    // A project imported without a customer: setting it (the fix of contract_no_customer) changes the contract the
    // project was created with, not something added beside the import.
    const xml = await committed(pm, (await converted(pm, roadXml, "road.xml")).id);
    expect(xml.status).toBe("committed");
    const projectId = xml.projectId!;
    await pm.put(`/api/v1/projects/${projectId}/customer`).send({ newCustomerName: `Customer ${unique}` }).expect(200);
    expect((await db.query(`select customer_party_id from projects where id = $1`, [projectId])).rows[0].customer_party_id).not.toBeNull();
    const res = await pm.post(`/api/v1/project-imports/${xml.id}/revert`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.status).toBe("reverted");
    expect((await db.query(`select status from projects where id = $1`, [projectId])).rows[0].status).toBe("archived");
  });

  it("reverts the commit: the steps are undone in reverse order and the project is archived with nothing left in it", async () => {
    const projectId = sample.projectId!;
    const res = await pm.post(`/api/v1/project-imports/${sample.id}/revert`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ status: "reverted", revertedBy: { name: "Vikram Shetty" } });
    expect((await db.query(`select status from projects where id = $1`, [projectId])).rows[0].status).toBe("archived");
    for (const table of ["location_nodes", "boq_items", "activities", "baselines"]) expect(await count(table, projectId)).toBe(0);
    expect((await db.query(`select status from import_batches where parent_import_id = $1 order by created_at`, [sample.id])).rows.map((r) => r.status)).toEqual(["reverted", "reverted", "reverted"]);
    await pm.post(`/api/v1/project-imports/${sample.id}/revert`).expect(409);
  });

  it("hides the archived project from the project list and the portfolio, keeps it readable and unchangeable, and its code reserved", async () => {
    const projectId = sample.projectId!;
    const archivedCode = (await db.query(`select code from projects where id = $1`, [projectId])).rows[0].code;
    expect(((await pm.get("/api/v1/projects").expect(200)).body as { id: string }[]).map((p) => p.id)).not.toContain(projectId);
    const portfolio = (await pm.get("/api/v1/portfolio").expect(200)).body as { projects: { id: string }[]; attention: { projectId: string }[] };
    expect(portfolio.projects.map((p) => p.id)).not.toContain(projectId);
    expect(portfolio.attention.map((a) => a.projectId)).not.toContain(projectId);
    // A direct link still opens it, saying it is archived; nothing in it changes.
    expect((await pm.get(`/api/v1/projects/${projectId}`).expect(200)).body).toMatchObject({ id: projectId, status: "archived" });
    const refused = await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: null, nodeType: "building", name: "Clubhouse", code: "CLUB" }).expect(409);
    expect(refused.body.message).toBe("This project is archived, so nothing in it can change.");
    expect(await count("location_nodes", projectId)).toBe(0);
    // Its code stays reserved, for a new project and for a project import alike.
    const again = { code: archivedCode, name: "Again", vertical: "building" };
    expect((await pm.post("/api/v1/projects").send(again).expect(409)).body.message).toBe(`Project code "${archivedCode}" is kept by an archived project`);
    expect((await upload(pm, roadXml, "road.xml", { code: archivedCode }).expect(409)).body.message).toBe(`Project code "${archivedCode}" is kept by an archived project`);
  });

  it("imports a P6 file: Activity IDs as codes, WBS nodes as BOQ items and summary activities, its calendar with the holiday, baseline 1 from the file", async () => {
    answer = { status: 200, body: fixture("p6-sample.json") };
    const imp = await converted(pm, xer(), "p6-sample.xer", { name: "Tower block" });
    expect(imp).toMatchObject({ status: "previewed", projectKey: "4321", preview: { activities: { count: 15, summaries: 4 }, links: 13 } });
    expect(imp.preview!.calendar).toMatchObject({ name: "Six day week", workdays: ["mon", "tue", "wed", "thu", "fri", "sat"], holidays: [{ date: "2027-01-26", name: "Holiday" }] });
    const done = await committed(pm, imp.id);
    expect(done.status, JSON.stringify(done.result?.failure)).toBe("committed");
    const projectId = done.projectId!;
    const acts = (await db.query(`select wbs, source_activity_id from activities where project_id = $1 order by wbs`, [projectId])).rows;
    // 11 activities keyed by Activity ID, under 4 summaries for the WBS nodes that hold them (keyed WBS:<wbs_id>).
    const summaries = acts.filter((a) => a.wbs.startsWith("WBS:"));
    expect(summaries).toHaveLength(4);
    expect(summaries.every((a) => a.source_activity_id === null)).toBe(true);
    const keyed = acts.filter((a) => !a.wbs.startsWith("WBS:"));
    expect(keyed).toHaveLength(11);
    expect(keyed.every((a) => a.wbs === a.source_activity_id)).toBe(true);
    const unparented = (await db.query(`select a.wbs from activities a where a.project_id = $1 and a.parent_id is null and a.wbs not like 'WBS:%'`, [projectId])).rows;
    expect(unparented, "every activity sits under its WBS node").toEqual([]);
    expect(done.result!.baseline).toMatchObject({ from: "file" });
    const settings = (await pm.get(`/api/v1/projects/${projectId}/settings`).expect(200)).body.effective;
    expect(settings.calendars.find((c: { key: string }) => c.key === settings.scheduleCalendar)).toMatchObject({ name: "Six day week", holidays: [{ date: "2027-01-26", name: "Holiday", everyYear: false }] });
  });

  it("asks which project of a file of several to import, and previews the one picked", async () => {
    answer = { status: 200, body: p6Doc };
    const imp = await converted(pm, xer(), "plant.xer");
    expect(imp).toMatchObject({ status: "uploaded", converted: true, needsProject: true, projectKey: null, preview: null });
    expect(imp.fileProjects).toEqual([
      { key: "4711", code: "WTP-1", name: "Water treatment plant", activities: 3 },
      { key: "4712", code: "WTP-2", name: "Pump house", activities: 1 },
    ]);
    expect((await pm.post(`/api/v1/project-imports/${imp.id}/commit`).expect(409)).body.message).toBe("Choose which schedule of the file to import first.");
    await pm.put(`/api/v1/project-imports/${imp.id}/project`).send({ projectKey: "nope" }).expect(400);
    const picked = (await pm.put(`/api/v1/project-imports/${imp.id}/project`).send({ projectKey: "4712" }).expect(200)).body as ProjectImportView;
    expect(picked).toMatchObject({ status: "previewed", needsProject: false, projectKey: "4712", preview: { activities: { count: 1 } } });
    const other = (await pm.put(`/api/v1/project-imports/${imp.id}/project`).send({ projectKey: "4711" }).expect(200)).body as ProjectImportView;
    // 3 activities and the 2 WBS nodes that hold them.
    expect(other.preview!.activities.count).toBe(5);
  });

  it("keeps nothing when a step fails: the project and its earlier steps are removed and the reason is shown", async () => {
    // Two activities with one Activity ID: the activity step refuses them, after locations and BOQ items were saved.
    const doc = structuredClone(p6Doc);
    doc.projects = [doc.projects[0]!];
    doc.projects[0]!.activities[1]!.activityId = "A1000";
    answer = { status: 200, body: doc };
    const imp = await converted(pm, xer(), "broken.xer");
    expect(imp.status).toBe("previewed");
    const failed = await committed(pm, imp.id);
    expect(failed).toMatchObject({ status: "failed", projectId: null, result: { steps: [], baseline: null, failure: { entity: "activity" } } });
    expect(failed.error).toMatch(/could not be imported; nothing was kept/);
    expect(failed.result!.failure!.rows.length).toBeGreaterThan(0);
    expect((await db.query(`select count(*)::int as n from projects where code = $1`, [imp.project.code])).rows[0].n).toBe(0);
    expect((await db.query(`select count(*)::int as n from import_batches where parent_import_id = $1`, [imp.id])).rows[0].n).toBe(0);
    // A failed commit may be tried again.
    expect((await pm.post(`/api/v1/project-imports/${imp.id}/commit`).expect(200)).body.status).toBe("committing");
    await drainJobs(app);
    expect((await get(pm, imp.id)).status).toBe("failed");
  });

  it("keeps project imports in their tenant and to roles that create projects", async () => {
    const other = await loginAs(app, "owner@otherco.demo");
    await other.get(`/api/v1/project-imports/${sample.id}`).expect(404);
    await other.put(`/api/v1/project-imports/${sample.id}/roles`).send({}).expect(404);
    await other.post(`/api/v1/project-imports/${sample.id}/revert`).expect(404);
    expect(((await other.get("/api/v1/project-imports").expect(200)).body as { id: string }[]).map((i) => i.id)).not.toContain(sample.id);
    expect(((await pm.get("/api/v1/project-imports").expect(200)).body as { id: string }[]).map((i) => i.id)).toContain(sample.id);
    const site = await loginAs(app, "site@navkar.demo");
    await site.get("/api/v1/project-imports").expect(403);
    await upload(site, roadXml, "road.xml").expect(403);
    // Someone else of the company sees the import but cannot continue it.
    const admin = await loginAs(app, "admin@navkar.demo");
    expect((await admin.get(`/api/v1/project-imports/${sample.id}`).expect(200)).body.mine).toBe(false);
    await admin.put(`/api/v1/project-imports/${sample.id}/roles`).send({}).expect(403);
  });

  it("refuses a project code already used, and files that are not schedules", async () => {
    const used = (await db.query(`select code from projects where tenant_id = (select tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'pm@navkar.demo' limit 1) and status <> 'archived' limit 1`)).rows[0].code;
    expect((await upload(pm, roadXml, "road.xml", { code: used }).expect(409)).body.message).toBe(`Project code "${used}" is already used`);
    expect((await upload(pm, Buffer.from("a,b\n1,2"), "boq.csv").expect(400)).body.message).toMatch(/This file type is not supported/);
  });

  it("reads MS Project XML without the converter, while other formats wait for it and fail with its message after the last retry", async () => {
    answer = { status: 503, body: { error: "down" } };
    const xml = await converted(pm, roadXml, "road.xml");
    expect(xml).toMatchObject({ status: "previewed", reader: "msproject", error: null });
    // MS Project's project summary task (task 0) is the file itself, not a line of the outline, as in a schedule import.
    expect(xml.preview!.activities.count).toBe(26);
    expect(xml.preview!.outline.map((n) => n.name)).not.toContain("Hosakere Bypass programme");
    expect(new Set(xml.preview!.outline.map((n) => n.outlineNumber)).size).toBe(xml.preview!.outline.length);

    const before = Date.now();
    const waiting = await converted(pm, mpp(), "project.mpp");
    // The wizard says which attempt comes next, of how many, and when (one retry a second later in this test).
    expect(waiting).toMatchObject({ status: "uploaded", converted: false, error: "Schedule conversion is unavailable; upload MS Project XML.", errorKind: "converter_unavailable", retry: { attempt: 2, attempts: 2 } });
    const at = Date.parse(waiting.retry!.at!);
    expect(at).toBeGreaterThan(before);
    expect(at).toBeLessThan(Date.now() + 5000);
    await new Promise((r) => setTimeout(r, 1500));
    await drainJobs(app);
    expect(await get(pm, waiting.id)).toMatchObject({ status: "failed", error: "Schedule conversion is unavailable; upload MS Project XML.", errorKind: "converter_unavailable", retry: null });

    answer = { status: 422, body: { error: "unreadable", message: "The file could not be read: not an MPP file." } };
    expect(await converted(pm, mpp(), "bad.mpp")).toMatchObject({ status: "failed", error: "The file could not be read: not an MPP file.", errorKind: "unreadable", retry: null });
  });

  it("discards an import still waiting for the converter, so another file can be uploaded now", async () => {
    answer = { status: 503, body: { error: "down" } };
    const waiting = await converted(pm, mpp(), "waiting.mpp");
    expect(waiting.retry).not.toBeNull();
    // Only the person who started it discards it.
    const admin = await loginAs(app, "admin@navkar.demo");
    await admin.delete(`/api/v1/project-imports/${waiting.id}`).expect(403);
    await pm.delete(`/api/v1/project-imports/${waiting.id}`).expect(204);
    await pm.get(`/api/v1/project-imports/${waiting.id}`).expect(404);
    expect((await pm.get("/api/v1/project-imports").expect(200)).body.map((i: { id: string }) => i.id)).not.toContain(waiting.id);
    // The retry is cancelled: nothing runs once it is due.
    await new Promise((r) => setTimeout(r, 1500));
    expect((await drainJobs(app)).processed).toBe(0);
    // A converted file is past waiting: it is reviewed, committed or left, not discarded.
    answer = { status: 200, body: mppDoc };
    const ready = await converted(pm, mpp(), "ready.mpp");
    expect((await pm.delete(`/api/v1/project-imports/${ready.id}`).expect(409)).body.message).toBe("Only an import whose file is not read yet can be discarded.");
  });
});

/**
 * The schedule converter stopped: nothing listens at its URL. The import waits with the attempt and its time, then
 * fails saying the converter is not running, as a refused connection is a passing failure, not an unreadable file.
 */
describe("project import with the schedule converter stopped", () => {
  let app: INestApplication;
  let pm: Agent;
  const previous = process.env.SCHEDULE_CONVERTER_URL;

  beforeAll(async () => {
    // A port that was free a moment ago and has nothing listening now.
    const probe = createServer();
    await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
    const port = (probe.address() as AddressInfo).port;
    await new Promise((resolve) => probe.close(resolve));
    process.env.SCHEDULE_CONVERTER_URL = `http://127.0.0.1:${port}`;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PROJECT_IMPORT_QUEUE_OPTIONS)
      .useValue({ retryLimit: 1, retryDelay: 1, retryBackoff: false })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await configureApp(app);
    await app.init();
    pm = await loginAs(app, "pm@navkar.demo");
  });

  afterAll(async () => {
    if (previous === undefined) delete process.env.SCHEDULE_CONVERTER_URL;
    else process.env.SCHEDULE_CONVERTER_URL = previous;
    await app?.close();
  });

  it("retries, then fails with the converter's unavailability, not as an unreadable file", async () => {
    const res = await pm
      .post("/api/v1/project-imports")
      .field({ code: `PI-${unique}-STOP`, name: "Flora residency", vertical: "building" })
      .attach("file", mpp(), "project.mpp")
      .expect(201);
    await drainJobs(app);
    const waiting = (await pm.get(`/api/v1/project-imports/${res.body.id}`).expect(200)).body as ProjectImportView;
    expect(waiting).toMatchObject({ status: "uploaded", errorKind: "converter_unavailable", retry: { attempt: 2, attempts: 2 } });
    await new Promise((r) => setTimeout(r, 1500));
    await drainJobs(app);
    expect((await pm.get(`/api/v1/project-imports/${res.body.id}`).expect(200)).body).toMatchObject({
      status: "failed",
      error: "Schedule conversion is unavailable; upload MS Project XML.",
      errorKind: "converter_unavailable",
      retry: null,
    });
  });
});
