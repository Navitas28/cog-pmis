import { type INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
import { createTestApp, importBoq, loginAs, siteDay } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/**
 * Progress as of a date (3D space Phase A): with `asOf`, the progress screens count only work done by that date,
 * so a replay of the project at a past month shows what was built then.
 */
describe("progress as of a date", () => {
  let app: INestApplication;
  let pm: Agent;
  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
  });
  afterAll(async () => {
    await app.close();
  });

  async function boqItems(projectId: string, kind: "building" | "road") {
    await importBoq(app, pm, projectId, await buildSampleBoq(kind));
    const items = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as { id: string; code: string; rate: string }[];
    return new Map(items.map((i) => [i.code, i]));
  }

  describe("locations", () => {
    let projectId: string;
    let floorId: string;
    let towerId: string;
    let allocationId: string;
    let rate: number;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
    const achieved = async (query: string, nodeId: string) => {
      const body = (await pm.get(url(`/progress/locations${query}`)).expect(200)).body as { asOf: string; locations: { id: string; achievedValue: string; percent: number | null }[] };
      return Number(body.locations.find((l) => l.id === nodeId)!.achievedValue);
    };

    beforeAll(async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-ASOF-B", name: "As-of Tower", vertical: "building" }).expect(201)).body.id;
      const site = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
      const block = (await pm.post(url("/locations")).send({ parentId: site, nodeType: "building", name: "Block A" }).expect(201)).body.id;
      towerId = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 1" }).expect(201)).body.id;
      floorId = (await pm.post(url("/locations")).send({ parentId: towerId, nodeType: "floor", name: "Floor 1" }).expect(201)).body.id;
      const item = (await boqItems(projectId, "building")).get("1.1.a")!;
      rate = Number(item.rate);
      allocationId = (await pm.post(url("/allocations")).send({ boqItemId: item.id, locationNodeId: floorId, quantity: 100 }).expect(201)).body.id;
      const record = (workDate: string, quantity: number, note?: string) =>
        pm.post(url("/progress-entries")).send({ mode: "allocations", workDate, note, entries: [{ allocationId, quantity }] }).expect(201);
      await record(siteDay(-40), 30);
      await record(siteDay(-20), 50);
      await record(siteDay(-5), -10, "Over-reported");
    });

    it("counts only work done by the date asked for, up the tree", async () => {
      expect(await achieved(`?asOf=${siteDay(-41)}`, floorId)).toBe(0);
      expect(await achieved(`?asOf=${siteDay(-40)}`, floorId)).toBeCloseTo(30 * rate, 2);
      expect(await achieved(`?asOf=${siteDay(-10)}`, towerId)).toBeCloseTo(80 * rate, 2);
      expect(await achieved(`?asOf=${siteDay(-5)}`, floorId)).toBeCloseTo(70 * rate, 2);
    });

    it("counts every entry without a date", async () => {
      expect(await achieved("", floorId)).toBeCloseTo(70 * rate, 2);
    });

    it("refuses a date that is not YYYY-MM-DD", async () => {
      await pm.get(url("/progress/locations?asOf=last-week")).expect(400);
    });
  });

  describe("linear", () => {
    let projectId: string;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
    type Feature = { properties: { kind: string; layer: string; lane?: string; from: number; to: number; percent?: number } };
    const linear = async (query: string) => ((await pm.get(url(`/progress/linear${query}`)).expect(200)).body as { features: { features: Feature[] } }).features.features;
    const covered = async (query: string) =>
      (await linear(query))
        .filter((f) => f.properties.kind === "done" && f.properties.layer === "wmm" && f.properties.lane === "lhs")
        .map((f) => [f.properties.from, f.properties.to])
        .sort((a, b) => a[0]! - b[0]!);
    const firstStretchPercent = async (query: string) => (await linear(query)).find((f) => f.properties.kind === "work" && f.properties.from === 0)!.properties.percent;

    beforeAll(async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-ASOF-R", name: "As-of Road", vertical: "road", lengthM: 10_000 }).expect(201)).body.id;
      const pkg = ((await pm.get(url("/locations")).expect(200)).body as { id: string }[])[0]!.id;
      await pm.post(url(`/locations/${pkg}/split`)).send({ childType: "stretch", lengthM: 2500 }).expect(201);
      const item = (await boqItems(projectId, "road")).get("B2")!;
      await pm.post(url("/allocations/distribute")).send({ boqItemId: item.id, parentNodeId: pkg, nodeType: "stretch", layer: "wmm" }).expect(201);
      const coordinates = Array.from({ length: 101 }, (_, i): [number, number] => [76.6 + (i * 100 * Math.SQRT1_2) / 108_900, 12.3 + (i * 100 * Math.SQRT1_2) / 110_600]);
      await pm.put(url("/spatial/alignment")).send({ geometry: { type: "LineString", coordinates } }).expect(200);
      const send = (body: object) => pm.post(url("/progress-entries")).send({ mode: "range", boqItemId: item.id, layer: "wmm", side: "both", ...body }).expect(201);
      // Recorded in this order; the third is back-dated before the correction, but was recorded after it.
      await send({ workDate: siteDay(-30), fromChainage: 0, toChainage: 2000 });
      await send({ workDate: siteDay(-5), fromChainage: 500, toChainage: 1000, action: "remove", note: "Failed density test" });
      await send({ workDate: siteDay(-20), fromChainage: 600, toChainage: 700 });
    });

    it("draws only coverage done by the date asked for, ignoring a later range correction", async () => {
      expect(await covered(`?asOf=${siteDay(-31)}`)).toEqual([]);
      expect(await covered(`?asOf=${siteDay(-25)}`)).toEqual([[0, 2000]]);
      expect(await covered(`?asOf=${siteDay(-10)}`)).toEqual([[0, 2000]]);
      expect(await firstStretchPercent(`?asOf=${siteDay(-25)}`)).toBe(80);
    });

    it("applies range entries in the order they were recorded, not by date of work", async () => {
      const all = [
        [0, 500],
        [600, 700],
        [1000, 2000],
      ];
      expect(await covered(`?asOf=${siteDay(-5)}`)).toEqual(all);
      expect(await covered("")).toEqual(all);
      expect(await firstStretchPercent("")).toBe(64);
    });

    it("refuses a date that is not YYYY-MM-DD", async () => {
      await pm.get(url("/progress/linear?asOf=2026-1-1")).expect(400);
    });
  });
});
