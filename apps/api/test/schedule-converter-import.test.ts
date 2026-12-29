import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { type INestApplication } from "@nestjs/common";
import type { ScheduleDocument } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, drainJobs, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Activity = { wbs: string; name: string; plannedStart: string | null; plannedFinish: string | null; owner: string | null; predecessors: string[] };

const p6Sample = JSON.parse(readFileSync(path.join(__dirname, "fixtures/p6-sample.json"), "utf8")) as ScheduleDocument;
const fixture = JSON.parse(readFileSync(path.join(__dirname, "fixtures/schedule-p6-handwritten.json"), "utf8")) as ScheduleDocument;
const roadXml = readFileSync(path.join(__dirname, "../../../docs/guides/files/sample-road-schedule.xml"));
const unique = Date.now().toString(36).toUpperCase();
/** A different XER file each time. */
let files = 0;
const xer = () => Buffer.from(`ERMHDR\t19.12\t2027-01-04\tProject\tadmin\t${++files}\n%T\tPROJECT\n`);

/**
 * MPP, XER, P6 XML and MPX schedules into an existing project through the import engine (plan A2, ADR 0025), against
 * a stub schedule converter: Activity IDs as the activities' codes, links by Activity ID with lags in working days,
 * activity codes and UDFs kept with the activity, re-import by Activity ID, one sheet per project of the file, and
 * the converter's failures as messages.
 */
