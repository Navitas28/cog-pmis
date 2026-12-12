import { type INestApplication } from "@nestjs/common";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Month {
  month: string;
  planned: string;
}

/**
 * Cost loading curves and link weights (backlog C6, ADR 0005 addendum).
 * One allocation worth 1000 is linked to two activities: shuttering over January and February (59 days) and casting
 * over March. January is 31 of shuttering's 59 days.
 */
describe("cost loading curves", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let projectId: string;
  let itemId: string;
  let allocationId: string;
  let shuttering: string;
  let casting: string;
  let plan: Buffer;
  const url = (p: string) => `/api/v1/projects/${projectId}${p}`;
  const months = async (baselineId?: string) => {
    const c = (await pm.get(url(`/progress/curve${baselineId ? `?baselineId=${baselineId}` : ""}`)).expect(200)).body as { baseline: { id: string }; months: Month[] };
    return { baselineId: c.baseline.id, planned: Object.fromEntries(c.months.filter((m) => Number(m.planned) > 0).map((m) => [m.month, Number(m.planned)])) };
  };
  const freeze = async (name: string) => (await pm.post(url("/baselines")).send({ name }).expect(201)).body as { id: string; plannedValue: string };

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-CURVE", name: "Curve Tower", vertical: "building", startDate: "2026-01-01", endDate: "2026-12-31" }).expect(201)).body.id;
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site" }).expect(201)).body.id;
    itemId = (await pm.post(url("/boq/items")).send({ name: "RCC slab", unit: "cum", quantity: 100, rate: 10 }).expect(201)).body.id;
    await pm.patch(url(`/boq/items/${itemId}`)).send({ category: "structure" }).expect(200);
    const code = (await pm.get(url("/boq")).expect(200)).body.find((i: { id: string }) => i.id === itemId).code as string;
    allocationId = (await pm.post(url("/allocations")).send({ boqItemId: itemId, locationNodeId: siteNode, quantity: 100 }).expect(201)).body.id;

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Plan");
    ws.addRow(["WBS", "Activity", "Start", "Finish", "Location", "BOQ items"]);
    ws.addRow(["1", "Shuttering", "2026-01-01", "2026-02-28", "Main site", code]);
    ws.addRow(["2", "Casting", "2026-03-01", "2026-03-31", "Main site", code]);
    plan = Buffer.from(await wb.xlsx.writeBuffer());
    await pm.post(url("/schedule/import/commit")).attach("file", plan, "plan.xlsx").expect(201);
    const acts = (await pm.get(url("/activities")).expect(200)).body as { id: string; wbs: string }[];
    shuttering = acts.find((a) => a.wbs === "1")!.id;
    casting = acts.find((a) => a.wbs === "2")!.id;
  });
  afterAll(async () => {
    await app.close();
  });

  let contract: string;

  it("splits an allocation evenly and loads it linearly by default", async () => {
    contract = (await freeze("Contract baseline")).id;
    const { planned } = await months();
    expect(planned["2026-01"]).toBeCloseTo(262.71, 1);
    expect(planned["2026-02"]).toBeCloseTo(237.29, 1);
    expect(planned["2026-03"]).toBeCloseTo(500, 1);
  });

  it("shows each link's weight, the activity's curve and where else each allocation is linked", async () => {
    const links = (await pm.get(url(`/activities/${shuttering}/allocations`)).expect(200)).body;
    expect(links).toEqual({ allocationIds: [allocationId], costCurve: null, links: [{ allocationId, weight: 1 }], elsewhere: { [allocationId]: { activities: 1, weight: 1 } } });
  });

  it("front-loads an activity and weights its link at the next freeze, and the earlier baseline stays as it was", async () => {
    await pm.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId], weights: { [allocationId]: 3 }, costCurve: "front_loaded" }).expect(200);
    const rows = (await pm.get(url("/activities")).expect(200)).body as { id: string; costCurve: string | null; value: string }[];
    expect(rows.find((r) => r.id === shuttering)).toMatchObject({ costCurve: "front_loaded", value: "750.00" });
    expect(rows.find((r) => r.id === casting)).toMatchObject({ costCurve: null, value: "250.00" });

    // Not frozen yet: the active baseline still plans what it planned.
    expect((await months()).planned["2026-01"]).toBeCloseTo(262.71, 1);

    const revised = await freeze("Revised baseline 1");
    expect(Number(revised.plannedValue)).toBeCloseTo(1000, 2);
    const now = await months();
    expect(now.baselineId).toBe(revised.id);
    // Shuttering plans 3 of 4 parts, front-loaded: 750 x (1 - (28/59)^2) in January.
    expect(now.planned["2026-01"]).toBeCloseTo(581.08, 1);
    expect(now.planned["2026-02"]).toBeCloseTo(168.92, 1);
    expect(now.planned["2026-03"]).toBeCloseTo(250, 1);

    const earlier = await months(contract);
    expect(earlier.baselineId).toBe(contract);
    expect(earlier.planned["2026-01"]).toBeCloseTo(262.71, 1);
    expect(earlier.planned["2026-03"]).toBeCloseTo(500, 1);
  });

  it("keeps link weights when the links are saved again without them", async () => {
    await pm.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId] }).expect(200);
    const links = (await pm.get(url(`/activities/${shuttering}/allocations`)).expect(200)).body;
    expect(links).toMatchObject({ costCurve: "front_loaded", links: [{ allocationId, weight: 3 }], elsewhere: { [allocationId]: { activities: 1, weight: 1 } } });
  });

  it("keeps link weights and curves when the schedule is imported again", async () => {
    await pm.post(url("/schedule/import/commit")).attach("file", plan, "plan.xlsx").expect(201);
    const links = (await pm.get(url(`/activities/${shuttering}/allocations`)).expect(200)).body;
    expect(links).toMatchObject({ costCurve: "front_loaded", links: [{ allocationId, weight: 3 }] });
  });

  it("uses the item category's curve for activities without their own curve", async () => {
    await pm.put(url("/settings")).send({ costCurvesByCategory: { Structure: "s_curve" } }).expect(200);
    await pm.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId], costCurve: null }).expect(200);
    await freeze("Revised baseline 2");
    const { planned } = await months();
    // S-shaped over shuttering's 59 days: 750 x (3t^2 - 2t^3) with t = 31/59.
    expect(planned["2026-01"]).toBeCloseTo(403.58, 1);
    expect(planned["2026-02"]).toBeCloseTo(346.42, 1);
    expect(planned["2026-03"]).toBeCloseTo(250, 1);
  });

  it("refuses an unknown curve, a weight that is not positive and duplicate category curves", async () => {
    await pm.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId], costCurve: "steep" }).expect(400);
    await pm.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId], weights: { [allocationId]: 0 } }).expect(400);
    await pm.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId], weights: { [allocationId]: 0.00001 } }).expect(400);
    await pm.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId], weights: { [casting]: 2 } }).expect(400);
    await pm.put(url("/settings")).send({ costCurvesByCategory: { Structure: "s_curve", structure: "linear" } }).expect(400);
  });

  it("does not let a site engineer or another tenant change curves or read another tenant's baseline", async () => {
    await site.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId], costCurve: "back_loaded" }).expect(403);
    await other.put(url(`/activities/${shuttering}/allocations`)).send({ allocationIds: [allocationId], costCurve: "back_loaded" }).expect(404);
    await other.get(url(`/progress/curve?baselineId=${contract}`)).expect(404);
  });

  it("answers 404 for a baseline of another project", async () => {
    await pm.get(url(`/progress/curve?baselineId=00000000-0000-4000-8000-000000000000`)).expect(404);
  });
});
