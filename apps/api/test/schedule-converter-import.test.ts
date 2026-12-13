import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { type INestApplication } from "@nestjs/common";
import type { ScheduleDocument } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, dryRunImport, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
type Activity = { wbs: string; name: string; plannedStart: string | null; plannedFinish: string | null; owner: string | null; predecessors: string[] };

const fixture = JSON.parse(readFileSync(path.join(__dirname, "fixtures/schedule-p6-handwritten.json"), "utf8")) as ScheduleDocument;
const roadXml = readFileSync(path.join(__dirname, "../../../docs/samples/sample-road-schedule.xml"));
const unique = Date.now().toString(36).toUpperCase();
/** A different XER file each time, so the reader's cache of converted files does not answer. */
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
  /** What the stub converter answers next. */
  let answer: { status: number; body: unknown } = { status: 200, body: fixture };
  const previous = process.env.SCHEDULE_CONVERTER_URL;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const byWbs = async () => new Map(((await pm.get(url("/activities")).expect(200)).body as Activity[]).map((a) => [a.wbs, a]));
  const stored = async () =>
    (await db.query(`select wbs, external_id, source_activity_id, source_fields from activities where project_id = $1 and tenant_id = (select tenant_id from projects where id = $1) order by wbs`, [projectId])).rows;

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
    app = await createTestApp();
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
    answer = { status: 200, body: fixture };
    const up = await pm.post(url("/imports/activity")).attach("file", xer(), "plant.xer").expect(201);
    expect(up.body).toMatchObject({ reader: "converted_schedule", sheets: ["WTP-1 Water treatment plant", "WTP-2 Pump house"] });
    const plant = await pm.get(`/api/v1/imports/batches/${up.body.batch.id}/analysis`).query({ sheet: "WTP-1 Water treatment plant" }).expect(200);
    expect(plant.body.headers).toEqual(["Unique ID", "WBS", "Name", "Start", "Finish", "Predecessors", "Resource Names", "Concrete grade note", "Planned m3", "Activity ID", "Structure", "Source fields"]);
    expect(plant.body.mapping).toMatchObject({ externalId: 0, wbs: 1, name: 2, plannedStart: 3, plannedFinish: 4, predecessors: 5, owner: 6, sourceActivityId: 9, sourceFields: 11 });

    const dry = await pm.post(`/api/v1/imports/batches/${up.body.batch.id}/dry-run`).send({ sheet: plant.body.sheet, headerRow: plant.body.headerRow, mapping: plant.body.mapping }).expect(200);
    expect(dry.body.counts).toEqual({ create: 3, update: 0, skip: 0, error: 0 });
    const done = await pm.post(`/api/v1/imports/batches/${up.body.batch.id}/commit`).expect(200);
    expect(done.body.status).toBe("committed");
    firstImport = up.body.batch.id;

    const acts = await byWbs();
    expect(acts.get("A1000")).toMatchObject({ name: "Clarifier excavation", plannedStart: "2027-01-04", plannedFinish: "2027-01-15", owner: "Civil crew", predecessors: [] });
    // 50 hours on a 10-hour day calendar.
    expect(acts.get("A1010")!.predecessors).toEqual(["A1000SS+5d"]);
    expect(acts.get("A1020")!.predecessors).toEqual(["A1010"]);
    expect(await stored()).toEqual([
      { wbs: "A1000", external_id: "101", source_activity_id: "A1000", source_fields: { codes: { Structure: "CLR" }, udfs: { "Concrete grade note": "RCC", "Planned m3": 120.5 } } },
      { wbs: "A1010", external_id: "102", source_activity_id: "A1010", source_fields: { codes: { Structure: "CLR" }, udfs: {} } },
      { wbs: "A1020", external_id: "103", source_activity_id: "A1020", source_fields: { codes: { Structure: "FLT" }, udfs: {} } },
    ]);
  });

  it("matches a re-exported file by Activity ID: nothing changes, then a changed code updates the activity and reverts", async () => {
    answer = { status: 200, body: fixture };
    const again = await dryRunImport(pm, url("/imports/activity"), xer(), "plant.xer");
    expect(again.batch.counts).toEqual({ create: 0, update: 0, skip: 3, error: 0 });

    const moved = structuredClone(fixture);
    moved.projects[0]!.activities[1]!.codes = [{ typeId: "t1", valueId: "v2" }];
    answer = { status: 200, body: moved };
    const changed = await dryRunImport(pm, url("/imports/activity"), xer(), "plant.xer");
    expect(changed.batch.counts).toEqual({ create: 0, update: 1, skip: 2, error: 0 });
    await pm.post(`/api/v1/imports/batches/${changed.id}/commit`).expect(200);
    expect((await stored())[1]!.source_fields).toEqual({ codes: { Structure: "FLT" }, udfs: {} });
    await pm.post(`/api/v1/imports/batches/${changed.id}/revert`).expect(200);
    expect((await stored())[1]!.source_fields).toEqual({ codes: { Structure: "CLR" }, udfs: {} });
    expect(firstImport).toBeTruthy();
  });

  it("says why when the converter refuses the file, and that conversion is unavailable when it fails or is down", async () => {
    answer = { status: 422, body: { error: "unreadable", message: "The file could not be read: the TASK table ends early." } };
    expect((await pm.post(url("/imports/activity")).attach("file", xer(), "plant.xer").expect(400)).body.message).toBe("The file could not be read: the TASK table ends early.");
    answer = { status: 415, body: { error: "unsupported_format", message: "This file type is not supported." } };
    expect((await pm.post(url("/imports/activity")).attach("file", xer(), "plant.xer").expect(400)).body.message).toBe("This file type is not supported.");
    answer = { status: 503, body: { error: "busy", message: "busy" } };
    expect((await pm.post(url("/imports/activity")).attach("file", xer(), "plant.xer").expect(400)).body.message).toBe("Schedule conversion is unavailable; upload MS Project XML.");
    answer = { status: 200, body: { version: 1, source: { format: "xer", fileName: "x" }, projects: [], warnings: [] } };
    expect((await pm.post(url("/imports/activity")).attach("file", xer(), "plant.xer").expect(400)).body.message).toBe("Schedule conversion returned an unexpected result.");
  });

  it("offers the new formats on the upload screen, and an Excel .xls still reads as Excel", async () => {
    const upload = await pm.post(url("/imports/activity")).attach("file", Buffer.from("not a schedule"), "notes.txt").expect(400);
    expect(upload.body.message).toBe("This file cannot be imported. Upload .xlsx or .xls or .xml or .mpp or .xer or .mpx.");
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
