import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moveClockTo } from "./clock";
import { createTestApp, importBoq, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** 00:30 on 14 Dec 2026 in India, when the UTC date is still 13 Dec. */
const JUST_AFTER_MIDNIGHT = "2026-12-13T19:00:00Z";
const SITE_DAY = "2026-12-14";
const UTC_DAY = "2026-12-13";

/**
 * Every "today" of a project is the day at its site, in the project's timezone (domain model, ADR 0006, ADR 0014),
 * never the UTC date of the server. In India the two differ from midnight to 05:30.
 */
describe("today is the day at the site", () => {
  let app: INestApplication;
  let pm: Agent;
  let db: Client;
  let key: string;
  let projectId: string;
  let slabsAlloc: string;
  let columnsAlloc: string;
  let restoreClock: () => void;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const workbook = async (header: string[], rows: (string | number)[][]) => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Sheet");
    ws.addRow(header);
    for (const r of rows) ws.addRow(r);
    return Buffer.from(await wb.xlsx.writeBuffer());
  };
  const boq = (rows: (string | number)[][]) => workbook(["Item No", "Description", "Unit", "Quantity", "Rate"], [["1", "Concrete"], ...rows]);

  beforeAll(async () => {
    restoreClock = moveClockTo(JUST_AFTER_MIDNIGHT);
    app = await createTestApp();
    const admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    const qs = await loginAs(app, "qs@navkar.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();

    projectId = (await pm.post("/api/v1/projects").send({ code: "T-SITE-DAY", name: "Site Day Tower", vertical: "building" }).expect(201)).body.id;
    expect((await pm.get(url("")).expect(200)).body.timezone).toBe("Asia/Kolkata");
    await db.query(
      `insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'qs@navkar.demo'`,
      [projectId],
    );
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    await importBoq(app, pm, projectId, await boq([["1.1", "Slabs", "m3", 100, 1000], ["1.2", "Columns", "m3", 50, 2000]]));
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    const allocate = async (code: string) => (await pm.post(url("/allocations")).send({ boqItemId: items.find((i) => i.code === code)!.id, locationNodeId: siteNode, quantity: code === "1.1" ? 100 : 50 }).expect(201)).body.id as string;
    slabsAlloc = await allocate("1.1");
    columnsAlloc = await allocate("1.2");
    const req = (await pm.post(url("/boq/submit")).send({}).expect(201)).body as { id: string };
    await qs.post(`/api/v1/approvals/${req.id}/decision`).send({ action: "approve" }).expect(200);

    // One activity planned for the site day only.
    await importThroughEngine(pm, url("/imports/activity"), await workbook(["WBS", "Activity", "Start", "Finish"], [["1", "Pour", "14-12-2026", "14-12-2026"]]), "programme.xlsx");
    key = (await admin.post("/api/v1/api-keys").send({ name: "Photon site day" }).expect(201)).body.key;
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
    restoreClock();
  });

  it("dates the item position, the progress by location and the progress curve by the site day", async () => {
    expect(new Date().toISOString().slice(0, 10)).toBe(UTC_DAY);
    expect((await pm.get(url("/item-position")).expect(200)).body.asOf).toBe(SITE_DAY);
    expect((await pm.get(url("/progress/locations")).expect(200)).body.asOf).toBe(SITE_DAY);
    expect((await pm.get(url("/progress/curve")).expect(200)).body.asOf).toBe(SITE_DAY);
  });

  it("plans the schedule as at the site day", async () => {
    const acts = (await pm.get(url("/activities")).expect(200)).body as { wbs: string; plannedPercent: number | null }[];
    expect(acts.find((a) => a.wbs === "1")!.plannedPercent).toBe(100);
  });

  it("records an accepted AI observation captured after midnight on the site day", async () => {
    const capturedAt = "2026-12-13T18:45:00Z";
    const obs = (
      await request(app.getHttpServer())
        .post("/api/v1/observations")
        .set("authorization", `Bearer ${key}`)
        .send({ idempotencyKey: `site-day-${Date.now()}`, projectId, allocationId: columnsAlloc, locationNodeId: (await pm.get(url("/allocations")).expect(200)).body.find((a: { id: string }) => a.id === columnsAlloc).locationNodeId, estimatedPercent: 40, confidence: 0.9, modelName: "photon-structure", modelVersion: "2.3.1", capturedAt })
        .expect(201)
    ).body.observation.id as string;
    const accepted = (await pm.post(url(`/observations/${obs}/accept`)).expect(201)).body as { progressEntry: { id: string } };
    const entries = (await pm.get(url(`/progress-entries?allocationId=${columnsAlloc}`)).expect(200)).body as { id: string; workDate: string }[];
    expect(entries.find((e) => e.id === accepted.progressEntry.id)!.workDate).toBe(SITE_DAY);
  });

  it("takes work dated the site day and refuses the day after, at any hour", async () => {
    const send = (workDate: string) => pm.post(url("/progress-entries")).send({ mode: "allocations", workDate, entries: [{ allocationId: slabsAlloc, quantity: 1 }] });
    await send(SITE_DAY).expect(201);
    await send("2026-12-15").expect(400);
    // At noon in India the UTC date is the site day too; tomorrow is still the future.
    const back = moveClockTo("2026-12-14T06:30:00Z");
    try {
      expect((await send("2026-12-15").expect(400)).body.message).toMatch(/cannot be in the future/);
    } finally {
      back();
    }
  });

  it("dates a rate change from a re-imported confirmed BOQ by the site day", async () => {
    const res = await importBoq(app, pm, projectId, await boq([["1.1", "Slabs", "m3", 100, 1000], ["1.2", "Columns", "m3", 50, 2100]]), { fileName: "boq-rev.xlsx" });
    expect(res.batch.counts.error).toBe(0);
    const variations = (await pm.get(url("/variations")).expect(200)).body as { variations: { id: string; source: string }[] };
    const v = variations.variations.find((x) => x.source === "import")!;
    const lines = ((await pm.get(url(`/variations/${v.id}`)).expect(200)).body as { lines: { kind: string; effectiveDate: string | null }[] }).lines;
    expect(lines.find((l) => l.kind === "rate")!.effectiveDate).toBe(SITE_DAY);
  });
});
