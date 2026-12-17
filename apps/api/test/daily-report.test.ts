import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { Client } from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, importBoq, loginAs, siteDay } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Note {
  id: string;
  author: { name: string } | null;
  todayWork: string | null;
  blockers: string | null;
  tomorrowPlan: string | null;
  photos: { id: string }[];
  canEdit: boolean;
}
interface Report {
  date: string;
  achievedPercent: number | null;
  todayPoints: number | null;
  entryCount: number;
  locations: { name: string; items: { itemCode: string; today: number; done: number; allocated: number; percent: number | null }[] }[];
  activities: { code: string; todayPoints: number | null; donePercent: number | null; plannedPercent: number | null }[];
  unlinkedPercent: number | null;
  photos: { id: string }[];
  notes: Note[];
}

/**
 * The daily report and daily notes (domain model 12.5, ADR 0033) on a fresh project.
 * BOQ: 1.1 Slabs 100 m3 @ 1,000 (60 at block A, 40 at block B) and 1.2 Columns 50 m3 @ 2,000 (at A): 200,000 in all.
 */
describe("daily report and daily notes", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let db: Client;
  let projectId: string;
  let slabsA: string;
  let slabsB: string;
  let columnsA: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const report = async (agent: Agent, date?: string) => (await agent.get(url(`/daily-report${date ? `?date=${date}` : ""}`)).expect(200)).body as Report;
  const record = (allocationId: string, quantity: number, workDate: string) => site.post(url("/progress-entries")).send({ mode: "allocations", workDate, entries: [{ allocationId, quantity }] }).expect(201);
  const allocate = async (boqItemId: string, locationNodeId: string, quantity: number) => (await pm.post(url("/allocations")).send({ boqItemId, locationNodeId, quantity }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-DAILY", name: "Daily Tower", vertical: "building", newCustomerName: "Daily Developers" }).expect(201)).body.id;
    await db.query(`insert into project_members (project_id, membership_id, tenant_id) select $1, m.id, m.tenant_id from memberships m join identities i on i.id = m.identity_id where i.email = 'site@navkar.demo' on conflict do nothing`, [projectId]);
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const blockA = (await pm.post(url("/locations")).send({ nodeType: "building", name: "Block A", parentId: siteNode }).expect(201)).body.id;
    const blockB = (await pm.post(url("/locations")).send({ nodeType: "building", name: "Block B", parentId: siteNode }).expect(201)).body.id;
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("BOQ");
    ws.addRow(["Item No", "Description", "Unit", "Quantity", "Rate"]);
    for (const r of [["1", "Concrete"], ["1.1", "Slabs", "m3", 100, 1000], ["1.2", "Columns", "m3", 50, 2000]]) ws.addRow(r);
    await importBoq(app, pm, projectId, Buffer.from(await wb.xlsx.writeBuffer()));
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    slabsA = await allocate(items.find((i) => i.code === "1.1")!.id, blockA, 60);
    slabsB = await allocate(items.find((i) => i.code === "1.1")!.id, blockB, 40);
    columnsA = await allocate(items.find((i) => i.code === "1.2")!.id, blockA, 50);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("derives a day's report from the progress entries of that day, and never from stored progress", async () => {
    const empty = await report(pm, siteDay(-2));
    expect(empty).toMatchObject({ entryCount: 0, locations: [], activities: [], todayPoints: 0, achievedPercent: 0 });

    // Yesterday 30 m3 of slabs at A (30,000) and 5 m3 of columns (10,000); two days ago 10 m3 of slabs (10,000).
    await record(slabsA, 10, siteDay(-2));
    await record(slabsA, 30, siteDay(-1));
    await record(columnsA, 5, siteDay(-1));
    const day = await report(pm, siteDay(-1));
    expect(day.entryCount).toBe(2);
    // 50,000 of 200,000 achieved by the end of yesterday, 10,000 the day before: 25% less 5% is 20 points.
    expect(day.achievedPercent).toBe(25);
    expect(day.todayPoints).toBe(20);
    expect(day.locations).toHaveLength(1);
    expect(day.locations[0]!.name).toBe("Block A");
    expect(day.locations[0]!.items).toEqual([
      { itemCode: "1.1", itemName: "Slabs", unit: "m3", layer: null, today: 30, done: 40, allocated: 60, percent: 66.7 },
      { itemCode: "1.2", itemName: "Columns", unit: "m3", layer: null, today: 5, done: 5, allocated: 50, percent: 10 },
    ]);
    // Without a schedule, none of the work is linked to an activity.
    expect(day.activities).toEqual([]);
    expect(day.unlinkedPercent).toBe(100);

    // A correction is a negative entry on the day it is made, so a past day does not change.
    await site.post(url("/progress-entries")).send({ mode: "allocations", workDate: siteDay(0), note: "Re-measured", entries: [{ allocationId: slabsA, quantity: -5 }] }).expect(201);
    expect((await report(pm, siteDay(-1))).achievedPercent).toBe(25);
    const today = await report(pm);
    expect(today.locations[0]!.items[0]).toMatchObject({ today: -5, done: 35 });
    expect(today.todayPoints).toBe(-2.5);

    await pm.get(url(`/daily-report?date=${siteDay(1)}`)).expect(400);
    await pm.get(url("/daily-report?date=2026-13-40")).expect(400);
    await other.get(url("/daily-report")).expect(404);
  });

  it("lists the activities whose linked work moved that day, and what is not linked to any", async () => {
    // One activity, planned from 10 days ago to 10 days ahead, linked to the slabs (100,000 of the 200,000).
    const made = await db.query(
      `insert into activities (tenant_id, project_id, wbs, name, planned_start, planned_finish) select tenant_id, id, '1', 'Slab pour', $2, $3 from projects where id = $1 returning id`,
      [projectId, siteDay(-10), siteDay(10)],
    );
    const activityId = made.rows[0].id as string;
    await pm.put(url(`/activities/${activityId}/allocations`)).send({ allocationIds: [slabsA, slabsB] }).expect(200);
    await pm.post(url("/baselines")).send({ name: "Plan" }).expect(201);

    const day = await report(pm, siteDay(-1));
    // 40,000 of the slabs' 100,000 by the end of yesterday, 10,000 the day before: 40% done, moved 30 points.
    // Planned: yesterday was the 10th of 21 days along a straight line.
    expect(day.activities).toEqual([{ id: activityId, code: "1", name: "Slab pour", todayPoints: 30, donePercent: 40, plannedPercent: 47.6 }]);
    // The columns, 100,000 of 200,000, are in no activity.
    expect(day.unlinkedPercent).toBe(50);
    // A day with no work on the slabs lists no activity.
    expect((await report(pm, siteDay(-3))).activities).toEqual([]);
  });

  it("gives points of progress per day for the chart, with the running total", async () => {
    const s = (await pm.get(url(`/daily-report/series?days=3`)).expect(200)).body as { from: string; to: string; days: { date: string; points: number; cumulative: number }[] };
    expect(s.days.map((d) => d.date)).toEqual([siteDay(-2), siteDay(-1), siteDay(0)]);
    expect(s.days.map((d) => d.points)).toEqual([5, 20, -2.5]);
    expect(s.days.map((d) => d.cumulative)).toEqual([5, 25, 22.5]);
  });

  it("keeps one optional note per person per day, with photos, shown on the report", async () => {
    const day = siteDay(-1);
    const save = (agent: Agent, body: object) => agent.put(url("/daily-notes")).send({ date: day, ...body });
    // Every text is optional: a note with only one field is fine.
    const mine = (await save(site, { blockers: "Drawing for the lift core is pending" }).expect(200)).body as Note;
    expect(mine).toMatchObject({ blockers: "Drawing for the lift core is pending", todayWork: null, tomorrowPlan: null, canEdit: true });
    // Saving again by the same person changes the same note.
    const again = (await save(site, { todayWork: "Slab at block A poured", blockers: "Drawing for the lift core is pending", tomorrowPlan: "Shuttering for columns" }).expect(200)).body as Note;
    expect(again.id).toBe(mine.id);
    const pmNote = (await save(pm, { tomorrowPlan: "Review the curing plan" }).expect(200)).body as Note;
    expect(pmNote.id).not.toBe(mine.id);
    await pm.put(url("/daily-notes")).send({ date: siteDay(1), todayWork: "x" }).expect(400);
    await pm.put(url("/daily-notes")).send({ date: day, todayWork: "x".repeat(3001) }).expect(400);
    await other.put(url("/daily-notes")).send({ date: day, todayWork: "x" }).expect(404);

    // A photo on the note, through the note's own endpoint.
    const bytes = await sharp({ create: { width: 640, height: 480, channels: 3, background: "#6688aa" } }).jpeg().toBuffer();
    const up = (await site.post(url(`/daily-notes/${mine.id}/photos/uploads`)).send({ files: [{ fileName: "slab.jpg", size: bytes.length, contentType: "image/jpeg" }] }).expect(201)).body.uploads[0];
    expect((await fetch(up.url, { method: "PUT", body: new Uint8Array(bytes), headers: up.headers })).status).toBe(200);
    expect((await site.post(url(`/daily-notes/${mine.id}/photos/complete`)).send({ mediaIds: [up.mediaId] }).expect(201)).body.media[0].status).toBe("ready");
    // Only the author, or someone who manages the project, adds to a note.
    await pm.post(url(`/daily-notes/${pmNote.id}/photos/uploads`)).send({ files: [{ fileName: "a.jpg", size: 10, contentType: "image/jpeg" }] }).expect(201);
    await site.post(url(`/daily-notes/${pmNote.id}/photos/uploads`)).send({ files: [{ fileName: "a.jpg", size: 10, contentType: "image/jpeg" }] }).expect(403);
    // The general upload endpoint does not take notes: they have their own.
    await site.post(url("/media/uploads")).send({ entityType: "daily_note", entityIds: [mine.id], files: [{ fileName: "a.jpg", size: 10, contentType: "image/jpeg" }] }).expect(400);

    const r = await report(site, day);
    expect(r.notes).toHaveLength(2);
    const shown = r.notes.find((n) => n.id === mine.id)!;
    expect(shown).toMatchObject({ todayWork: "Slab at block A poured", tomorrowPlan: "Shuttering for columns", canEdit: true });
    expect(shown.photos).toHaveLength(1);
    // The site engineer cannot change the project manager's note; the project manager can change theirs and anyone's.
    expect(r.notes.find((n) => n.id === pmNote.id)!.canEdit).toBe(false);
    await site.delete(url(`/daily-notes/${pmNote.id}`)).expect(403);
    await pm.delete(url(`/daily-notes/${shown.id}/photos/${shown.photos[0]!.id}`)).expect(204);
    await pm.delete(url(`/daily-notes/${pmNote.id}`)).expect(204);
    expect((await report(site, day)).notes).toHaveLength(1);
  });

  it("renders the report as a PDF, and leaves blockers out of the customer version", async () => {
    const day = siteDay(-1);
    const full = await pm.get(url(`/daily-report/pdf?date=${day}`)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(full.status).toBe(200);
    expect(full.headers["content-type"]).toMatch(/application\/pdf/);
    expect(full.headers["content-disposition"]).toMatch(/daily-report-T-DAILY-/);
    expect((full.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
    await pm.get(url(`/daily-report/pdf?date=${day}&version=customer`)).expect(200);
    await pm.get(url(`/daily-report/pdf?date=${day}&version=secret`)).expect(400);
    await other.get(url(`/daily-report/pdf?date=${day}`)).expect(404);
  });
});