describe("schedule import through the converter", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let projectId: string;
  let server: Server;
  /** What the stub converter answers: one reply after the other, the last one from then on. */
  let replies: { status: number; body: unknown }[] = [{ status: 200, body: fixture }];
  const answer = (...r: { status: number; body: unknown }[]) => {
    replies = r;
    conversions = 0;
  };
  /** Conversions the stub was asked for since the last answer(). */
  let conversions = 0;
  const DOWN = { status: 503, body: { error: "busy", message: "busy" } };
  const OK = { status: 200, body: fixture };
  const previous = process.env.SCHEDULE_CONVERTER_URL;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  /** Uploads a schedule file, which answers at once while the file is read in the background, then runs that job. */
  const upload = async (file: Buffer, name: string) => {
    const up = await pm.post(url("/imports/activity")).attach("file", file, name).expect(201);
    expect(up.body).not.toHaveProperty("sheets");
    expect(up.body.batch).toMatchObject({ status: "uploaded", reading: true, sheet: null });
    await drainJobs(app);
    return (await pm.get(`/api/v1/imports/batches/${up.body.batch.id}`).expect(200)).body as { id: string; status: string; reading: boolean; error: string | null; sheet: string | null };
  };
  /** Uploads and reads a schedule file, and answers the mapping step (of a sheet, when given). */
  const read = async (file: Buffer, name: string, sheet?: string) => {
    const batch = await upload(file, name);
    expect(batch).toMatchObject({ status: "uploaded", reading: false, error: null });
    return (await pm.get(`/api/v1/imports/batches/${batch.id}/analysis`).query(sheet ? { sheet } : {}).expect(200)).body;
  };
  /** Uploads, reads and checks a schedule file with the suggested mapping. */
  const dryRun = async (file: Buffer, name: string) => {
    const a = await read(file, name);
    const res = await pm.post(`/api/v1/imports/batches/${a.batch.id}/dry-run`).send({ sheet: a.sheet, headerRow: a.headerRow, mapping: a.mapping }).expect(200);
    return { id: a.batch.id as string, batch: res.body };
  };
  const byWbs = async () => new Map(((await pm.get(url("/activities")).expect(200)).body as Activity[]).map((a) => [a.wbs, a]));
  const stored = async () =>
    (await db.query(`select wbs, external_id, source_activity_id, source_fields from activities where project_id = $1 and tenant_id = (select tenant_id from projects where id = $1) order by wbs`, [projectId])).rows;

  beforeAll(async () => {
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        conversions++;
        const reply = replies.length > 1 ? replies.shift()! : replies[0]!;
        res.writeHead(reply.status, { "content-type": "application/json" });
        res.end(JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    process.env.SCHEDULE_CONVERTER_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // Two retries without waiting, so a converter that is down fails the reading after three attempts.
    app = await createTestApp({ importQueue: { retryLimit: 2, retryDelay: 0, retryBackoff: false } });
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: `SC-${unique}`, name: "Converted schedules", vertical: "building", startDate: "2027-01-01", endDate: "2027-12-31" }).expect(201)).body.id;
  });

  afterAll(async () => {
    if (previous === undefined) delete process.env.SCHEDULE_CONVERTER_URL;
    else process.env.SCHEDULE_CONVERTER_URL = previous;
    await db?.end();
    await app?.close();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  let firstImport: string;
  it("imports a P6 project picked from a file of two: Activity IDs as codes, links by Activity ID with lags in working days, codes and UDFs kept", async () => {
    answer(OK);
    const up = { body: await read(xer(), "plant.xer") };
    expect(up.body).toMatchObject({ reader: "converted_schedule", sheets: ["WTP-1 Water treatment plant", "WTP-2 Pump house"] });
    const plant = await pm.get(`/api/v1/imports/batches/${up.body.batch.id}/analysis`).query({ sheet: "WTP-1 Water treatment plant" }).expect(200);
    expect(plant.body.headers).toEqual(["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", "Parent", "Concrete grade note", "Planned m3", "Activity ID", "Structure", "Source fields"]);
    expect(plant.body.mapping).toMatchObject({ externalId: 0, wbs: 1, name: 2, plannedStart: 3, plannedFinish: 4, predecessors: 5, owner: 6, parent: 7, sourceActivityId: 10, sourceFields: 12 });
    // Source fields are the reader's own column: matched by itself, never offered to people on the mapping step.
    expect(plant.body.fields.find((f: { key: string }) => f.key === "sourceFields")).toMatchObject({ hidden: true });
    expect(plant.body.fields.find((f: { key: string }) => f.key === "sourceActivityId")).not.toHaveProperty("hidden");

    const dry = await pm.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: plant.body.sheet, headerRow: plant.body.headerRow, mapping: plant.body.mapping }).expect(200);
    // The three activities and the two WBS nodes they sit under, as summaries.
    expect(dry.body.counts).toEqual({ create: 5, update: 0, skip: 0, error: 0 });
    const done = await pm.post(`/api/v1/imports/batches/${up.body.batch.id}/commit`).expect(200);
    expect(done.body.status).toBe("committed");
    firstImport = up.body.batch.id;
    // Converted once, in the reading job: the mapping step, the dry run and the commit read the stored document.
    expect(conversions).toBe(1);

    const acts = await byWbs();
    expect(acts.get("A1000")).toMatchObject({ name: "Clarifier excavation", plannedStart: "2027-01-04", plannedFinish: "2027-01-15", owner: "Civil crew", predecessors: [] });
    // 50 hours on a 10-hour day calendar.
    expect(acts.get("A1010")!.predecessors).toEqual(["A1000SS+5d"]);
    expect(acts.get("A1020")!.predecessors).toEqual(["A1010"]);
    expect(await stored()).toEqual([
      { wbs: "A1000", external_id: "101", source_activity_id: "A1000", source_fields: { codes: { Structure: "CLR" }, udfs: { "Concrete grade note": "RCC", "Planned m3": 120.5 } } },
      { wbs: "A1010", external_id: "102", source_activity_id: "A1010", source_fields: { codes: { Structure: "CLR" }, udfs: {} } },
      { wbs: "A1020", external_id: "103", source_activity_id: "A1020", source_fields: { codes: { Structure: "FLT" }, udfs: {} } },
      // WBS summaries keep the node's WBS code, which the schedule shows for them in place of their key.
      { wbs: "WBS:w1", external_id: null, source_activity_id: null, source_fields: { codes: {}, udfs: {}, wbsCode: "WTP-1" } },
      { wbs: "WBS:w2", external_id: null, source_activity_id: null, source_fields: { codes: {}, udfs: {}, wbsCode: "WTP-1.CIV" } },
    ]);
  });

  it("matches a re-exported file by Activity ID: nothing changes, then a changed code updates the activity and reverts", async () => {
    answer(OK);
    const again = await dryRun(xer(), "plant.xer");
    expect(again.batch.counts).toEqual({ create: 0, update: 0, skip: 5, error: 0 });

    const moved = structuredClone(fixture);
    moved.projects[0]!.activities[1]!.codes = [{ typeId: "t1", valueId: "v2" }];
    answer({ status: 200, body: moved });
    const changed = await dryRun(xer(), "plant.xer");
    expect(changed.batch.counts).toEqual({ create: 0, update: 1, skip: 4, error: 0 });
    await pm.post(`/api/v1/imports/batches/${changed.id}/commit`).expect(200);
    expect((await stored())[1]!.source_fields).toEqual({ codes: { Structure: "FLT" }, udfs: {} });
    await pm.post(`/api/v1/imports/batches/${changed.id}/revert`).expect(200);
    expect((await stored())[1]!.source_fields).toEqual({ codes: { Structure: "CLR" }, udfs: {} });
    expect(firstImport).toBeTruthy();
  });

  it("answers the upload at once and reads the file in the background: the mapping step waits until the file is read", async () => {
    answer(OK);
    const up = await pm.post(url("/imports/activity")).attach("file", xer(), "plant.xer").expect(201);
    expect(up.body.batch).toMatchObject({ status: "uploaded", reading: true, sheet: null, error: null });
    expect(conversions).toBe(0);
    const id = up.body.batch.id as string;
    expect((await pm.get(`/api/v1/imports/batches/${id}/analysis`).expect(409)).body.message).toBe("The file is still being read.");
    expect((await pm.post(`/api/v1/imports/batches/${id}/dry-run`).send({ sheet: "Tasks", headerRow: 0, mapping: { wbs: 1, name: 2 } }).expect(409)).body.message).toBe("The file is still being read.");
    await drainJobs(app);
    expect((await pm.get(`/api/v1/imports/batches/${id}`).expect(200)).body).toMatchObject({ status: "uploaded", reading: false, sheet: "WTP-1 Water treatment plant", error: null });
    expect((await pm.get(`/api/v1/imports/batches/${id}/analysis`).expect(200)).body.sheets).toEqual(["WTP-1 Water treatment plant", "WTP-2 Pump house"]);
  });

  it("tries again while the converter is down, and reads the file once it is back", async () => {
    answer(DOWN, OK);
    const batch = await upload(xer(), "plant.xer");
    expect(batch).toMatchObject({ status: "uploaded", reading: false, error: null, sheet: "WTP-1 Water treatment plant" });
    expect(conversions).toBe(2);
  });

  it("fails the reading with the unavailable message after the last attempt, and at once with the converter's message when it refuses the file", async () => {
    answer(DOWN);
    const down = await upload(xer(), "plant.xer");
    expect(down).toMatchObject({ status: "failed", reading: false, sheet: null, error: "Schedule conversion is unavailable; upload MS Project XML." });
    expect(conversions).toBe(3);
    expect((await pm.get(`/api/v1/imports/batches/${down.id}/analysis`).expect(409)).body.message).toBe("The file could not be read. Upload it again.");

    answer({ status: 422, body: { error: "unreadable", message: "The file could not be read: the TASK table ends early." } });
    expect(await upload(xer(), "plant.xer")).toMatchObject({ status: "failed", error: "The file could not be read: the TASK table ends early." });
    expect(conversions).toBe(1);
    answer({ status: 415, body: { error: "unsupported_format", message: "This file type is not supported." } });
    expect(await upload(xer(), "plant.xer")).toMatchObject({ status: "failed", error: "This file type is not supported." });
    answer({ status: 200, body: { version: 1, source: { format: "xer", fileName: "x" }, projects: [], warnings: [] } });
    expect(await upload(xer(), "plant.xer")).toMatchObject({ status: "failed", error: "Schedule conversion returned an unexpected result." });
    expect(conversions).toBe(1);
  });

  it("matches activity code and UDF columns to fields only by their whole name: Duration Type stays unmapped, Location still links", async () => {
    const clash = structuredClone(fixture);
    const plant = clash.projects[0]!;
    plant.activityCodes[0]!.name = "Duration Type";
    plant.udfDefinitions.push({ id: "u-loc", name: "Location", subject: "activity", dataType: "text" });
    plant.activities[0]!.udfs = [...(plant.activities[0]!.udfs ?? []), { udfId: "u-loc", value: "T1" }];
    answer({ status: 200, body: clash });
    const a = await read(xer(), "plant.xer", "WTP-1 Water treatment plant");
    expect(a.headers).toContain("Duration Type");
    expect(a.mapping).not.toHaveProperty("duration");
    expect(a.mapping.location).toBe(a.headers.indexOf("Location"));
  });

  it("counts the activities of each project of the file for the project picker", async () => {
    answer(OK);
    const a = await read(xer(), "plant.xer");
    expect(a.sheetRows).toEqual({ "WTP-1 Water treatment plant": 3, "WTP-2 Pump house": 1 });
  });

  it("offers the file's calendar when it differs from the project's, and uses it for the project only when asked, audited", async () => {
    const p = (await pm.post("/api/v1/projects").send({ code: `CAL-${unique}`, name: "Calendar choice", vertical: "building", startDate: "2027-01-01", endDate: "2027-12-31" }).expect(201)).body.id as string;
    const calendarOfProject = async () => {
      const s = (await pm.get(`/api/v1/projects/${p}/settings`).expect(200)).body.effective as { scheduleCalendar: string; calendars: { key: string; name: string; workdays: string[]; holidays: { date: string }[] }[] };
      return s.calendars.find((c) => c.key === s.scheduleCalendar)!;
    };
    const before = await calendarOfProject();
    // The company calendar this adds is put back at the end, for the test files after this one.
    const tenantSettings = (await db.query(`select settings from tenants where id = (select tenant_id from projects where id = $1)`, [p])).rows[0].settings;
    const check = async () => {
      answer(OK);
      const up = await pm.post(`/api/v1/projects/${p}/imports/activity`).attach("file", xer(), "plant.xer").expect(201);
      await drainJobs(app);
      const a = (await pm.get(`/api/v1/imports/batches/${up.body.batch.id}/analysis`).query({ sheet: "WTP-1 Water treatment plant" }).expect(200)).body;
      await pm.post(`/api/v1/imports/batches/${a.batch.id}/dry-run`).send({ sheet: a.sheet, headerRow: a.headerRow, mapping: a.mapping }).expect(200);
      return a;
    };

    // The file works Mondays, 10 hours a day, with Republic Day off; the project keeps the company's calendar.
    const first = await check();
    expect(first.calendar).toEqual({
      file: { name: "Site 10 hour day", workdays: ["mon"], hoursPerDay: 10, holidays: 1 },
      project: { name: before.name, workdays: before.workdays, holidays: before.holidays.length },
      canAdopt: true,
    });
    // Off by default: the import leaves the project's calendar alone.
    await pm.post(`/api/v1/imports/batches/${first.batch.id}/commit`).expect(200);
    expect((await calendarOfProject()).key).toBe(before.key);

    // Asked for: the project takes the file's calendar, as a project import does, and the change is audited.
    const second = await check();
    expect(second.calendar).not.toBeNull();
    const done = await pm.post(`/api/v1/imports/batches/${second.batch.id}/commit`).send({ adoptCalendar: true }).expect(200);
    expect(done.body.status).toBe("committed");
    const after = await calendarOfProject();
    expect(after).toMatchObject({ workdays: ["mon"], holidays: [{ date: "2027-01-26" }] });
    const audit = (await db.query(`select after from audit_log where action = 'update_settings' and entity_type = 'project' and entity_id = $1 order by at desc limit 1`, [p])).rows[0];
    expect(audit.after.scheduleCalendar).toBe(after.key);

    // Now the calendars match: nothing to offer.
    expect((await check()).calendar).toBeNull();

    await pm.patch(`/api/v1/projects/${p}/settings`).send({ reset: ["scheduleCalendar"] }).expect(200);
    await db.query(`update tenants set settings = $2 where id = (select tenant_id from projects where id = $1)`, [p, tenantSettings]);
  });

  it("places P6 activities under their WBS nodes as summaries, and matches them by Activity ID when one moves to another WBS node", async () => {
    const tower = (await pm.post("/api/v1/projects").send({ code: `P6-${unique}`, name: "P6 outline", vertical: "building", startDate: "2027-01-01", endDate: "2027-12-31" }).expect(201)).body.id as string;
    const towerUrl = `/api/v1/projects/${tower}/imports/activity`;
    const outline = async () =>
      (
        await db.query(
          `select a.wbs, a.name, a.is_summary, p.wbs as parent, a.planned_start::text as start, a.planned_finish::text as finish
           from activities a left join activities p on p.id = a.parent_id and p.tenant_id = a.tenant_id
           where a.project_id = $1 order by a.sort`,
          [tower],
        )
      ).rows;
    /** Uploads, reads and checks the file; the link columns stay out (no locations or BOQ in this project). */
    const check = async (doc: ScheduleDocument) => {
      answer({ status: 200, body: doc });
      const up = await pm.post(towerUrl).attach("file", xer(), "tower.xer").expect(201);
      await drainJobs(app);
      const a = (await pm.get(`/api/v1/imports/batches/${up.body.batch.id}/analysis`).expect(200)).body;
      const mapping = Object.fromEntries(Object.entries(a.mapping as Record<string, number>).filter(([k]) => k !== "location" && k !== "boqItems"));
      const dry = (await pm.post(`/api/v1/imports/batches/${a.batch.id}/dry-run`).send({ sheet: a.sheet, headerRow: a.headerRow, mapping }).expect(200)).body;
      const rows = (await pm.get(`/api/v1/imports/batches/${a.batch.id}/rows?limit=500`).expect(200)).body.rows as { businessKey: string; action: string; issues: unknown[] }[];
      return { a, dry, rows, id: a.batch.id as string };
    };

    const first = await check(p6Sample);
    expect(first.a.headers.slice(0, 8)).toEqual(["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", "Parent"]);
    expect(first.a.mapping.parent).toBe(7);
    expect(first.dry.counts).toEqual({ create: 15, update: 0, skip: 0, error: 0 });
    await pm.post(`/api/v1/imports/batches/${first.id}/commit`).expect(200);
    expect(await outline()).toEqual([
      { wbs: "WBS:5001", name: "Substructure", is_summary: true, parent: null, start: "2027-01-04", finish: "2027-01-23" },
      { wbs: "A1000", name: "Site handover", is_summary: false, parent: "WBS:5001", start: "2027-01-06", finish: "2027-01-06" },
      { wbs: "WBS:5002", name: "Excavation", is_summary: true, parent: "WBS:5001", start: "2027-01-04", finish: "2027-01-12" },
      { wbs: "A1010", name: "Excavation Tower A", is_summary: false, parent: "WBS:5002", start: "2027-01-04", finish: "2027-01-09" },
      { wbs: "A1020", name: "Excavation Tower B", is_summary: false, parent: "WBS:5002", start: "2027-01-06", finish: "2027-01-12" },
      { wbs: "WBS:5003", name: "Foundations", is_summary: true, parent: "WBS:5001", start: "2027-01-11", finish: "2027-01-23" },
      { wbs: "A1030", name: "PCC Tower A", is_summary: false, parent: "WBS:5003", start: "2027-01-11", finish: "2027-01-13" },
      { wbs: "A1040", name: "Raft Tower A", is_summary: false, parent: "WBS:5003", start: "2027-01-14", finish: "2027-01-22" },
      { wbs: "A1050", name: "Raft Tower B", is_summary: false, parent: "WBS:5003", start: "2027-01-15", finish: "2027-01-23" },
      { wbs: "WBS:5004", name: "Superstructure", is_summary: true, parent: null, start: "2027-01-23", finish: "2027-03-11" },
      { wbs: "A1060", name: "Ground floor slab Tower A", is_summary: false, parent: "WBS:5004", start: "2027-01-23", finish: "2027-02-04" },
      { wbs: "A1070", name: "First floor slab Tower A", is_summary: false, parent: "WBS:5004", start: "2027-02-05", finish: "2027-02-16" },
      { wbs: "A1080", name: "Second floor slab Tower A", is_summary: false, parent: "WBS:5004", start: "2027-02-17", finish: "2027-02-27" },
      { wbs: "A1090", name: "Ground floor slab Tower B", is_summary: false, parent: "WBS:5004", start: "2027-03-01", finish: "2027-03-11" },
      { wbs: "A1100", name: "Structure complete", is_summary: false, parent: "WBS:5004", start: "2027-03-11", finish: "2027-03-11" },
    ]);

    // People see a WBS summary by its WBS code and name, never by its key; activities by their Activity ID.
    const shown = new Map(((await pm.get(`/api/v1/projects/${tower}/activities`).expect(200)).body as { wbs: string; code: string; name: string }[]).map((x) => [x.wbs, x]));
    expect(shown.get("WBS:5001")).toMatchObject({ code: "TWR-01.SUB", name: "Substructure" });
    expect(shown.get("WBS:5003")).toMatchObject({ code: "TWR-01.SUB.FDN", name: "Foundations" });
    expect(shown.get("A1030")).toMatchObject({ code: "A1030" });

    const again = await check(p6Sample);
    expect(again.dry.counts).toEqual({ create: 0, update: 0, skip: 15, error: 0 });

    // A node given a new code in P6 is the same summary (matched by its key): only the code it shows changes.
    const recoded = structuredClone(p6Sample);
    recoded.projects[0]!.wbs.find((n) => n.id === "5003")!.path = "TWR-01.SUB.RAFT";
    const recode = await check(recoded);
    expect(recode.dry.counts).toEqual({ create: 0, update: 1, skip: 14, error: 0 });
    expect(recode.rows.find((r) => r.action === "update")!.businessKey).toBe("WBS:5003");

    // PCC Tower A moves from Foundations to Excavation: the activity updates (no duplicate), the two summaries follow.
    const moved = structuredClone(p6Sample);
    moved.projects[0]!.activities.find((x) => x.activityId === "A1030")!.wbsId = "5002";
    const move = await check(moved);
    expect(move.dry.counts).toEqual({ create: 0, update: 3, skip: 12, error: 0 });
    expect(move.rows.filter((r) => r.action === "update").map((r) => r.businessKey).sort()).toEqual(["A1030", "WBS:5002", "WBS:5003"]);
    await pm.post(`/api/v1/imports/batches/${move.id}/commit`).expect(200);
    const after = await outline();
    expect(after).toHaveLength(15);
    expect(after.find((r) => r.wbs === "A1030")).toMatchObject({ parent: "WBS:5002" });
    expect(after.find((r) => r.wbs === "WBS:5003")).toMatchObject({ start: "2027-01-14", finish: "2027-01-23" });
    expect(after.map((r) => r.wbs).slice(2, 6)).toEqual(["WBS:5002", "A1010", "A1020", "A1030"]);

    await pm.post(`/api/v1/imports/batches/${move.id}/revert`).expect(200);
    expect((await outline()).find((r) => r.wbs === "A1030")).toMatchObject({ parent: "WBS:5003" });
  });

  it("imports the P6 sample into a project without its BOQ items: the BoQ Item UDF is pending linked work, and links once the item has work assigned", async () => {
    const p = (await pm.post("/api/v1/projects").send({ code: `PS-${unique}`, name: "P6 sample", vertical: "building", startDate: "2027-01-01", endDate: "2027-12-31" }).expect(201)).body.id as string;
    const pUrl = (x: string) => `/api/v1/projects/${p}${x}`;
    answer({ status: 200, body: p6Sample });
    const up = await pm.post(pUrl("/imports/activity")).attach("file", xer(), "tower.xer").expect(201);
    await drainJobs(app);
    const a = (await pm.get(`/api/v1/imports/batches/${up.body.batch.id}/analysis`).expect(200)).body;
    // The "BoQ Item" UDF links by its exact header; the suggested mapping is checked as it is.
    expect(a.mapping.boqItems).toBe(a.headers.indexOf("BoQ Item"));
    const dry = (await pm.post(`/api/v1/imports/batches/${a.batch.id}/dry-run`).send({ sheet: a.sheet, headerRow: a.headerRow, mapping: a.mapping }).expect(200)).body;
    expect(dry.counts).toEqual({ create: 15, update: 0, skip: 0, error: 0 });
    expect(dry.warnings).toEqual(expect.arrayContaining(["Row 5: BOQ item 2.1 Earthwork excavation upto 1.5 m is not in the project yet. Activity A1010 keeps it as pending linked work and links to its work once it is added."]));
    await pm.post(`/api/v1/imports/batches/${a.batch.id}/commit`).expect(200);

    type Row = { wbs: string; sourceActivityId: string | null; externalId: string | null; sourceFields: { codes: Record<string, string>; udfs: Record<string, unknown> } | null; linkLocation: string | null; linkItems: string | null; linkCount: number; gaps: string[]; predecessors: string[] };
    const rows = async () => new Map(((await pm.get(pUrl("/activities")).expect(200)).body as Row[]).map((r) => [r.wbs, r]));
    const acts = await rows();
    expect(acts.get("A1010")).toMatchObject({
      sourceActivityId: "A1010",
      externalId: "6001",
      sourceFields: { codes: { Tower: "A" }, udfs: { "BoQ Item": "2.1 Earthwork excavation upto 1.5 m", "Planned Quantity": 1250.5 } },
      linkLocation: null,
      linkItems: "2.1 Earthwork excavation upto 1.5 m",
      linkCount: 0,
      gaps: ["activity_pending_link"],
    });
    expect(acts.get("A1060")!.sourceFields).toEqual({ codes: { Floor: "GF", Tower: "A" }, udfs: {} });

    // The item arrives with work assigned: the activities naming "2.1 ..." link to it by its code.
    const site = (await pm.post(pUrl("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const item = (await pm.post(pUrl("/boq/items")).send({ code: "2.1", name: "Earthwork excavation upto 1.5 m", unit: "cum", quantity: 100, rate: 300 }).expect(201)).body.id;
    await pm.post(pUrl("/allocations")).send({ boqItemId: item, locationNodeId: site, quantity: 100 }).expect(201);
    const after = await rows();
    expect([after.get("A1010")!.linkCount, after.get("A1020")!.linkCount, after.get("A1040")!.linkCount]).toEqual([1, 1, 0]);
    expect(after.get("A1010")!.gaps).toEqual([]);
  });

  it("offers the new formats on the upload screen, and an Excel .xls still reads as Excel", async () => {
    const refused = await pm.post(url("/imports/activity")).attach("file", Buffer.from("not a schedule"), "notes.txt").expect(400);
    expect(refused.body.message).toBe("This file cannot be imported. Upload a .xlsx, .xls, .xml, .mpp, .xer or .mpx file.");
    // The upload screen's file picker and words come from the readers.
    expect((await pm.get("/api/v1/imports/formats/activity").expect(200)).body).toEqual({ extensions: [".xlsx", ".xls", ".xml", ".mpp", ".xer", ".mpx"], names: ["Excel", "MS Project", "Primavera P6", "MPX"], label: "Excel, MS Project, Primavera P6 or MPX" });
    expect((await pm.get("/api/v1/imports/formats/boq_item").expect(200)).body).toEqual({ extensions: [".xlsx", ".xls", ".pdf", ".jpg", ".jpeg", ".png"], names: ["Excel", "PDF", "photo"], label: "Excel, PDF or photo" });
    await pm.get("/api/v1/imports/formats/nothing").expect(404);
  });

  it("keeps MS Project XML on its own reader, with its custom fields kept: the sample road schedule imports again as No change", async () => {
    const road = (await pm.post("/api/v1/projects").send({ code: `SR-${unique}`, name: "Road sample", vertical: "road", startDate: "2026-08-01", endDate: "2027-12-31" }).expect(201)).body.id as string;
    const roadUrl = `/api/v1/projects/${road}/imports/activity`;
    // No locations or BOQ in this project: leave the link columns out.
    const withoutLinks = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).filter(([k]) => k !== "location" && k !== "boqItems"));
    const run = async () => {
      const up = await pm.post(roadUrl).attach("file", roadXml, "sample-road-schedule.xml").expect(201);
      expect(up.body.reader).toBe("msproject");
      const dry = await pm.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: up.body.sheet, headerRow: up.body.headerRow, mapping: withoutLinks(up.body.mapping) }).expect(200);
      return { id: up.body.batch.id as string, counts: dry.body.counts };
    };
    const first = await run();
    expect(first.counts.error).toBe(0);
    await pm.post(`/api/v1/imports/batches/${first.id}/commit`).expect(200);
    const fields = (await db.query(`select source_fields from activities where project_id = $1 and wbs = '2.1'`, [road])).rows[0]!.source_fields;
    expect(fields).toEqual({ codes: {}, udfs: { "BOQ items": "A2, A3", Location: "P1-ST1" } });
    const second = await run();
    expect(second.counts).toEqual({ create: 0, update: 0, skip: first.counts.create, error: 0 });
  });
});
