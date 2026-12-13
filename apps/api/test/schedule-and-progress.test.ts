import { type INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSampleBoq } from "../src/boq/sample-boq";
import { buildSampleBuildingSchedule, buildSampleRoadScheduleXml } from "../src/schedule/sample-schedule";
import { createTestApp, dryRunImport, importBoq, importThroughEngine, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

const today = new Date().toISOString().slice(0, 10);

async function importSampleBoq(app: INestApplication, pm: Agent, projectId: string, kind: "building" | "road") {
  await importBoq(app, pm, projectId, await buildSampleBoq(kind));
  const items = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as { id: string; code: string; quantity: string; rate: string }[];
  return new Map(items.map((i) => [i.code, i]));
}

describe("schedule, baseline and progress", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
  });
  afterAll(async () => {
    await app.close();
  });

  describe("building", () => {
    let projectId: string;
    let siteNodeId: string;
    let floor1Id: string;
    let towerId: string;
    let items: Map<string, { id: string; code: string; quantity: string; rate: string }>;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;

    beforeAll(async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-SCH", name: "Schedule Tower", vertical: "building", startDate: "2026-09-01", endDate: "2027-06-30" }).expect(201)).body.id;
      siteNodeId = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
      const block = (await pm.post(url("/locations")).send({ parentId: siteNodeId, nodeType: "building", name: "Block A" }).expect(201)).body.id;
      towerId = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 1" }).expect(201)).body.id;
      floor1Id = (await pm.post(url("/locations")).send({ parentId: towerId, nodeType: "floor", name: "Floor 1" }).expect(201)).body.id;
      await pm.post(url(`/locations/${floor1Id}/duplicate`)).send({ times: 4 }).expect(201);
      items = await importSampleBoq(app, pm, projectId, "building");
      for (const code of ["2.2", "2.3"]) await pm.post(url("/allocations/distribute")).send({ boqItemId: items.get(code)!.id, parentNodeId: towerId, nodeType: "floor" }).expect(201);
      await pm.post(url("/allocations")).send({ boqItemId: items.get("1.1.a")!.id, locationNodeId: siteNodeId, quantity: 1850 }).expect(201);
    });

    it("checks the sample Excel schedule: header under a title row, day-first dates, links resolved, no errors", async () => {
      const file = await buildSampleBuildingSchedule();
      const { analysis, batch, rows } = await dryRunImport(pm, url("/imports/activity"), file, "programme.xlsx");
      expect(analysis.reader).toBe("excel");
      expect(analysis.headerRow).toBe(2);
      expect(analysis.mapping).toEqual({ wbs: 0, name: 1, plannedStart: 2, plannedFinish: 3, predecessors: 4, location: 5, boqItems: 6, owner: 7 });
      expect(batch.counts).toEqual({ create: 21, update: 0, skip: 0, error: 0 });
      expect(rows.find((r) => r.businessKey === "1.1")!.values).toMatchObject({ plannedStart: "2026-09-01", plannedFinish: "2026-09-30", boqItems: "1.1, 1.2", owner: "Ravi Kumar" });
      expect(rows.find((r) => r.businessKey === "2.3")!.values).toMatchObject({ name: "Floor 3 structure", location: "Tower 1 > Floor 3" });
      // The summary spans its activities.
      expect(rows.find((r) => r.businessKey === "1")!.values).toMatchObject({ plannedStart: "2026-09-01", plannedFinish: "2026-10-11" });
      // Blockwork items are not assigned to locations yet: a warning, not an error.
      expect(batch.warnings).toContain("Row 14: BOQ items 3.1 and 3.2 have no quantity assigned at Tower 1 > Floor 1 yet, so activity 3.1 has no value.");
    });

    it("keeps a location or item the project does not have yet as pending linked work instead of stopping the row", async () => {
      const ExcelJS = (await import("exceljs")).default;
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Plan");
      ws.addRow(["WBS", "Activity", "Start", "Finish", "Location", "BOQ items"]);
      ws.addRow(["1", "Slab", "01-10-2026", "10-10-2026", "Tower 9 > Floor 1", "2.2"]);
      ws.addRow(["2", "Steel", "01-10-2026", "10-10-2026", "Floor 1", "9.9"]);
      const file = Buffer.from(await wb.xlsx.writeBuffer());
      const { batch, rows } = await dryRunImport(pm, url("/imports/activity"), file, "pending.xlsx");
      expect(batch.counts).toEqual({ create: 2, update: 0, skip: 0, error: 0 });
      expect(rows.map((r) => [r.rowNumber, r.issues, r.values.location, r.values.boqItems])).toEqual([
        [2, [], "Tower 9 > Floor 1", "2.2"],
        [3, [], "Floor 1", "9.9"],
      ]);
      expect(batch.warnings).toEqual(
        expect.arrayContaining([
          'Row 2: Location "Tower 9 > Floor 1" is not in the project yet. Activity 1 keeps it as pending linked work and links to the work there once it is added.',
          "Row 3: BOQ item 9.9 is not in the project yet. Activity 2 keeps it as pending linked work and links to its work once it is added.",
        ]),
      );
    });

    it("imports, and a second import of the same file changes nothing instead of duplicating", async () => {
      const file = await buildSampleBuildingSchedule();
      const first = await importThroughEngine(pm, url("/imports/activity"), file, "programme.xlsx");
      expect(first.counts).toEqual({ create: 21, update: 0, skip: 0, error: 0 });
      const again = await importThroughEngine(pm, url("/imports/activity"), file, "programme.xlsx");
      expect(again.counts).toEqual({ create: 0, update: 0, skip: 21, error: 0 });
      const acts = (await pm.get(url("/activities")).expect(200)).body as { wbs: string; depth: number; linkCount: number; value: string; predecessors: string[]; isSummary: boolean; owner: string | null }[];
      expect(acts).toHaveLength(21);
      expect(acts.find((a) => a.wbs === "2")).toMatchObject({ isSummary: true, depth: 0 });
      expect(acts.find((a) => a.wbs === "2.3")).toMatchObject({ depth: 1, linkCount: 2, owner: "Suresh Naik" });
      // Floor 1 structure: 1/5 of RCC 2.2 (1240 m3 x 7750) and of steel 2.3 (148 MT x 71500).
      expect(Number(acts.find((a) => a.wbs === "2.1")!.value)).toBeCloseTo(248 * 7750 + 29.6 * 71500, 0);
      expect(acts.find((a) => a.wbs === "3.2")!.predecessors).toEqual(["2.2FS+14d", "3.1"]);
      expect(acts.find((a) => a.wbs === "1.2")!.predecessors).toEqual(["1.1FS-5d"]);
    });

    it("does not let a site engineer import a schedule or freeze a baseline", async () => {
      await site.post(url("/imports/activity")).attach("file", await buildSampleBuildingSchedule(), "p.xlsx").expect(403);
      await site.post(url("/baselines")).send({}).expect(403);
    });

    it("freezes a baseline whose planned value is the value of the linked work", async () => {
      const b = await pm.post(url("/baselines")).send({ name: "Contract baseline" }).expect(201);
      // Linked: excavation 1.1.a (1850 x 290), RCC 2.2 and steel 2.3 over all floors.
      const expected = 1850 * 290 + 1240 * 7750 + 148 * 71500;
      expect(Number(b.body.plannedValue)).toBeCloseTo(expected, 0);
      await pm.post(url("/baselines")).send({ name: "Contract baseline" }).expect(409);
      const list = (await pm.get(url("/baselines")).expect(200)).body;
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({ name: "Contract baseline", active: true, start: "2026-09-01" });
    });

    it("shows the planned S-curve rising to 100% of the baseline", async () => {
      const c = (await pm.get(url("/progress/curve")).expect(200)).body;
      expect(c.baseline.name).toBe("Contract baseline");
      expect(c.months[0].month).toBe("2026-09");
      const last = c.months.at(-1);
      expect(last.plannedPercent).toBe(100);
      expect(Number(last.plannedCum)).toBeCloseTo(Number(c.totalPlanned), 0);
      // September: excavation 1.1.a fully (30 of 30 days) and PCC has no allocation, so no value.
      expect(Number(c.months[0].planned)).toBeCloseTo(1850 * 290, 0);
      expect(c.achievedPercentToDate).toBe(0);
    });

    it("keeps a baseline allocation from being removed", async () => {
      const allocs = (await pm.get(url(`/allocations?locationNodeId=${siteNodeId}`)).expect(200)).body as { id: string; itemCode: string }[];
      const exc = allocs.find((a) => a.itemCode === "1.1.a")!;
      await pm.delete(url(`/allocations/${exc.id}`)).expect(409);
    });

    let floor1Rcc: string;
    let floor1Steel: string;
    it("records progress on a floor by stage and by quantity, and project progress and the S-curve move", async () => {
      const allocs = (await pm.get(url(`/allocations?locationNodeId=${floor1Id}`)).expect(200)).body as { id: string; itemCode: string }[];
      floor1Rcc = allocs.find((a) => a.itemCode === "2.2")!.id;
      floor1Steel = allocs.find((a) => a.itemCode === "2.3")!.id;
      const r = await pm
        .post(url("/progress-entries"))
        .send({ mode: "allocations", workDate: today, entries: [{ allocationId: floor1Rcc, stage: "started" }, { allocationId: floor1Steel, quantity: 10 }] })
        .expect(201);
      expect(r.body.entries.map((e: { quantity: string }) => Number(e.quantity))).toEqual([124, 10]);

      const achieved = 124 * 7750 + 10 * 71500;
      const loc = (await pm.get(url("/progress/locations")).expect(200)).body;
      expect(loc.basis).toBe("value");
      const byId = new Map(loc.locations.map((l: { id: string }) => [l.id, l]));
      expect((byId.get(floor1Id) as { percent: number }).percent).toBeCloseTo((achieved / (248 * 7750 + 29.6 * 71500)) * 100, 2);
      expect((byId.get(towerId) as { percent: number }).percent).toBeCloseTo((achieved / (1240 * 7750 + 148 * 71500)) * 100, 2);

      const curve = (await pm.get(url("/progress/curve")).expect(200)).body;
      const total = 1850 * 290 + 1240 * 7750 + 148 * 71500;
      expect(curve.achievedPercentToDate).toBeCloseTo((achieved / total) * 100, 1);
      const now = curve.months.find((m: { month: string }) => m.month === today.slice(0, 7));
      expect(Number(now.achievedCum)).toBeCloseTo(achieved, 0);

      const project = ((await pm.get("/api/v1/projects").expect(200)).body as { id: string; progressPercent: number }[]).find((p) => p.id === projectId)!;
      expect(project.progressPercent).toBeCloseTo((achieved / total) * 100, 1);
    });

    it("never lets progress pass the allocated quantity or go back without a reason", async () => {
      const send = (body: object) => pm.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, ...body });
      await send({ entries: [{ allocationId: floor1Rcc, stage: "started" }] }).expect(409);
      await send({ entries: [{ allocationId: floor1Steel, quantity: 20 }] }).expect(409);
      await send({ entries: [{ allocationId: floor1Steel, quantity: -2 }] }).expect(400);
      await send({ entries: [{ allocationId: floor1Steel, quantity: -2 }], note: "Double counted on Monday" }).expect(201);
      await send({ entries: [{ allocationId: floor1Steel, quantity: 1 }], workDate: "2099-01-01" }).expect(400);
      const entries = (await pm.get(url(`/progress-entries?allocationId=${floor1Steel}`)).expect(200)).body as { quantity: string; note: string | null; author: string }[];
      expect(entries.map((e) => Number(e.quantity))).toEqual([-2, 10]);
      expect(entries[0]).toMatchObject({ note: "Double counted on Monday", author: "Vikram Shetty" });
    });

    it("keeps other tenants out", async () => {
      await other.get(url("/activities")).expect(404);
      await other.get(url("/progress/curve")).expect(404);
      await other.post(url("/progress-entries")).send({ mode: "allocations", workDate: today, entries: [{ allocationId: floor1Steel, quantity: 1 }] }).expect(404);
    });
  });

  it("lets a site engineer record progress on a project they belong to", async () => {
    const projects = (await site.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    const wfr = projects.find((p) => p.code === "WFR-01")!;
    const allocs = (await site.get(`/api/v1/projects/${wfr.id}/allocations`).expect(200)).body as { id: string; quantity: string; doneQuantity: string }[];
    const open = allocs.find((a) => Number(a.doneQuantity) + 1 <= Number(a.quantity))!;
    const r = await site.post(`/api/v1/projects/${wfr.id}/progress-entries`).send({ mode: "allocations", workDate: today, entries: [{ allocationId: open.id, quantity: 1 }] }).expect(201);
    expect(r.body.entries).toHaveLength(1);
  });

  describe("road", () => {
    let projectId: string;
    let items: Map<string, { id: string; code: string; quantity: string; rate: string }>;
    const url = (p: string) => `/api/v1/projects/${projectId}${p}`;

    beforeAll(async () => {
      projectId = (await pm.post("/api/v1/projects").send({ code: "T-RSCH", name: "Schedule Road", vertical: "road", lengthM: 10_000 }).expect(201)).body.id;
      const pkg = ((await pm.get(url("/locations")).expect(200)).body as { id: string }[])[0]!.id;
      await pm.post(url(`/locations/${pkg}/split`)).send({ childType: "stretch", lengthM: 2500 }).expect(201);
      items = await importSampleBoq(app, pm, projectId, "road");
      await pm.post(url("/allocations/distribute")).send({ boqItemId: items.get("B1")!.id, parentNodeId: pkg, nodeType: "stretch", layer: "gsb" }).expect(201);
    });

    it("imports the MS Project XML sample and freezes a baseline", async () => {
      const file = buildSampleRoadScheduleXml();
      const { analysis, batch, rows, id } = await dryRunImport(pm, url("/imports/activity"), file, "programme.xml");
      expect(analysis.reader).toBe("msproject");
      expect(analysis.mapping).toMatchObject({ externalId: 0, wbs: 1, name: 2, plannedStart: 3, plannedFinish: 4, predecessors: 5, owner: 6, location: 7, boqItems: 8 });
      expect(batch.counts.error).toBe(0);
      expect(rows.find((r) => r.businessKey === "2.2")!.values).toMatchObject({ location: "P1-ST1", boqItems: "B1" });
      await pm.post(`/api/v1/imports/batches/${id}/commit`).expect(200);
      const acts = (await pm.get(url("/activities")).expect(200)).body as { wbs: string; linkCount: number }[];
      expect(acts.find((a) => a.wbs === "2.2")!.linkCount).toBe(1);
      const b = await pm.post(url("/baselines")).send({}).expect(201);
      expect(b.body.name).toBe("Baseline 1");
      expect(Number(b.body.plannedValue)).toBeCloseTo(37200 * 1650, 0);
    });

    it("splits a chainage range over stretches and never counts a stretch twice", async () => {
      const send = (body: object) => pm.post(url("/progress-entries")).send({ mode: "range", workDate: today, boqItemId: items.get("B1")!.id, layer: "gsb", ...body });
      const first = await send({ fromChainage: 0, toChainage: 3000, side: "both" }).expect(201);
      // 37200 m3 over four 2.5 km stretches: 9300 each.
      expect(first.body.entries.map((e: { quantity: string; fromChainage: string; toChainage: string }) => [Number(e.quantity), Number(e.fromChainage), Number(e.toChainage)])).toEqual([
        [9300, 0, 2500],
        [1860, 2500, 3000],
      ]);
      // Left side only from 2+000 to 3+500: only 3+000 to 3+500 is new, and one side is half the width.
      const second = await send({ fromChainage: 2000, toChainage: 3500, side: "lhs" }).expect(201);
      expect(second.body.entries.map((e: { quantity: string }) => Number(e.quantity))).toEqual([930]);
      await send({ fromChainage: 0, toChainage: 2500, side: "rhs" }).expect(409);
      await send({ fromChainage: 0, toChainage: 1000, side: "both", layer: "wmm" }).expect(400);
      await send({ fromChainage: 1000, toChainage: 500, side: "both" }).expect(400);
    });

    it("removes coverage over a range with a reason, keeping both entries in the history (backlog D1)", async () => {
      const pkg = ((await pm.get(url("/locations")).expect(200)).body as { id: string }[])[0]!.id;
      await pm.post(url("/allocations/distribute")).send({ boqItemId: items.get("B2")!.id, parentNodeId: pkg, nodeType: "stretch", layer: "wmm" }).expect(201);
      // A straight 10 km alignment so the map can draw coverage.
      const coordinates = Array.from({ length: 101 }, (_, i): [number, number] => [76.6 + (i * 100 * Math.SQRT1_2) / 108_900, 12.3 + (i * 100 * Math.SQRT1_2) / 110_600]);
      await pm.put(url("/spatial/alignment")).send({ geometry: { type: "LineString", coordinates } }).expect(200);
      const send = (body: object) => pm.post(url("/progress-entries")).send({ mode: "range", workDate: today, boqItemId: items.get("B2")!.id, layer: "wmm", side: "both", ...body });
      // 45000 m3 over four 2.5 km stretches: 11250 each, so 500 m is 2250.
      await send({ fromChainage: 2000, toChainage: 3000 }).expect(201);
      await send({ fromChainage: 2500, toChainage: 3000, action: "remove" }).expect(400);
      const removed = await send({ fromChainage: 2500, toChainage: 3000, action: "remove", note: "Failed density test, to be relaid" }).expect(201);
      expect(removed.body.entries.map((e: { quantity: string; fromChainage: string; toChainage: string; action: string }) => [Number(e.quantity), Number(e.fromChainage), Number(e.toChainage), e.action])).toEqual([[-2250, 2500, 3000, "remove"]]);
      // Nothing is covered there any more, so a second removal changes nothing.
      await send({ fromChainage: 2500, toChainage: 3000, action: "remove", note: "Again" }).expect(409);

      const allocs = (await pm.get(url("/allocations")).expect(200)).body as { boqItemId: string; fromChainage: string; doneQuantity: string }[];
      const done = allocs.filter((a) => a.boqItemId === items.get("B2")!.id).map((a) => [Number(a.fromChainage), Number(a.doneQuantity)]);
      expect(done).toEqual([
        [0, 2250],
        [2500, 0],
        [5000, 0],
        [7500, 0],
      ]);

      const linear = (await pm.get(url("/progress/linear")).expect(200)).body as { features: { features: { properties: { kind: string; layer: string; lane?: string; from: number; to: number } }[] } };
      const covered = linear.features.features.filter((f) => f.properties.kind === "done" && f.properties.layer === "wmm").map((f) => [f.properties.lane, f.properties.from, f.properties.to]);
      expect(covered.sort()).toEqual([
        ["lhs", 2000, 2500],
        ["rhs", 2000, 2500],
      ]);

      const history = (await pm.get(url("/progress-entries")).expect(200)).body as { itemCode: string; quantity: string; fromChainage: string; toChainage: string; action: string | null; note: string | null }[];
      const b2 = history.filter((h) => h.itemCode === "B2").map((h) => [h.action, Number(h.fromChainage), Number(h.toChainage), Number(h.quantity), h.note]);
      expect(b2[0]).toEqual(["remove", 2500, 3000, -2250, "Failed density test, to be relaid"]);
      expect(b2.slice(1).sort()).toEqual([
        ["add", 2000, 2500, 2250, null],
        ["add", 2500, 3000, 2250, null],
      ]);

      // The removed stretch can be reported again.
      const again = await send({ fromChainage: 2000, toChainage: 3000 }).expect(201);
      expect(again.body.entries.map((e: { quantity: string }) => Number(e.quantity))).toEqual([2250]);
    });
  });
});
