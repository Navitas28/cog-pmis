import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import sharp from "sharp";
import type request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, siteDay } from "./helpers";

type Agent = ReturnType<typeof request.agent>;
interface Snag {
  id: string;
  code: string;
  title: string;
  status: string;
  resolution: string | null;
  overdue: boolean;
  photoCount: number;
  photoId: string | null;
  assignee: { id: string; name: string } | null;
  resolvedBy: { name: string } | null;
  checker: { id: string; name: string } | null;
  closedBy: { name: string } | null;
  photos: { before: { id: string }[]; after: { id: string }[] };
  events: { kind: string; note: string | null }[];
  rights: { edit: boolean; resolve: boolean; close: boolean; sendBack: boolean; delete: boolean; changeChecker: boolean };
}
interface Task {
  id: string;
  title: string;
  status: string;
  assigneeId: string | null;
  entityId: string | null;
  entityType: string | null;
  description: string | null;
  dueDate: string | null;
  managedBy: string | null;
  entityGone: boolean;
}

const jpeg = () => sharp({ create: { width: 640, height: 480, channels: 3, background: "#aa8866" } }).jpeg().toBuffer();

/** Snags (domain model 15.1, ADR 0033) on the seeded demo tenant and local object storage. */
describe("snags", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let planner: Agent;
  let outsider: Agent;
  let base: string;
  let project: string;
  let siteId: string;
  let location: string;

  const url = (path = "") => `${base}${path}`;
  const get = async (agent: Agent, id: string) => (await agent.get(url(`/${id}`)).expect(200)).body as Snag;
  const raise = async (agent: Agent, extra: Record<string, unknown> = {}) =>
    (await agent.post(url()).send({ title: "Cracked tile by the lift", locationNodeId: location, ...extra }).expect(201)).body as Snag;
  const tasksOf = async (agent: Agent, snagId: string) =>
    ((await agent.get(`/api/v1/tasks?scope=all&entityType=snag&entityId=${snagId}`).expect(200)).body as Task[]);

  async function addPhoto(agent: Agent, snagId: string, stage: "before" | "after") {
    const bytes = await jpeg();
    const r = await agent
      .post(url(`/${snagId}/photos/uploads`))
      .send({ stage, files: [{ fileName: `${stage}.jpg`, size: bytes.length, contentType: "image/jpeg" }] })
      .expect(201);
    const upload = r.body.uploads[0];
    expect((await fetch(upload.url, { method: "PUT", body: new Uint8Array(bytes), headers: upload.headers })).status).toBe(200);
    const done = await agent.post(url(`/${snagId}/photos/complete`)).send({ mediaIds: [upload.mediaId] }).expect(201);
    expect(done.body.media[0].status).toBe("ready");
    return upload.mediaId as string;
  }

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    planner = await loginAs(app, "planner@navkar.demo");
    outsider = await loginAs(app, "owner@otherco.demo");
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    project = projects.find((p) => p.code === "WFR-01")!.id;
    base = `/api/v1/projects/${project}/snags`;
    siteId = (await site.get("/api/v1/auth/me").expect(200)).body.identity.id;
    const options = (await pm.get(url("/options")).expect(200)).body as { locations: { id: string; depth: number }[] };
    location = options.locations.at(-1)!.id;
  });

  afterAll(async () => {
    await app.close();
  });

  it("lists the seeded snags with their counts", async () => {
    const r = (await site.get(url()).expect(200)).body as { summary: Record<string, number>; snags: Snag[] };
    expect(r.summary.total).toBeGreaterThanOrEqual(4);
    expect(r.summary.open + r.summary.resolved! + r.summary.closed!).toBe(r.summary.total);
    expect(r.snags.map((s) => s.title)).toContain("Geyser fitted on the wrong wall");
    const open = (await site.get(url("?status=open")).expect(200)).body as { snags: Snag[] };
    expect(open.snags.every((s) => s.status === "open")).toBe(true);
  });

  it("goes from raised to fixed, sent back, fixed again and closed, with tasks following", async () => {
    const snag = await raise(site, { assigneeId: siteId, dueDate: siteDay(-1), raisedFor: "customer" });
    expect(snag).toMatchObject({ status: "open", overdue: true, assignee: { id: siteId } });
    expect(snag.code).toMatch(/^SNG-\d{3}$/);

    // The assignee's task follows the snag and cannot be closed by hand.
    const [fix] = await tasksOf(site, snag.id);
    expect(fix).toMatchObject({ assigneeId: siteId, status: "open", managedBy: "snag" });
    await site.patch(`/api/v1/tasks/${fix!.id}`).send({ status: "done" }).expect(409);

    await addPhoto(site, snag.id, "before");
    await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "fixed", remarks: "Tile replaced" }).expect(400);
    await addPhoto(site, snag.id, "after");
    const fixed = (await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "fixed", remarks: "Tile replaced" }).expect(201)).body as Snag;
    expect(fixed).toMatchObject({ status: "resolved", resolution: "fixed", overdue: false, photoCount: 1 });
    const afterFix = await tasksOf(pm, snag.id);
    expect(afterFix.find((t) => t.id === fix!.id)!.status).toBe("done");
    const [check] = afterFix.filter((t) => t.status === "open");
    // The checker is reminded like any task: it has a due date.
    expect(check).toMatchObject({ title: expect.stringContaining("Check the fix"), description: "Tile replaced", dueDate: siteDay(3), managedBy: "snag" });
    expect(fixed.checker?.id).toBe(check!.assigneeId);

    // The site engineer's role cannot close.
    await site.post(url(`/${snag.id}/close`)).send({}).expect(403);
    const back = (await pm.post(url(`/${snag.id}/send-back`)).send({ note: "Grout colour does not match" }).expect(201)).body as Snag;
    expect(back).toMatchObject({ status: "open", resolution: null, resolvedBy: null });
    const afterBack = await tasksOf(pm, snag.id);
    const [redo] = afterBack.filter((t) => t.status === "open");
    expect(redo).toMatchObject({ assigneeId: siteId, managedBy: "snag", description: "Still to do: Grout colour does not match" });
    expect(redo!.id).not.toBe(fix!.id);
    // The check that was not passed is cancelled, not done, and stays locked once the snag lets go of it.
    expect(afterBack.find((t) => t.id === check!.id)).toMatchObject({ status: "cancelled", managedBy: "snag" });
    expect(afterBack.find((t) => t.id === fix!.id)!.status).toBe("done");
    await pm.patch(`/api/v1/tasks/${check!.id}`).send({ status: "open" }).expect(409);

    // The photo of the first attempt is not proof of the second.
    await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "fixed", remarks: "Regrouted" }).expect(400);
    await addPhoto(site, snag.id, "after");
    await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "fixed", remarks: "Regrouted" }).expect(201);
    const closed = (await pm.post(url(`/${snag.id}/close`)).send({ note: "Seen on site" }).expect(201)).body as Snag;
    expect(closed).toMatchObject({ status: "closed", rights: { edit: false, resolve: false, close: false, sendBack: true, delete: false } });
    expect(closed.events.map((e) => e.kind)).toEqual(["raised", "resolved", "sent_back", "resolved", "closed"]);
    expect(closed.photos.after).toHaveLength(2);
    expect((await tasksOf(pm, snag.id)).map((t) => t.status).sort()).toEqual(["cancelled", "done", "done", "done"]);

    await pm.patch(url(`/${snag.id}`)).send({ title: "Another title" }).expect(409);
    await pm.delete(url(`/${snag.id}`)).expect(409);
    const reopened = (await pm.post(url(`/${snag.id}/send-back`)).send({ note: "Cracked again" }).expect(201)).body as Snag;
    expect(reopened.events.at(-1)).toMatchObject({ kind: "reopened", note: "Cracked again" });
  });

  it("never lets the person who recorded a fix close it", async () => {
    const snag = await raise(pm);
    await pm.post(url(`/${snag.id}/resolve`)).send({ resolution: "not_applicable", remarks: "Hairline in the glaze, within tolerance" }).expect(201);
    expect((await get(pm, snag.id)).rights.close).toBe(false);
    await pm.post(url(`/${snag.id}/close`)).send({}).expect(403);
  });

  it("keeps snag photos behind the snag permissions", async () => {
    const snag = await raise(site);
    const mediaId = await addPhoto(site, snag.id, "before");
    await planner.get(url(`/${snag.id}/photos/${mediaId}?variant=thumb`)).expect(302);
    // Not through the project's photo endpoints, and not through another snag.
    await pm.get(`/api/v1/projects/${project}/media/${mediaId}`).expect(404);
    await pm.post(`/api/v1/projects/${project}/media/uploads`).send({ entityType: "snag", entityIds: [snag.id], files: [{ fileName: "a.jpg", size: 10, contentType: "image/jpeg" }] }).expect(400);
    const other = await raise(site);
    await site.get(url(`/${other.id}/photos/${mediaId}`)).expect(404);
    expect((await get(pm, snag.id)).photos.before.map((p) => p.id)).toEqual([mediaId]);
  });

  it("follows roles and companies", async () => {
    const snag = await raise(pm);
    await planner.get(url()).expect(200);
    await planner.post(url()).send({ title: "Not allowed", locationNodeId: location }).expect(403);
    await planner.post(url(`/${snag.id}/resolve`)).send({ resolution: "not_applicable", remarks: "Nothing wrong" }).expect(403);
    await planner.patch(url(`/${snag.id}`)).send({ title: "Changed" }).expect(403);
    await outsider.get(url()).expect(404);
    await outsider.get(url(`/${snag.id}`)).expect(404);
  });

  it("changes and removes an open snag with its photos, cancelling its tasks", async () => {
    const snag = await raise(site, { dueDate: siteDay(5) });
    await addPhoto(site, snag.id, "before");
    await pm.patch(url(`/${snag.id}`)).send({ assigneeId: siteId, spot: "Ground floor" }).expect(200);
    const [fix] = await tasksOf(site, snag.id);
    expect(fix).toMatchObject({ status: "open", description: null });
    // Edits reach the task.
    await pm.patch(url(`/${snag.id}`)).send({ title: "Cracked tile by the stairs", description: "Two tiles" }).expect(200);
    expect(await tasksOf(site, snag.id)).toEqual([expect.objectContaining({ id: fix!.id, title: expect.stringContaining("Cracked tile by the stairs"), description: "Two tiles" })]);

    // Unassigned: the task is cancelled, not deleted, and a new assignee gets a new one.
    await pm.patch(url(`/${snag.id}`)).send({ assigneeId: null }).expect(200);
    expect(await tasksOf(pm, snag.id)).toEqual([expect.objectContaining({ id: fix!.id, status: "cancelled" })]);
    await pm.patch(url(`/${snag.id}`)).send({ assigneeId: siteId }).expect(200);
    const [next] = (await tasksOf(pm, snag.id)).filter((t) => t.status === "open");
    expect(next!.id).not.toBe(fix!.id);

    // A task made by hand on the snag is cancelled with it, not deleted.
    const hand = (await pm.post("/api/v1/tasks").send({ projectId: project, entityType: "snag", entityId: snag.id, title: "Order matching tiles" }).expect(201)).body as Task;
    expect(hand.managedBy).toBeNull();
    expect((await tasksOf(pm, snag.id)).every((t) => !t.entityGone)).toBe(true);
    await site.delete(url(`/${snag.id}`)).expect(403);
    await pm.delete(url(`/${snag.id}`)).expect(204);
    await pm.get(url(`/${snag.id}`)).expect(404);
    const left = await tasksOf(pm, snag.id);
    expect(left.map((t) => [t.id, t.status]).sort()).toEqual([[fix!.id, "cancelled"], [next!.id, "cancelled"], [hand.id, "cancelled"]].sort());
    await pm.patch(`/api/v1/tasks/${hand.id}`).send({ status: "open" }).expect(409);
    // The tasks stay on record but say their snag is gone, so no screen links to a record that is not there.
    expect(left.every((t) => t.entityGone)).toBe(true);
    const mine = (await pm.get("/api/v1/tasks?scope=all").expect(200)).body as Task[];
    expect(mine.filter((t) => t.entityType === "snag" && t.entityGone).length).toBeGreaterThanOrEqual(3);
    expect(mine.filter((t) => t.entityType === null).every((t) => !t.entityGone)).toBe(true);
  });

  it("gives the check to someone else, and keeps its title in step", async () => {
    const snag = await raise(site, { assigneeId: siteId });
    await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "not_applicable", remarks: "Shade variation, within tolerance" }).expect(201);
    const before = await get(pm, snag.id);
    expect(before.rights.changeChecker).toBe(true);
    const [check] = (await tasksOf(pm, snag.id)).filter((t) => t.status === "open");
    expect(check!.assigneeId).toBe(before.checker!.id);

    const options = (await pm.get(url("/options")).expect(200)).body as { checkers: { id: string }[] };
    const other = options.checkers.find((p) => p.id !== before.checker!.id && p.id !== siteId)!;
    // Never the person who recorded the fix, and only someone who may close.
    await pm.post(url(`/${snag.id}/checker`)).send({ checkerId: siteId }).expect(400);
    const moved = (await pm.post(url(`/${snag.id}/checker`)).send({ checkerId: other.id }).expect(201)).body as Snag;
    expect(moved.checker!.id).toBe(other.id);
    expect(moved.events.at(-1)).toMatchObject({ kind: "checker_changed" });
    const [same] = (await tasksOf(pm, snag.id)).filter((t) => t.status === "open");
    expect(same).toMatchObject({ id: check!.id, assigneeId: other.id });

    await pm.patch(url(`/${snag.id}`)).send({ title: "Tile shade differs" }).expect(200);
    expect((await tasksOf(pm, snag.id)).find((t) => t.id === check!.id)!.title).toContain("Tile shade differs");

    // Only while it waits to be checked.
    await pm.post(url(`/${snag.id}/close`)).send({}).expect(201);
    await pm.post(url(`/${snag.id}/checker`)).send({ checkerId: other.id }).expect(409);
  });

  it("keeps a location that has snags", async () => {
    await raise(pm);
    const r = await pm.delete(`/api/v1/projects/${project}/locations/${location}`);
    expect(r.status).toBe(409);
  });

  it("gives the report as a PDF with photos and as an Excel sheet", async () => {
    const snag = await raise(site, { title: "Report me" });
    await addPhoto(site, snag.id, "before");
    const pdf = await pm.get(url("/report")).buffer(true).parse(binary).expect(200);
    expect(pdf.headers["content-disposition"]).toMatch(/filename="Snags-WFR-01-\d{4}-\d{2}-\d{2}\.pdf"/);
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
    const xlsx = await pm.get(url("/report?format=xlsx&status=open")).buffer(true).parse(binary).expect(200);
    expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe("PK");
    // Built from the snag export definition: headers from its fields, real dates, statuses by name.
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsx.body as Buffer);
    const ws = wb.worksheets[0]!;
    const headers = (ws.getRow(1).values as unknown[]).slice(1);
    expect(headers).toEqual(expect.arrayContaining(["No.", "Title", "Expected closure", "Status", "To be checked by", "Photos"]));
    const row = ws.getRow(2).values as unknown[];
    expect(row[headers.indexOf("Status") + 1]).toBe("Open");
    expect(row[headers.indexOf("Raised on") + 1]).toBeInstanceOf(Date);
  });
});

function binary(res: request.Response, done: (err: Error | null, body: Buffer) => void) {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer) => chunks.push(c));
  stream.on("end", () => done(null, Buffer.concat(chunks)));
}
