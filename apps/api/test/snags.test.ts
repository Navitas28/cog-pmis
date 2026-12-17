import { type INestApplication } from "@nestjs/common";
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
  closedBy: { name: string } | null;
  photos: { before: { id: string }[]; after: { id: string }[] };
  events: { kind: string; note: string | null }[];
  rights: { edit: boolean; resolve: boolean; close: boolean; sendBack: boolean; delete: boolean };
}
interface Task {
  id: string;
  title: string;
  status: string;
  assigneeId: string | null;
  entityId: string | null;
  entityType: string | null;
  fromSnag: boolean;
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
    expect(fix).toMatchObject({ assigneeId: siteId, status: "open", fromSnag: true });
    await site.patch(`/api/v1/tasks/${fix!.id}`).send({ status: "done" }).expect(409);

    await addPhoto(site, snag.id, "before");
    await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "fixed", remarks: "Tile replaced" }).expect(400);
    await addPhoto(site, snag.id, "after");
    const fixed = (await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "fixed", remarks: "Tile replaced" }).expect(201)).body as Snag;
    expect(fixed).toMatchObject({ status: "resolved", resolution: "fixed", overdue: false, photoCount: 1 });
    const afterFix = await tasksOf(pm, snag.id);
    expect(afterFix.find((t) => t.id === fix!.id)!.status).toBe("done");
    expect(afterFix.filter((t) => t.status === "open").map((t) => t.title)).toEqual([expect.stringContaining("Check the fix")]);

    // The site engineer's role cannot close.
    await site.post(url(`/${snag.id}/close`)).send({}).expect(403);
    const back = (await pm.post(url(`/${snag.id}/send-back`)).send({ note: "Grout colour does not match" }).expect(201)).body as Snag;
    expect(back).toMatchObject({ status: "open", resolution: null, resolvedBy: null });
    const [redo] = (await tasksOf(site, snag.id)).filter((t) => t.status === "open");
    expect(redo).toMatchObject({ assigneeId: siteId, fromSnag: true });
    expect(redo!.id).not.toBe(fix!.id);

    // The photo of the first attempt is not proof of the second.
    await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "fixed", remarks: "Regrouted" }).expect(400);
    await addPhoto(site, snag.id, "after");
    await site.post(url(`/${snag.id}/resolve`)).send({ resolution: "fixed", remarks: "Regrouted" }).expect(201);
    const closed = (await pm.post(url(`/${snag.id}/close`)).send({ note: "Seen on site" }).expect(201)).body as Snag;
    expect(closed).toMatchObject({ status: "closed", rights: { edit: false, resolve: false, close: false, sendBack: true, delete: false } });
    expect(closed.events.map((e) => e.kind)).toEqual(["raised", "resolved", "sent_back", "resolved", "closed"]);
    expect(closed.photos.after).toHaveLength(2);
    expect((await tasksOf(pm, snag.id)).every((t) => t.status === "done")).toBe(true);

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

  it("changes and removes an open snag with its photos and tasks", async () => {
    const snag = await raise(site, { dueDate: siteDay(5) });
    await addPhoto(site, snag.id, "before");
    await pm.patch(url(`/${snag.id}`)).send({ assigneeId: siteId, spot: "Ground floor" }).expect(200);
    expect(await tasksOf(site, snag.id)).toHaveLength(1);
    await pm.patch(url(`/${snag.id}`)).send({ assigneeId: null }).expect(200);
    expect(await tasksOf(pm, snag.id)).toHaveLength(0);
    await site.delete(url(`/${snag.id}`)).expect(403);
    await pm.delete(url(`/${snag.id}`)).expect(204);
    await pm.get(url(`/${snag.id}`)).expect(404);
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
  });
});

function binary(res: request.Response, done: (err: Error | null, body: Buffer) => void) {
  const stream = res as unknown as NodeJS.ReadableStream;
  const chunks: Buffer[] = [];
  stream.on("data", (c: Buffer) => chunks.push(c));
  stream.on("end", () => done(null, Buffer.concat(chunks)));
}
