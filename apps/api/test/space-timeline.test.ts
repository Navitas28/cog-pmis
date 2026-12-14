import { type INestApplication } from "@nestjs/common";
import { type SpaceTimeline, spaceTimelineSchema } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
import { createTestApp, importBoq, loginAs, siteDay, siteToday } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

type Range = [number, number];
type LinearFeature = { properties: { kind: string; layer: string | null; lane?: "lhs" | "rhs"; from: number; to: number } };

/** Sorted, merged [from, to) ranges; touching ranges merge. */
function merge(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
const lengthOf = (ranges: Range[], from: number, to: number) => ranges.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0);

interface LocationRow {
  id: string;
  percent: number | null;
  plannedPercent: number | null;
  ai: { percent: number; reportedPercent: number; variance: number } | null;
}

/**
 * GET /projects/:id/space/timeline (3D space Phase A): every frame of the time slider shows the project exactly as the
 * progress screens show it as of the frame date, so scrubbing replays what was built and what was planned by then.
 */
describe("space timeline", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let other: Agent;
  let building: string;
  let road: string;

  const timeline = async (agent: Agent, projectId: string) => spaceTimelineSchema.parse((await agent.get(`/api/v1/projects/${projectId}/space/timeline`).expect(200)).body);
  const locations = async (projectId: string, query = "") =>
    ((await pm.get(`/api/v1/projects/${projectId}/progress/locations${query}`).expect(200)).body as { hasPlan: boolean; locations: LocationRow[] });
  const nodeFigures = (rows: LocationRow[]) => rows.map((l) => ({ id: l.id, percent: l.percent, plannedPercent: l.plannedPercent })).sort((a, b) => a.id.localeCompare(b.id));
  /** Done stretches per "layer|lane" as progress/linear draws them, merged over the layer's allocations. */
  const linearCoverage = async (projectId: string, query = "") => {
    const features = ((await pm.get(`/api/v1/projects/${projectId}/progress/linear${query}`).expect(200)).body as { features: { features: LinearFeature[] } }).features.features;
    const out = new Map<string, Range[]>();
    for (const f of features) {
      if (f.properties.kind !== "done") continue;
      const k = `${f.properties.layer}|${f.properties.lane}`;
      out.set(k, [...(out.get(k) ?? []), [f.properties.from, f.properties.to]]);
    }
    return new Map([...out].map(([k, r]) => [k, merge(r)]));
  };
  const timelineCoverage = (frame: SpaceTimeline["frames"][number]) => new Map(frame.lanes.filter((l) => l.covered.length).map((l) => [`${l.layer}|${l.lane}`, l.covered]));
  const frameNodes = (t: SpaceTimeline, date: string) => [...t.frames.find((f) => f.date === date)!.nodes].sort((a, b) => a.id.localeCompare(b.id));

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    [pm, other] = await Promise.all(["pm@navkar.demo", "owner@otherco.demo"].map((e) => loginAs(app, e)));
    building = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id;
    road = (await db.query(`select id from projects where code = 'SH17-W'`)).rows[0].id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe("building", () => {
    it("has a frame at today equal to progress/locations without a date", async () => {
      const t = await timeline(pm, building);
      expect(t.today).toBe(siteToday());
      expect(frameNodes(t, t.today)).toEqual(nodeFigures((await locations(building)).locations));
    });

    it("has every frame equal to progress/locations as of the frame date, on every node", async () => {
      const t = await timeline(pm, building);
      expect(t.hasPlan).toBe((await locations(building)).hasPlan);
      for (const frame of t.frames) expect(frameNodes(t, frame.date), frame.date).toEqual(nodeFigures((await locations(building, `?asOf=${frame.date}`)).locations));
      expect(t.frames.every((f) => f.lanes.length === 0)).toBe(true);
    });

    it("has a frame at each month end from the first planned or recorded date to the later of today and the plan finish, plus today", async () => {
      const span = (
        await db.query(
          `select to_char(min(ba.planned_start), 'YYYY-MM-DD') as first, to_char(max(ba.planned_finish), 'YYYY-MM-DD') as last
           from baseline_activities ba join baselines b on b.id = ba.baseline_id where b.project_id = $1 and b.active`,
          [building],
        )
      ).rows[0] as { first: string; last: string };
      const firstWork = (await db.query(`select to_char(min(work_date), 'YYYY-MM-DD') as d from progress_entries where project_id = $1`, [building])).rows[0].d as string;
      const dates = (await timeline(pm, building)).frames.map((f) => f.date);
      expect(dates).toEqual([...new Set(dates)].sort());
      expect(dates).toContain(siteToday());
      const ends = dates.filter((d) => d !== siteToday());
      const first = firstWork < span.first ? firstWork : span.first;
      const last = span.last > siteToday() ? span.last : siteToday();
      expect(ends[0]!.slice(0, 7)).toBe(first.slice(0, 7));
      expect(ends[ends.length - 1]!.slice(0, 7)).toBe(last.slice(0, 7));
      for (const d of ends) expect(new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).getUTCDate(), d).toBe(1);
      expect(ends.length).toBe((Number(last.slice(0, 4)) - Number(first.slice(0, 4))) * 12 + Number(last.slice(5, 7)) - Number(first.slice(5, 7)) + 1);
    });

    it("gives the latest AI figures once, as progress/locations does", async () => {
      const t = await timeline(pm, building);
      const expected = (await locations(building)).locations
        .filter((l) => l.ai)
        .map((l) => ({ id: l.id, percent: l.ai!.percent, reportedPercent: l.ai!.reportedPercent, variance: l.ai!.variance }));
      expect([...t.ai].sort((a, b) => a.id.localeCompare(b.id))).toEqual(expected.sort((a, b) => a.id.localeCompare(b.id)));
    });

    it("has one frame, today, with nothing to measure, for a project without plan or progress", async () => {
      const projectId = (await pm.post("/api/v1/projects").send({ code: "T-TL-EMPTY", name: "Timeline Empty", vertical: "building" }).expect(201)).body.id;
      const site = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
      expect(await timeline(pm, projectId)).toEqual({ today: siteToday(), hasPlan: false, frames: [{ date: siteToday(), nodes: [{ id: site, percent: null, plannedPercent: null }], lanes: [] }], ai: [] });
    });
  });

  describe("road", () => {
    it("has every frame's coverage equal to progress/linear as of the frame date, per layer and lane", async () => {
      const t = await timeline(pm, road);
      for (const frame of t.frames) expect(timelineCoverage(frame), frame.date).toEqual(await linearCoverage(road, `?asOf=${frame.date}`));
      expect(timelineCoverage(t.frames.find((f) => f.date === t.today)!)).toEqual(await linearCoverage(road));
    });

    it("has a lane for every pack layer on each side, and node frames equal to progress/locations", async () => {
      const t = await timeline(pm, road);
      const today = t.frames.find((f) => f.date === t.today)!;
      expect(today.lanes.map((l) => `${l.layer}|${l.lane}`)).toEqual(["subgrade", "gsb", "wmm", "dbm", "bc"].flatMap((l) => [`${l}|lhs`, `${l}|rhs`]));
      expect(frameNodes(t, t.today)).toEqual(nodeFigures((await locations(road)).locations));
    });

    it("plans each allocation's planned share from its from-chainage, the whole road once the plan is finished", async () => {
      const t = await timeline(pm, road);
      const last = t.frames[t.frames.length - 1]!;
      for (const l of last.lanes) expect(l.planned, `${l.layer}|${l.lane}`).toEqual([[0, 24_000]]);
      // Mid-plan, the planned stretches weigh into each stretch's planned percent as progress/locations gives it.
      const mid = t.frames[Math.floor(t.frames.length / 2)]!;
      const planned = (await locations(road, `?asOf=${mid.date}`)).locations;
      const allocs = (
        await db.query(
          `select a.location_node_id as node, a.layer, a.from_chainage::float8 as "from", a.to_chainage::float8 as "to", (a.quantity * b.rate)::float8 as value
           from allocations a join boq_items b on b.id = a.boq_item_id where a.project_id = $1`,
          [road],
        )
      ).rows as { node: string; layer: string | null; from: number; to: number; value: number }[];
      const byNode = Map.groupBy(allocs, (a) => a.node);
      let checked = 0;
      for (const [node, list] of byNode) {
        if (list.some((a) => a.layer === null)) continue;
        const share = (a: (typeof list)[number], lane: "lhs" | "rhs") => lengthOf(mid.lanes.find((l) => l.layer === a.layer && l.lane === lane)!.planned, a.from, a.to) / (a.to - a.from);
        const value = list.reduce((s, a) => s + a.value, 0);
        const plannedValue = list.reduce((s, a) => s + a.value * share(a, "lhs"), 0);
        expect(list.every((a) => share(a, "lhs") === share(a, "rhs"))).toBe(true);
        expect((plannedValue / value) * 100).toBeCloseTo(planned.find((l) => l.id === node)!.plannedPercent!, 2);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
    });

    it("replays a range correction in the order it was recorded, as progress/linear does", async () => {
      const projectId = (await pm.post("/api/v1/projects").send({ code: "T-TL-R", name: "Timeline Road", vertical: "road", lengthM: 10_000 }).expect(201)).body.id;
      const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
      const pkg = ((await pm.get(url("/locations")).expect(200)).body as { id: string }[])[0]!.id;
      await pm.post(url(`/locations/${pkg}/split`)).send({ childType: "stretch", lengthM: 2500 }).expect(201);
      await importBoq(app, pm, projectId, await buildSampleBoq("road"));
      const item = ((await pm.get(url("/boq")).expect(200)).body as { id: string; code: string }[]).find((i) => i.code === "B2")!;
      await pm.post(url("/allocations/distribute")).send({ boqItemId: item.id, parentNodeId: pkg, nodeType: "stretch", layer: "wmm" }).expect(201);
      const coordinates = Array.from({ length: 101 }, (_, i): [number, number] => [76.6 + (i * 100 * Math.SQRT1_2) / 108_900, 12.3 + (i * 100 * Math.SQRT1_2) / 110_600]);
      await pm.put(url("/spatial/alignment")).send({ geometry: { type: "LineString", coordinates } }).expect(200);
      const send = (body: object) => pm.post(url("/progress-entries")).send({ mode: "range", boqItemId: item.id, layer: "wmm", ...body }).expect(201);
      // Recorded in this order; the last is back-dated before the correction, but recorded after it.
      await send({ workDate: siteDay(-70), fromChainage: 0, toChainage: 2000, side: "both" });
      await send({ workDate: siteDay(-40), fromChainage: 3000, toChainage: 4000, side: "lhs" });
      await send({ workDate: siteDay(-5), fromChainage: 500, toChainage: 1000, side: "both", action: "remove", note: "Failed density test" });
      await send({ workDate: siteDay(-20), fromChainage: 600, toChainage: 700, side: "both" });

      const t = await timeline(pm, projectId);
      expect(t.hasPlan).toBe(false);
      for (const frame of t.frames) expect(timelineCoverage(frame), frame.date).toEqual(await linearCoverage(projectId, `?asOf=${frame.date}`));
      const lane = (date: string, side: "lhs" | "rhs") => t.frames.find((f) => f.date === date)!.lanes.find((l) => l.layer === "wmm" && l.lane === side)!;
      expect(lane(t.today, "lhs").covered).toEqual([[0, 500], [600, 700], [1000, 2000], [3000, 4000]]);
      expect(lane(t.today, "rhs").covered).toEqual([[0, 500], [600, 700], [1000, 2000]]);
      expect(lane(t.today, "rhs").planned).toEqual([]);
      const beforeCorrection = t.frames.filter((f) => f.date >= siteDay(-40) && f.date < siteDay(-5)).at(-1);
      expect(lane(beforeCorrection!.date, "lhs").covered).toEqual([[0, 2000], [3000, 4000]]);
      expect(t.frames[0]!.date.slice(0, 7)).toBe(siteDay(-70).slice(0, 7));
    });
  });

  it("is not found for a project of another company", async () => {
    await other.get(`/api/v1/projects/${building}/space/timeline`).expect(404);
    await other.get(`/api/v1/projects/${road}/space/timeline`).expect(404);
  });
});
