import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import { decimal } from "@pmis/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
/** Amounts are exact decimal strings (ADR 0015). */
interface Flow {
  baseline: string;
  baselineCum: string;
  actual: string | null;
  actualCum: string | null;
  forecast: string;
  forecastCum: string;
}
interface Period {
  key: string;
  label: string;
  inflow: Flow;
  outflow: Flow;
  net: Flow;
}
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/** Project dashboard data on the seeded demo projects: cash flow, item position and the road map. */
describe("project dashboards", () => {
  let app: INestApplication;
  let pm: Agent;
  let other: Agent;
  let db: Client;
  let building: string;
  let road: string;

  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    building = projects.find((p) => p.code === "WFR-01")!.id;
    road = projects.find((p) => p.code === "SH17-W")!.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe("cash flow", () => {
    it("takes the monthly baseline inflow from the cost-loaded baseline", async () => {
      const cf = (await pm.get(`/api/v1/projects/${building}/cash-flow?granularity=month`).expect(200)).body as { periods: Period[]; baseline: { name: string } };
      const curve = (await pm.get(`/api/v1/projects/${building}/progress/curve`).expect(200)).body as { months: { month: string; planned: string }[]; totalPlanned: string };
      expect(cf.baseline.name).toBe("Contract baseline");
      for (const m of curve.months) {
        const p = cf.periods.find((x) => x.key === m.month)!;
        expect(Number(p.inflow.baseline)).toBeCloseTo(Number(m.planned), 0);
      }
      expect(Number(cf.periods.at(-1)!.inflow.baselineCum)).toBeCloseTo(Number(curve.totalPlanned), 0);
    });

    it("takes the baseline outflow from planned quantity at budget rates", async () => {
      const cf = (await pm.get(`/api/v1/projects/${building}/cash-flow`).expect(200)).body as { periods: Period[] };
      const r = await db.query(
        `select sum(bal.planned_quantity * b.budget_rate) as cost from baseline_allocations bal join baselines bl on bl.id = bal.baseline_id and bl.active
         join allocations a on a.id = bal.allocation_id join boq_items b on b.id = a.boq_item_id where bl.project_id = $1`,
        [building],
      );
      expect(Number(cf.periods.at(-1)!.outflow.baselineCum)).toBeCloseTo(Number(r.rows[0].cost), -1);
    });

    it("matches the recorded actuals on the chosen basis, month by month", async () => {
      // Received and paid come from cash records; billed and certified from running bills, each bill's increase.
      const sources = {
        received: `select to_char(txn_date, 'YYYY-MM') as m, sum(amount) as v from cash_transactions where project_id = $1 and direction = 'in' and basis = 'received' and txn_date <= $2 group by 1`,
        paid: `select to_char(txn_date, 'YYYY-MM') as m, sum(amount) as v from cash_transactions where project_id = $1 and direction = 'out' and basis = 'paid' and txn_date <= $2 group by 1`,
        billed: `select to_char(bill_date, 'YYYY-MM') as m, sum(claimed_amount - coalesce((select p.claimed_amount from running_bills p where p.contract_id = b.contract_id and p.number = b.number - 1), 0)) as v
                 from running_bills b where project_id = $1 and status in ('claimed', 'certified') and bill_date <= $2 group by 1`,
        certified: `select to_char(certified_on, 'YYYY-MM') as m, sum(certified_amount - previous_amount) as v from running_bills where project_id = $1 and status = 'certified' and certified_on <= $2 group by 1`,
      };
      for (const [basis, param] of [
        ["received", "inflowBasis"],
        ["billed", "inflowBasis"],
        ["certified", "inflowBasis"],
        ["paid", "outflowBasis"],
      ] as const) {
        const cf = (await pm.get(`/api/v1/projects/${building}/cash-flow?granularity=month&${param}=${basis}`).expect(200)).body as { periods: Period[]; asOf: string };
        // A record dated after today is not an actual yet.
        const rows = await db.query(sources[basis], [building, cf.asOf]);
        expect(rows.rows.length).toBeGreaterThan(2);
        for (const r of rows.rows) {
          const p = cf.periods.find((x) => x.key === r.m)!;
          expect(param === "inflowBasis" ? p.inflow.actual : p.outflow.actual).toBe(decimal.norm(r.v));
        }
      }
    });

    it("defaults the actual basis to received for inflow and paid for outflow (open question 9)", async () => {
      const cf = (await pm.get(`/api/v1/projects/${building}/cash-flow`).expect(200)).body as { inflowBasis: string; outflowBasis: string };
      expect(cf).toMatchObject({ inflowBasis: "received", outflowBasis: "paid" });
    });

    it("adds up to the same totals by month, quarter and financial year", async () => {
      const get = async (g: string) => ((await pm.get(`/api/v1/projects/${building}/cash-flow?granularity=${g}`).expect(200)).body as { periods: Period[] }).periods;
      const [m, q, y] = [await get("month"), await get("quarter"), await get("year")];
      for (const k of ["baseline", "forecast"] as const) {
        expect(decimal.sum(q.map((p) => p.inflow[k]))).toBe(decimal.sum(m.map((p) => p.inflow[k])));
        expect(decimal.sum(y.map((p) => p.inflow[k]))).toBe(decimal.sum(m.map((p) => p.inflow[k])));
      }
      expect(q[0]!.label).toMatch(/^Q[1-4] FY \d{4}-\d{2}$/);
      expect(y[0]!.label).toMatch(/^FY \d{4}-\d{2}$/);
    });

    it("forecasts what was received, then every forecast line, on the seeded project", async () => {
      const cf = (await pm.get(`/api/v1/projects/${building}/cash-flow`).expect(200)).body as { periods: Period[]; forecast: { totals: { inflow: Record<string, string> } } };
      const received = (await db.query(`select coalesce(sum(amount), 0)::text as v from cash_transactions where project_id = $1 and direction = 'in' and basis = 'received'`, [building])).rows[0].v as string;
      expect(cf.periods.at(-1)!.inflow.forecastCum).toBe(decimal.add(received, decimal.sum(Object.values(cf.forecast.totals.inflow))));
      // The seeded project has a certified bill outstanding, a bill waiting for certification, and work still to do.
      for (const basis of ["certified", "billed", "planned"]) expect(decimal.cmp(cf.forecast.totals.inflow[basis]!, "0"), basis).toBe(1);
    });

    it("rejects an unknown basis and keeps other tenants out", async () => {
      await pm.get(`/api/v1/projects/${building}/cash-flow?inflowBasis=paid`).expect(400);
      await other.get(`/api/v1/projects/${building}/cash-flow`).expect(404);
    });
  });

  describe("item position", () => {
    it("lines up scope and work per BOQ item, reconciling with project progress", async () => {
      const pos = (await pm.get(`/api/v1/projects/${building}/item-position`).expect(200)).body as {
        items: { id: string; code: string; isLeaf: boolean; originalQuantity: number | null; allocatedQuantity: number | null; reportedValue: number; value: number }[];
        allocations: { id: string; boqItemId: string; quantity: number; reportedQuantity: number; locationName: string }[];
      };
      const project = ((await pm.get("/api/v1/projects").expect(200)).body as { id: string; achievedValue: string; boqValue: string }[]).find((p) => p.id === building)!;
      const leaves = pos.items.filter((i) => i.isLeaf);
      expect(sum(leaves.map((i) => i.reportedValue))).toBeCloseTo(Number(project.achievedValue), -1);
      expect(sum(pos.items.filter((i) => !i.code.includes(".")).map((i) => i.value))).toBeCloseTo(Number(project.boqValue), -1);
      const slab = leaves.find((i) => i.code === "2.4")!;
      expect(slab.allocatedQuantity).toBeCloseTo(sum(pos.allocations.filter((a) => a.boqItemId === slab.id).map((a) => a.quantity)), 3);
      expect(slab.originalQuantity).toBe(118 * 24);
      expect(pos.allocations.find((a) => a.boqItemId === slab.id)!.locationName).toMatch(/Floor/);
    });

    it("keeps other tenants out", async () => {
      await other.get(`/api/v1/projects/${building}/item-position`).expect(404);
    });
  });

  describe("road map", () => {
    it("returns the alignment with each layer's work and done stretches as map features", async () => {
      const map = (await pm.get(`/api/v1/projects/${road}/progress/linear`).expect(200)).body as {
        alignment: { name: string; geometry: { type: string; coordinates: number[][] } } | null;
        layers: string[];
        features: { type: string; features: { geometry: { type: string }; properties: { kind: string; layer: string | null; percent?: number; lane?: string; from: number; to: number } }[] };
      };
      expect(map.alignment).toMatchObject({ name: "SH-17 centreline", geometry: { type: "LineString" } });
      expect(map.layers).toEqual(["subgrade", "gsb", "wmm", "dbm", "bc"]);
      const work = map.features.features.filter((f) => f.properties.kind === "work");
      expect(work.filter((f) => f.properties.layer === "subgrade")).toHaveLength(6);
      expect(work.filter((f) => f.geometry.type === "Point")).toHaveLength(6); // culverts
      const done = map.features.features.filter((f) => f.properties.kind === "done" && f.properties.layer === "subgrade");
      expect(done.length).toBeGreaterThan(0);
      expect(done.every((f) => f.geometry.type === "LineString" && f.properties.to > f.properties.from)).toBe(true);
      expect(new Set(done.map((f) => f.properties.lane))).toEqual(new Set(["lhs", "rhs"]));
    });

    it("has no alignment for a building", async () => {
      const map = (await pm.get(`/api/v1/projects/${building}/progress/linear`).expect(200)).body;
      expect(map).toMatchObject({ alignment: null, features: { features: [] } });
    });
  });
});
