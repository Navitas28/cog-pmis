import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
import { createTestApp, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const today = new Date().toISOString().slice(0, 10);
const dmy = (iso: string) => iso.split("-").reverse().join("-");
const NONE = "00000000-0000-4000-8000-000000000000";

interface Row {
  id: string;
  status: string;
  allocationId: string | null;
  activityId: string | null;
  activityName: string | null;
  activityWbs: string | null;
  itemCode: string | null;
  reportedPercent: number | null;
  variance: number | null;
  position: { lat: number; lng: number; accuracyM: number | null } | null;
}

/**
 * Observation contract additions of backlog D2 (ADR 0006 revision 1): the GPS position of the frame, and observations
 * of an activity instead of, or as well as, an allocation. All new fields are optional, so existing clients keep working.
 */
describe("AI observations with a position or an activity", () => {
  let app: INestApplication;
  let pm: Agent;
  let other: Agent;
  let key: string;
  let projectId: string;
  let floor1Id: string;
  let floor1Rcc: string;
  let structure: string;
  let approvals: string;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const photon = (body: object) => request(app.getHttpServer()).post("/api/v1/observations").set("authorization", `Bearer ${key}`).send(body);
  const list = async () => (await pm.get(url("/observations?status=all")).expect(200)).body as Row[];
  let n = 0;
  const obs = (over: object = {}) => ({
    idempotencyKey: `p-${Date.now()}-${n++}`,
    projectId,
    locationNodeId: floor1Id,
    allocationId: floor1Rcc,
    estimatedPercent: 40,
    confidence: 0.9,
    modelName: "photon-structure",
    modelVersion: "2.3.1",
    capturedAt: new Date(Date.now() - 60_000).toISOString(),
    ...over,
  });

  beforeAll(async () => {
    app = await createTestApp();
    const admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");

    projectId = (await pm.post("/api/v1/projects").send({ code: "T-AI-GPS", name: "AI GPS Tower", vertical: "building" }).expect(201)).body.id;
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    const block = (await pm.post(url("/locations")).send({ parentId: siteNode, nodeType: "building", name: "Block A" }).expect(201)).body.id;
    const tower = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 1" }).expect(201)).body.id;
    floor1Id = (await pm.post(url("/locations")).send({ parentId: tower, nodeType: "floor", name: "Floor 1" }).expect(201)).body.id;
    await pm.post(url("/locations")).send({ parentId: tower, nodeType: "floor", name: "Floor 2" }).expect(201);
    const file = await buildSampleBoq("building");
    const a = await pm.post(url("/boq/import/analyse")).attach("file", file, "boq.xlsx").expect(200);
    await pm.post(url("/boq/import/commit")).attach("file", file, "boq.xlsx").field({ headerRow: String(a.body.headerRow), mapping: JSON.stringify(a.body.mapping) }).expect(201);
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    await pm.post(url("/allocations/distribute")).send({ boqItemId: items.find((i) => i.code === "2.2")!.id, parentNodeId: tower, nodeType: "floor" }).expect(201);
    const allocs = (await pm.get(url("/allocations")).expect(200)).body as { id: string; locationNodeId: string }[];
    floor1Rcc = allocs.find((x) => x.locationNodeId === floor1Id)!.id;
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: floor1Rcc, quantity: 310 }] }).expect(201);

    // A programme: the structure is linked to the RCC work; approvals are not physical work.
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Programme");
    ws.addRow(["WBS", "Activity", "Start", "Finish", "Predecessors", "BOQ items"]);
    ws.addRow(["1", "Superstructure", dmy(today), dmy(today), "", "2.2"]);
    ws.addRow(["2", "Fire NOC approval", dmy(today), dmy(today), "", ""]);
    await importThroughEngine(pm, url("/imports/activity"), Buffer.from(await wb.xlsx.writeBuffer()), "programme.xlsx");
    const acts = (await pm.get(url("/activities")).expect(200)).body as { id: string; wbs: string }[];
    structure = acts.find((x) => x.wbs === "1")!.id;
    approvals = acts.find((x) => x.wbs === "2")!.id;

    key = (await admin.post("/api/v1/api-keys").send({ name: "Photon GPS" }).expect(201)).body.key;
  });
  afterAll(async () => {
    await app.close();
  });

  it("stores the GPS position of the frame and lists it", async () => {
    const body = obs({ position: { lat: 12.97161, lng: 77.59461, accuracyM: 6.5 } });
    const r = await photon(body).expect(201);
    expect(r.body.observation).toMatchObject({ position: { lat: 12.97161, lng: 77.59461, accuracyM: 6.5 } });
    expect((await list()).find((o) => o.id === r.body.observation.id)).toMatchObject({ position: { lat: 12.97161, lng: 77.59461, accuracyM: 6.5 }, allocationId: floor1Rcc, activityId: null });
    // A resend is the same observation only with the same position.
    await photon(body).expect(200);
    await photon({ ...body, position: { lat: 12.97161, lng: 77.59462, accuracyM: 6.5 } }).expect(409);
    await photon({ ...body, position: undefined }).expect(409);
  });

  it("keeps the position optional, with the accuracy optional within it", async () => {
    const plain = await photon(obs()).expect(201);
    expect(plain.body.observation.position).toBeNull();
    const noAccuracy = await photon(obs({ position: { lat: 12.9716, lng: 77.5946 } })).expect(201);
    expect(noAccuracy.body.observation.position).toEqual({ lat: 12.9716, lng: 77.5946, accuracyM: null });
  });

  it("refuses a position that is not on the earth, storing nothing", async () => {
    const before = (await list()).length;
    await photon(obs({ position: { lat: 95, lng: 77.59 } })).expect(400);
    await photon(obs({ position: { lat: 12.97, lng: -181 } })).expect(400);
    await photon(obs({ position: { lat: 12.97 } })).expect(400);
    await photon(obs({ position: { lat: 12.97, lng: 77.59, accuracyM: -1 } })).expect(400);
    expect((await list()).length).toBe(before);
  });

  it("takes an observation of an activity together with an allocation of that activity", async () => {
    const r = await photon(obs({ activityId: structure })).expect(201);
    expect(r.body.observation).toMatchObject({ allocationId: floor1Rcc, activityId: structure });
    expect((await list()).find((o) => o.id === r.body.observation.id)).toMatchObject({ activityId: structure, activityWbs: "1", activityName: "Superstructure", itemCode: "2.2" });
  });

  it("takes an observation of an activity alone, without a figure from the site to compare", async () => {
    const r = await photon(obs({ allocationId: undefined, activityId: approvals, estimatedPercent: 30 })).expect(201);
    expect(r.body.observation).toMatchObject({ allocationId: null, activityId: approvals, status: "shown" });
    const row = (await list()).find((o) => o.id === r.body.observation.id)!;
    expect(row).toMatchObject({ activityName: "Fire NOC approval", itemCode: null, reportedPercent: null, variance: null });
  });

  it("refuses activity references that are unknown, elsewhere or inconsistent, storing nothing", async () => {
    const before = (await list()).length;
    // The message, with the field problems when the shape itself is wrong.
    const msg = async (body: object) => JSON.stringify((await photon(body).expect(400)).body);
    // Neither an allocation nor an activity.
    expect(await msg(obs({ allocationId: undefined }))).toMatch(/allocationId or activityId/);
    expect(await msg(obs({ activityId: NONE }))).toMatch(/Activity .* is not in project/);
    // An activity of another project of the same company.
    const wfr = ((await pm.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[]).find((p) => p.code === "WFR-01")!;
    const elsewhere = ((await pm.get(`/api/v1/projects/${wfr.id}/activities`).expect(200)).body as { id: string }[])[0]!.id;
    expect(await msg(obs({ activityId: elsewhere }))).toMatch(/Activity .* is not in project/);
    // The allocation is not work of that activity.
    expect(await msg(obs({ activityId: approvals }))).toMatch(/is not linked to activity/);
    // A stage belongs to an item's stage list, so an activity alone cannot have one.
    expect(await msg(obs({ allocationId: undefined, activityId: structure, stage: "started" }))).toMatch(/stage/i);
    expect((await list()).length).toBe(before);
  });

  it("does not let another company refer to this company's activities", async () => {
    const otherKey = (await (await loginAs(app, "owner@otherco.demo")).post("/api/v1/api-keys").send({ name: "Other GPS" }).expect(201)).body.key as string;
    const otherProject = ((await other.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[]).find((p) => p.code === "OC-01")!;
    const otherNode = ((await other.get(`/api/v1/projects/${otherProject.id}/locations`).expect(200)).body as { id: string }[] | { locations: { id: string }[] });
    const nodeId = Array.isArray(otherNode) ? otherNode[0]?.id : otherNode.locations[0]?.id;
    await request(app.getHttpServer())
      .post("/api/v1/observations")
      .set("authorization", `Bearer ${otherKey}`)
      .send(obs({ projectId: otherProject.id, locationNodeId: nodeId ?? NONE, allocationId: undefined, activityId: structure }))
      .expect(400);
  });

  it("does not accept an observation of an activity alone, since progress is recorded on allocations", async () => {
    const r = await photon(obs({ allocationId: undefined, activityId: structure, estimatedPercent: 10, idempotencyKey: `p-act-${Date.now()}` })).expect(201);
    const id = r.body.observation.id as string;
    const refused = await pm.post(url(`/observations/${id}/accept`)).expect(409);
    expect(refused.body.message).toMatch(/activity/i);
    expect(((await pm.get(url(`/progress-entries?allocationId=${floor1Rcc}`)).expect(200)).body as { source: string }[]).some((e) => e.source === "ai_accepted")).toBe(false);
    await pm.post(url(`/observations/${id}/reject`)).send({ reason: "Activity level only" }).expect(201);
    const fb = await request(app.getHttpServer()).get("/api/v1/observations/feedback").set("authorization", `Bearer ${key}`).expect(200);
    expect(fb.body.find((f: { id: string }) => f.id === id)).toMatchObject({ allocationId: null, activityId: structure, status: "rejected" });
  });

  it("accepts an observation of an activity and an allocation like any allocation observation", async () => {
    const r = await photon(obs({ activityId: structure, estimatedPercent: 60, position: { lat: 12.9716, lng: 77.5946 } })).expect(201);
    await pm.post(url(`/observations/${r.body.observation.id}/accept`)).expect(201);
    const entries = (await pm.get(url(`/progress-entries?allocationId=${floor1Rcc}`)).expect(200)).body as { source: string; quantity: string }[];
    expect(entries[0]).toMatchObject({ source: "ai_accepted" });
  });
});
