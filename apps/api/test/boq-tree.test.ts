import { type INestApplication } from "@nestjs/common";
import { ARCHIVED_PROJECT_STATUS, decimal } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildLargeBoq } from "../src/boq/large-boq";
import { createTestApp, importBoq, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;
interface Row {
  id: string;
  parentId: string | null;
  code: string;
  depth: number;
  isLeaf: boolean;
  quantity: string | null;
  rate: string | null;
  amount: string;
  budgetAmount: string;
  allocatedQuantity: string;
  doneQuantity: string;
  doneAmount: string;
  allocationCount: number;
}

/** Every parent's money equals the sum of its direct children's. */
function expectRolledUp(rows: Row[]) {
  const kids = new Map<string, Row[]>();
  for (const r of rows) if (r.parentId) kids.set(r.parentId, [...(kids.get(r.parentId) ?? []), r]);
  for (const r of rows.filter((x) => !x.isLeaf)) {
    const c = kids.get(r.id) ?? [];
    for (const f of ["amount", "budgetAmount", "doneAmount"] as const) {
      expect(decimal.cmp(r[f], decimal.sum(c.map((k) => k[f]))), `${r.code} ${f}`).toBe(0);
    }
  }
}

describe("BOQ tree: 10,000 rows in tree order with roll-ups (backlog F2)", () => {
  let app: INestApplication;
  let pm: Agent;
  let other: Agent;
  let projectId: string;
  let floorId: string;
  beforeAll(async () => {
    app = await createTestApp();
    pm = await loginAs(app, "pm@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    projectId = (await pm.post("/api/v1/projects").send({ code: "T-TREE", name: "Large BOQ", vertical: "building" }).expect(201)).body.id;
    // The import wizard's way: upload, dry run and commit, both run as background jobs above 1,000 rows.
    const { checked, batch } = await importBoq(app, pm, projectId, buildLargeBoq());
    expect(checked).toMatchObject({ background: true, counts: { create: 10_000, update: 0, skip: 0, error: 0 } });
    expect(batch.counts.create).toBe(10_000);
  }, 120_000);
  afterAll(async () => {
    // Archived once measured, so the demo company's portfolio, project list and cost risk in later test files do not
    // carry 10,000 items and 48,000 allocations of a performance fixture.
    if (projectId) {
      const db = new Client({ connectionString: process.env.DATABASE_URL });
      await db.connect();
      await db.query(`update projects set status = $1 where id = $2`, [ARCHIVED_PROJECT_STATUS, projectId]);
      await db.end();
    }
    await app.close();
  });

  it("lists every row in file order, parents before their children", async () => {
    const rows = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as Row[];
    expect(rows).toHaveLength(10_000);
    expect(rows.slice(0, 4).map((r) => r.code)).toEqual(["1", "1.1", "1.1.1", "1.1.2"]);
    // Siblings keep file order, not text order: 1.1.10 comes after 1.1.9.
    expect(rows.findIndex((r) => r.code === "1.1.10")).toBe(rows.findIndex((r) => r.code === "1.1.9") + 1);
    expect(rows.at(-1)!.code).toBe("16.24.25");
    const seen = new Set<string>();
    for (const r of rows) {
      if (r.parentId) expect(seen.has(r.parentId), r.code).toBe(true);
      seen.add(r.id);
    }
    expect(rows.filter((r) => r.isLeaf)).toHaveLength(9_600);
  });

  it("rolls amounts up from the leaves: each parent is the sum of its children", async () => {
    const rows = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as Row[];
    expectRolledUp(rows);
    // 1.1.1: quantity 10 + (1 * 1 * 1) % 90 = 11 at rate 101.25.
    const leaf = rows.find((r) => r.code === "1.1.1")!;
    expect(decimal.cmp(leaf.amount, "1113.75")).toBe(0);
  });

  it("keeps roll-ups right after an inline edit, with assigned and done work", async () => {
    let rows = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as Row[];
    const leaf = rows.find((r) => r.code === "2.3.4")!;
    const before = rows.find((r) => r.code === "2")!.amount;
    await pm.patch(`/api/v1/projects/${projectId}/boq/items/${leaf.id}`).send({ quantity: 1000, budgetRate: 90 }).expect(200);

    const siteNode = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ nodeType: "site", name: "Main site" }).expect(201)).body;
    const block = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: siteNode.id, nodeType: "building", name: "Block A" }).expect(201)).body;
    const tower = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: block.id, nodeType: "tower", name: "Tower 1" }).expect(201)).body;
    const floor = (await pm.post(`/api/v1/projects/${projectId}/locations`).send({ parentId: tower.id, nodeType: "floor", name: "Floor 1" }).expect(201)).body;
    floorId = floor.id;
    const alloc = (await pm.post(`/api/v1/projects/${projectId}/allocations`).send({ boqItemId: leaf.id, locationNodeId: floor.id, quantity: 400 }).expect(201)).body;
    await pm.post(`/api/v1/projects/${projectId}/progress-entries`).send({ mode: "allocations", workDate: "2026-06-01", entries: [{ allocationId: alloc.id, quantity: 150 }] }).expect(201);

    rows = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as Row[];
    expectRolledUp(rows);
    const edited = rows.find((r) => r.id === leaf.id)!;
    // 2.3.4 was 10 + 24 % 90 = 34 at 104.25; now 1000 at 104.25.
    expect(decimal.cmp(edited.amount, "104250")).toBe(0);
    expect(decimal.cmp(rows.find((r) => r.code === "2")!.amount, decimal.add(before, decimal.mul("966", "104.25")))).toBe(0);
    // The budget quantity stays what the import set (34); the new budget rate applies to it.
    expect(decimal.cmp(edited.budgetAmount, "3060")).toBe(0);
    expect(decimal.cmp(edited.allocatedQuantity, "400")).toBe(0);
    expect(decimal.cmp(edited.doneQuantity, "150")).toBe(0);
    expect(decimal.cmp(edited.doneAmount, decimal.mul("150", "104.25"))).toBe(0);
    expect(edited.allocationCount).toBe(1);
    // Parents carry money roll-ups only; assigned and done quantities are of leaves.
    const group = rows.find((r) => r.code === "2.3")!;
    expect(decimal.cmp(group.doneAmount, decimal.mul("150", "104.25"))).toBe(0);
    expect(decimal.cmp(group.allocatedQuantity, "0")).toBe(0);
  });

  it("answers within the budget for 10,000 rows with work assigned and done on every leaf", async () => {
    // Five allocations with progress on every leaf: about 48,000 allocations and as many progress entries.
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query(
        `insert into allocations (tenant_id, project_id, boq_item_id, location_node_id, quantity)
         select b.tenant_id, b.project_id, b.id, $2, 1 from boq_items b, generate_series(1, 5)
         where b.project_id = $1 and b.is_leaf and b.code <> '2.3.4'`,
        [projectId, floorId],
      );
      await db.query(
        `insert into progress_entries (tenant_id, project_id, allocation_id, quantity, work_date, source)
         select tenant_id, project_id, id, 0.5, '2026-06-01', 'manual' from allocations where project_id = $1 and quantity = 1`,
        [projectId],
      );
      await db.query("analyze allocations; analyze progress_entries");
    } finally {
      await db.end();
    }
    const rows = (await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200)).body as Row[];
    expectRolledUp(rows);
    // 1.1.1: half of each of five units done at 101.25.
    expect(decimal.cmp(rows.find((r) => r.code === "1.1.1")!.doneAmount, decimal.mul("2.5", "101.25"))).toBe(0);
    await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200);
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      await pm.get(`/api/v1/projects/${projectId}/boq`).expect(200);
      times.push(performance.now() - t);
    }
    expect(Math.min(...times)).toBeLessThan(1_500);
  });

  it("does not show the tree to another company", async () => {
    await other.get(`/api/v1/projects/${projectId}/boq`).expect(404);
  });
});
