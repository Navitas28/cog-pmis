import { type INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
import { createTestApp, importBoq, loginAs, siteDay, siteToday } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const today = siteToday();

/**
 * Photon observation contract (domain model 22) and the review queue: AI informs, people decide.
 * Photon talks only to the public API with an API key.
 */
describe("AI observations", () => {
  let app: INestApplication;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let key: string;
  let projectId: string;
  let towerId: string;
  let floor1Id: string;
  let floor2Id: string;
  let floor1Rcc: string;
  let floor2Rcc: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const photon = (body: object) => request(app.getHttpServer()).post("/api/v1/observations").set("authorization", `Bearer ${key}`).send(body);
  let n = 0;
  const obs = (over: object = {}) => ({
    idempotencyKey: `t-${Date.now()}-${n++}`,
    projectId,
    locationNodeId: floor1Id,
    allocationId: floor1Rcc,
    stage: "started",
    estimatedPercent: 20,
    confidence: 0.9,
    modelName: "photon-structure",
    modelVersion: "2.3.1",
    captureDeviceId: "CAM-07",
    capturedAt: new Date(Date.now() - 60_000).toISOString(),
    evidence: [{ kind: "frame", url: "https://photon.example/frames/1.jpg" }],
    ...over,
  });

  beforeAll(async () => {
    app = await createTestApp();
    admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");

    projectId = (await pm.post("/api/v1/projects").send({ code: "T-AI", name: "AI Tower", vertical: "building" }).expect(201)).body.id;
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const block = (await pm.post(url("/locations")).send({ parentId: siteNode, nodeType: "building", name: "Block A" }).expect(201)).body.id;
    towerId = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 1" }).expect(201)).body.id;
    floor1Id = (await pm.post(url("/locations")).send({ parentId: towerId, nodeType: "floor", name: "Floor 1" }).expect(201)).body.id;
    floor2Id = (await pm.post(url("/locations")).send({ parentId: towerId, nodeType: "floor", name: "Floor 2" }).expect(201)).body.id;
    const file = await buildSampleBoq("building");
    await importBoq(app, pm, projectId, file);
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    await pm.post(url("/allocations/distribute")).send({ boqItemId: items.find((i) => i.code === "2.2")!.id, parentNodeId: towerId, nodeType: "floor" }).expect(201);
    const allocs = (await pm.get(url("/allocations")).expect(200)).body as { id: string; locationNodeId: string }[];
    floor1Rcc = allocs.find((x) => x.locationNodeId === floor1Id)!.id;
    floor2Rcc = allocs.find((x) => x.locationNodeId === floor2Id)!.id;
    // Site reports 90% of the floor 1 RCC (1240 m3 over two floors: 620 m3).
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: floor1Rcc, quantity: 558 }] }).expect(201);

    key = (await admin.post("/api/v1/api-keys").send({ name: "Photon" }).expect(201)).body.key;
  });
  afterAll(async () => {
    await app.close();
  });

  it("lets only admins manage API keys, and shows the key only once", async () => {
    await pm.post("/api/v1/api-keys").send({ name: "Mine" }).expect(403);
    const list = (await admin.get("/api/v1/api-keys").expect(200)).body as { name: string; prefix: string; key?: string }[];
    expect(list.find((k) => k.name === "Photon")).toMatchObject({ prefix: key.split("_")[1] });
    expect(list.every((k) => k.key === undefined)).toBe(true);
  });

  it("accepts an observation from Photon and ignores a resend with the same idempotency key", async () => {
    const body = obs();
    const first = await photon(body).expect(201);
    expect(first.body).toMatchObject({ duplicate: false, observation: { status: "shown", estimatedPercent: 20 } });
    const again = await photon(body).expect(200);
    expect(again.body).toMatchObject({ duplicate: true, observation: { id: first.body.observation.id } });
    // The same key with a different observation is a client error, never a silent overwrite.
    await photon({ ...body, estimatedPercent: 40 }).expect(409);
    await photon({ ...body, modelVersion: "2.4.0" }).expect(409);
    await photon({ ...body, evidence: [] }).expect(409);
  });

  it("sends observations below the project's confidence threshold to review", async () => {
    const r = await photon(obs({ confidence: 0.5, locationNodeId: floor2Id, allocationId: floor2Rcc, stage: undefined, estimatedPercent: 10 })).expect(201);
    expect(r.body.observation.status).toBe("pending_review");
  });

  it("rejects observations with unknown or inconsistent references, without storing them", async () => {
    const before = (await pm.get(url("/observations?status=all")).expect(200)).body.length;
    await photon(obs({ allocationId: "00000000-0000-4000-8000-000000000000" })).expect(400);
    await photon(obs({ locationNodeId: "00000000-0000-4000-8000-000000000000" })).expect(400);
    await photon(obs({ locationNodeId: floor2Id })).expect(400); // floor 1 work seen at floor 2
    await photon(obs({ stage: "slab_cast" })).expect(400); // not in this item's stage list
    await photon(obs({ fromChainage: 0, toChainage: 100 })).expect(400); // not linear work
    await photon(obs({ estimatedPercent: 120 })).expect(400);
    await photon(obs({ projectId: "00000000-0000-4000-8000-000000000000" })).expect(404);
    expect((await pm.get(url("/observations?status=all")).expect(200)).body.length).toBe(before);
  });

  it("does not take observations from a browser session or without a key", async () => {
    await pm.post("/api/v1/observations").send(obs()).expect(403);
    // Not even an admin's: the intake and its feedback are for API keys only.
    await admin.post("/api/v1/observations").send(obs()).expect(403);
    await admin.get("/api/v1/observations/feedback").expect(403);
    await request(app.getHttpServer()).post("/api/v1/observations").send(obs()).expect(401);
  });

  it("shows the variance between reported progress and the AI estimate per location", async () => {
    const loc = (await pm.get(url("/progress/locations")).expect(200)).body as { locations: { id: string; percent: number; ai: { percent: number; reportedPercent: number; variance: number } | null }[] };
    const floor1 = loc.locations.find((l) => l.id === floor1Id)!;
    // Site: 90%. AI: 20%. The low-confidence floor 2 observation is not an AI estimate yet.
    expect(floor1.ai).toMatchObject({ percent: 20, reportedPercent: 90, variance: 70 });
    expect(loc.locations.find((l) => l.id === floor2Id)!.ai).toBeNull();
    expect(loc.locations.find((l) => l.id === towerId)!.ai).toMatchObject({ percent: 20, reportedPercent: 90 });
  });

  it("lists open observations with the site's figure next to the AI's", async () => {
    const list = (await pm.get(url("/observations")).expect(200)).body as { allocationId: string; status: string; estimatedPercent: number; reportedPercent: number; locationName: string; itemCode: string }[];
    expect(list.map((o) => o.status).sort()).toEqual(["pending_review", "shown"]);
    expect(list.find((o) => o.allocationId === floor1Rcc)).toMatchObject({ estimatedPercent: 20, reportedPercent: 90, locationName: expect.stringMatching(/ · Floor 1$/), itemCode: "2.2" });
  });

  it("accepting an observation records an AI accepted progress entry that brings progress to the AI estimate", async () => {
    const open = (await pm.get(url("/observations")).expect(200)).body as { id: string; allocationId: string }[];
    const o = open.find((x) => x.allocationId === floor1Rcc)!;
    const r = await pm.post(url(`/observations/${o.id}/accept`)).expect(201);
    expect(r.body.observation.status).toBe("accepted");
    const entries = (await pm.get(url(`/progress-entries?allocationId=${floor1Rcc}`)).expect(200)).body as { quantity: string; source: string; note: string; author: string }[];
    // Floor 1 RCC is 620 m3: from 90% (558) to 20% (124).
    expect(entries[0]).toMatchObject({ source: "ai_accepted", author: "Vikram Shetty" });
    expect(Number(entries[0]!.quantity)).toBeCloseTo(-434, 3);
    expect(entries[0]!.note).toMatch(/AI observation accepted/);
    const loc = (await pm.get(url("/progress/locations")).expect(200)).body as { locations: { id: string; percent: number; ai: { variance: number } | null }[] };
    expect(loc.locations.find((l) => l.id === floor1Id)).toMatchObject({ percent: 20, ai: { variance: 0 } });
    await pm.post(url(`/observations/${o.id}/accept`)).expect(409);
    await pm.post(url(`/observations/${o.id}/reject`)).send({ reason: "Changed my mind" }).expect(409);
  });

  it("rejecting needs a reason, changes no progress, and goes back to Photon as feedback", async () => {
    const o = (await pm.get(url("/observations")).expect(200)).body.find((x: { allocationId: string }) => x.allocationId === floor2Rcc);
    await pm.post(url(`/observations/${o.id}/reject`)).send({ reason: "" }).expect(400);
    const r = await pm.post(url(`/observations/${o.id}/reject`)).send({ reason: "Camera saw floor 3" }).expect(201);
    expect(r.body.observation).toMatchObject({ status: "rejected", rejectReason: "Camera saw floor 3" });
    expect((await pm.get(url(`/progress-entries?allocationId=${floor2Rcc}`)).expect(200)).body).toHaveLength(0);
    const fb = await request(app.getHttpServer()).get("/api/v1/observations/feedback").set("authorization", `Bearer ${key}`).expect(200);
    expect(fb.body.find((f: { id: string }) => f.id === o.id)).toMatchObject({ status: "rejected", reason: "Camera saw floor 3", idempotencyKey: expect.any(String) });
  });

  it("never lets an out-of-date observation undo progress recorded after it was captured", async () => {
    const allocs = (await pm.get(url("/allocations")).expect(200)).body as { id: string; locationNodeId: string; doneQuantity: string }[];
    const a = allocs.find((x) => x.id === floor2Rcc)!;
    // Photon saw floor 2 at 30% three days ago (high confidence, so it is the AI estimate).
    const old = await photon(obs({ locationNodeId: floor2Id, allocationId: floor2Rcc, stage: undefined, estimatedPercent: 30, capturedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() })).expect(201);
    let loc = (await pm.get(url("/progress/locations")).expect(200)).body as { locations: { id: string; ai: { percent: number } | null }[] };
    expect(loc.locations.find((l) => l.id === floor2Id)!.ai).toMatchObject({ percent: 30 });
    // Today the site reports 50% (310 of 620 m3).
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: floor2Rcc, quantity: 310 - Number(a.doneQuantity) }] }).expect(201);
    const listed = ((await pm.get(url("/observations")).expect(200)).body as { id: string; stale: boolean }[]).find((o) => o.id === old.body.observation.id)!;
    expect(listed.stale).toBe(true);
    await pm.post(url(`/observations/${old.body.observation.id}/accept`)).expect(409);
    // The old figure is no longer the AI estimate either, so it raises no false variance.
    loc = (await pm.get(url("/progress/locations")).expect(200)).body;
    expect(loc.locations.find((l) => l.id === floor2Id)!.ai).toBeNull();
    await pm.post(url(`/observations/${old.body.observation.id}/reject`)).send({ reason: "Out of date" }).expect(201);
  });

  it("records an accepted observation captured ahead of the site's day (a clock running fast) as work done today, never in the future", async () => {
    // The camera's clock runs two days ahead; the site has reported 50% of floor 2 (the test above).
    const ahead = await photon(obs({ locationNodeId: floor2Id, allocationId: floor2Rcc, stage: undefined, estimatedPercent: 60, capturedAt: new Date(Date.now() + 2 * 86_400_000).toISOString() })).expect(201);
    await pm.post(url(`/observations/${ahead.body.observation.id}/accept`)).expect(201);
    const entries = (await pm.get(url(`/progress-entries?allocationId=${floor2Rcc}`)).expect(200)).body as { workDate: string; source: string }[];
    expect(entries[0]).toMatchObject({ source: "ai_accepted", workDate: today });
    // So the figures as of today are the figures without a date, as the model timeline's today frame shows them.
    const now = (await pm.get(url("/progress/locations")).expect(200)).body as { locations: { id: string; percent: number }[] };
    const asOfToday = (await pm.get(url(`/progress/locations?asOf=${today}`)).expect(200)).body as typeof now;
    expect(asOfToday.locations.find((l) => l.id === floor2Id)!.percent).toBe(60);
    expect(asOfToday.locations.map((l) => l.percent)).toEqual(now.locations.map((l) => l.percent));
    const timeline = (await pm.get(url("/space/timeline")).expect(200)).body as { today: string; frames: { date: string; nodes: { id: string; percent: number | null }[] }[] };
    const todayFrame = timeline.frames.find((f) => f.date === timeline.today)!;
    expect(todayFrame.nodes.find((n) => n.id === floor2Id)!.percent).toBe(60);
    // Site updates are refused a future date outright.
    const refused = await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: siteDay(1), entries: [{ allocationId: floor2Rcc, quantity: 1 }] }).expect(400);
    expect(refused.body.message).toBe("Work date cannot be in the future");
  });

  it("generates sample observations through the same validation", async () => {
    const r = await pm.post(url("/observations/sample")).send({ count: 2 }).expect(201);
    expect(r.body.received).toBe(2);
    // Site engineers review observations but do not simulate Photon.
    const wfr = ((await site.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[]).find((p) => p.code === "WFR-01")!;
    await site.post(`/api/v1/projects/${wfr.id}/observations/sample`).send({}).expect(403);
    await site.get(`/api/v1/projects/${wfr.id}/observations`).expect(200);
  });

  it("offers Photon simulation only in demo tenants", async () => {
    expect((await pm.get("/api/v1/auth/me").expect(200)).body.tenant.demo).toBe(true);
    expect((await other.get("/api/v1/auth/me").expect(200)).body.tenant.demo).toBe(false);
    // A real tenant never sees the simulator: the endpoint does not exist for it.
    const otherProject = ((await other.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[]).find((p) => p.code === "OC-01")!;
    await other.post(`/api/v1/projects/${otherProject.id}/observations/sample`).send({ count: 1 }).expect(404);
    expect((await other.get(`/api/v1/projects/${otherProject.id}/observations?status=all`).expect(200)).body).toEqual([]);
    // Not even a role check gives it away: callers without the role also get 404, not 403.
    const otherKey = (await other.post("/api/v1/api-keys").send({ name: "Other demo probe" }).expect(201)).body.key as string;
    await request(app.getHttpServer())
      .post(`/api/v1/projects/${otherProject.id}/observations/sample`)
      .set("authorization", `Bearer ${otherKey}`)
      .send({ count: 1 })
      .expect(404);
  });

  it("keeps other tenants out", async () => {
    await other.get(url("/observations")).expect(404);
    const otherKey = (await loginAs(app, "owner@otherco.demo").then((a) => a.post("/api/v1/api-keys").send({ name: "Other" }))).body.key as string;
    await request(app.getHttpServer()).post("/api/v1/observations").set("authorization", `Bearer ${otherKey}`).send(obs()).expect(404);
  });
});
