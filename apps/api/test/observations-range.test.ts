import { type INestApplication } from "@nestjs/common";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
const today = new Date().toISOString().slice(0, 10);

interface Row {
  id: string;
  status: string;
  stale: boolean;
  percentOfRange: boolean;
  rangeAgrees: boolean | null;
  estimatedPercent: number;
  reportedPercent: number | null;
  variance: number | null;
}
interface HistoryRow {
  itemCode: string;
  quantity: string;
  fromChainage: string | null;
  toChainage: string | null;
  action: string | null;
  source: string;
  note: string | null;
  observationId: string | null;
}

/**
 * Range-aware AI observations (backlog D2 part B, ADR 0006 revision 2): an observation that gives its percent over the
 * observed chainage range says the stretch is done (100) or not done (0). Accepting it adds or removes coverage over
 * that range through the range corrections of D1, with source ai_accepted.
 */
describe("AI observations over a chainage range", () => {
  let app: INestApplication;
  let pm: Agent;
  let key: string;
  let projectId: string;
  let wmmItem: string;
  /** WMM allocations of the four 2.5 km stretches, by start chainage. */
  const wmm = new Map<number, { id: string; locationNodeId: string }>();
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const photon = (body: object) => request(app.getHttpServer()).post("/api/v1/observations").set("authorization", `Bearer ${key}`).send(body);
  const list = async () => (await pm.get(url("/observations?status=all")).expect(200)).body as Row[];
  const history = async () => ((await pm.get(url("/progress-entries")).expect(200)).body as HistoryRow[]).filter((h) => h.itemCode === "B2");
  const covered = async () => {
    const linear = (await pm.get(url("/progress/linear")).expect(200)).body as { features: { features: { properties: { kind: string; layer: string; lane?: string; from: number; to: number } }[] } };
    return linear.features.features
      .filter((f) => f.properties.kind === "done" && f.properties.layer === "wmm")
      .map((f) => [f.properties.lane, f.properties.from, f.properties.to])
      .sort();
  };
  let n = 0;
  const obs = (stretch: number, over: object = {}) => ({
    idempotencyKey: `r-${Date.now()}-${n++}`,
    projectId,
    locationNodeId: wmm.get(stretch)!.locationNodeId,
    allocationId: wmm.get(stretch)!.id,
    layer: "wmm",
    confidence: 0.92,
    modelName: "photon-road",
    modelVersion: "1.4.0",
    capturedAt: new Date(Date.now() - 60_000).toISOString(),
    ...over,
  });

  beforeAll(async () => {
    app = await createTestApp();
    const admin = await loginAs(app, "admin@navkar.demo");
    pm = await loginAs(app, "pm@navkar.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-AI-RNG", name: "AI Range Road", vertical: "road", lengthM: 10_000 }).expect(201)).body.id;
    const pkg = ((await pm.get(url("/locations")).expect(200)).body as { id: string }[])[0]!.id;
    await pm.post(url(`/locations/${pkg}/split`)).send({ childType: "stretch", lengthM: 2500 }).expect(201);
    const file = await buildSampleBoq("road");
    const a = await pm.post(url("/boq/import/analyse")).attach("file", file, "boq.xlsx").expect(200);
    await pm.post(url("/boq/import/commit")).attach("file", file, "boq.xlsx").field({ headerRow: String(a.body.headerRow), mapping: JSON.stringify(a.body.mapping) }).expect(201);
    const items = (await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[];
    wmmItem = items.find((i) => i.code === "B2")!.id;
    await pm.post(url("/allocations/distribute")).send({ boqItemId: wmmItem, parentNodeId: pkg, nodeType: "stretch", layer: "wmm" }).expect(201);
    const allocs = (await pm.get(url("/allocations")).expect(200)).body as { id: string; boqItemId: string; locationNodeId: string; fromChainage: string }[];
    for (const x of allocs.filter((x) => x.boqItemId === wmmItem)) wmm.set(Number(x.fromChainage), x);
    // A straight 10 km alignment so the map can draw coverage.
    const coordinates = Array.from({ length: 101 }, (_, i): [number, number] => [76.6 + (i * 100 * Math.SQRT1_2) / 108_900, 12.3 + (i * 100 * Math.SQRT1_2) / 110_600]);
    await pm.put(url("/spatial/alignment")).send({ geometry: { type: "LineString", coordinates } }).expect(200);
    // The site reports WMM done from 2+000 to 3+000 on both sides (45000 m3 over four stretches: 500 m is 2250).
    await pm.post(url("/progress-entries")).send({ mode: "range", workDate: today, boqItemId: wmmItem, layer: "wmm", side: "both", fromChainage: 2000, toChainage: 3000 }).expect(201);
    key = (await admin.post("/api/v1/api-keys").send({ name: "Photon range test" }).expect(201)).body.key;
  });
  afterAll(async () => {
    await app.close();
  });

  it("refuses a percent of a range that is neither done nor not done, or without a range", async () => {
    const partial = await photon(obs(0, { fromChainage: 1000, toChainage: 1500, estimatedPercent: 60, percentOfRange: true })).expect(400);
    expect(JSON.stringify(partial.body)).toMatch(/100.*0|split/i);
    await photon(obs(0, { estimatedPercent: 100, percentOfRange: true })).expect(400);
    await photon(obs(0, { fromChainage: 1000, toChainage: 1500, estimatedPercent: 100, percentOfRange: true, stage: "completed" })).expect(400);
  });

  it("adds coverage over the observed range when the AI sees it done and the site does not", async () => {
    const sent = obs(0, { fromChainage: 1000, toChainage: 1500, estimatedPercent: 100, percentOfRange: true });
    const posted = await photon(sent).expect(201);
    const id = posted.body.observation.id as string;
    expect(posted.body.observation.percentOfRange).toBe(true);
    // A resend matches; the same key with the percent of the whole allocation is a different observation.
    await photon(sent).expect(200);
    await photon({ ...sent, percentOfRange: undefined }).expect(409);

    // The figures compare over the observed range: nothing reported there, the AI sees all of it done.
    const before = (await list()).find((o) => o.id === id)!;
    expect(before).toMatchObject({ percentOfRange: true, rangeAgrees: false, estimatedPercent: 100, reportedPercent: 0, variance: -100, stale: false });

    const accepted = await pm.post(url(`/observations/${id}/accept`)).expect(201);
    expect(Number(accepted.body.progressEntry.quantity)).toBe(2250);
    // Coverage is drawn per allocation, so the site's 2+000 to 3+000 shows as two pieces.
    expect(await covered()).toEqual([
      ["lhs", 1000, 1500],
      ["lhs", 2000, 2500],
      ["lhs", 2500, 3000],
      ["rhs", 1000, 1500],
      ["rhs", 2000, 2500],
      ["rhs", 2500, 3000],
    ]);
    const entry = (await history()).find((h) => h.observationId === id)!;
    expect(entry).toMatchObject({ source: "ai_accepted", action: "add" });
    expect([Number(entry.fromChainage), Number(entry.toChainage)]).toEqual([1000, 1500]);
    expect(Number(entry.quantity)).toBe(2250);
    expect((await list()).find((o) => o.id === id)).toMatchObject({ status: "accepted", reportedPercent: 100, rangeAgrees: true });
  });

  it("removes coverage over the observed range when the AI sees it not done, with a note naming the observation", async () => {
    const posted = await photon(obs(2500, { fromChainage: 2500, toChainage: 3000, estimatedPercent: 0, percentOfRange: true })).expect(201);
    const id = posted.body.observation.id as string;
    expect((await list()).find((o) => o.id === id)).toMatchObject({ reportedPercent: 100, variance: 100 });

    const accepted = await pm.post(url(`/observations/${id}/accept`)).expect(201);
    expect(Number(accepted.body.progressEntry.quantity)).toBe(-2250);
    expect(await covered()).toEqual([
      ["lhs", 1000, 1500],
      ["lhs", 2000, 2500],
      ["rhs", 1000, 1500],
      ["rhs", 2000, 2500],
    ]);
    const entry = (await history()).find((h) => h.observationId === id)!;
    expect(entry).toMatchObject({ source: "ai_accepted", action: "remove" });
    expect([Number(entry.fromChainage), Number(entry.toChainage)]).toEqual([2500, 3000]);
    expect(entry.note).toMatch(/AI observation accepted: 2\+500 to 3\+000 not done/);
    expect(entry.note).toContain("photon-road 1.4.0");
    // The site's own entry over that stretch stays in the history.
    expect((await history()).some((h) => h.source === "manual" && Number(h.fromChainage) === 2500 && h.action === "add")).toBe(true);
  });

  it("keeps stretches of one allocation apart: a newer observation of another stretch does not outdate an older one", async () => {
    const t = Date.now();
    const older = (await photon(obs(5000, { fromChainage: 5000, toChainage: 5500, estimatedPercent: 100, percentOfRange: true, capturedAt: new Date(t - 120_000).toISOString() })).expect(201)).body.observation.id;
    const newer = (await photon(obs(5000, { fromChainage: 6000, toChainage: 6500, estimatedPercent: 100, percentOfRange: true, capturedAt: new Date(t - 90_000).toISOString() })).expect(201)).body.observation.id;
    const overlapping = (await photon(obs(5000, { fromChainage: 6200, toChainage: 6800, estimatedPercent: 0, percentOfRange: true, capturedAt: new Date(t - 60_000).toISOString() })).expect(201)).body.observation.id;
    const rows = await list();
    expect(rows.find((o) => o.id === older)!.stale).toBe(false);
    expect(rows.find((o) => o.id === newer)!.stale).toBe(true);
    expect(rows.find((o) => o.id === overlapping)!.stale).toBe(false);
    await pm.post(url(`/observations/${older}/accept`)).expect(201);
    // Removing where nothing is covered changes nothing: accepted, without a progress entry.
    const none = await pm.post(url(`/observations/${overlapping}/accept`)).expect(201);
    expect(none.body.progressEntry).toBeNull();
    expect(await covered()).toContainEqual(["lhs", 5000, 5500]);
  });

  it("is outdated by later site work only where that work overlaps its range", async () => {
    const yesterday = new Date(Date.now() - 86_400_000 - 60_000).toISOString();
    const apart = (await photon(obs(7500, { fromChainage: 7500, toChainage: 8000, estimatedPercent: 100, percentOfRange: true, capturedAt: yesterday })).expect(201)).body.observation.id;
    const under = (await photon(obs(7500, { fromChainage: 9000, toChainage: 9500, estimatedPercent: 100, percentOfRange: true, capturedAt: yesterday })).expect(201)).body.observation.id;
    // The site reports 9+200 to 9+400 today, after both were captured.
    await pm.post(url("/progress-entries")).send({ mode: "range", workDate: today, boqItemId: wmmItem, layer: "wmm", side: "both", fromChainage: 9200, toChainage: 9400 }).expect(201);
    const rows = await list();
    expect(rows.find((o) => o.id === apart)!.stale).toBe(false);
    expect(rows.find((o) => o.id === under)!.stale).toBe(true);
    // A quantity without a range could be anywhere, so it outdates every observation of the allocation.
    await pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: wmm.get(7500)!.id, quantity: 10 }] }).expect(201);
    expect((await list()).find((o) => o.id === apart)!.stale).toBe(true);
  });

  it("is not the AI estimate of the whole allocation", async () => {
    const locations = (await pm.get(url("/progress/locations")).expect(200)).body as { locations: { code: string; fromChainage: string | null; ai: unknown }[] };
    expect(locations.locations.every((l) => l.ai === null || l.ai === undefined)).toBe(true);
  });
});
