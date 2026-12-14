import { randomUUID } from "node:crypto";
import { type INestApplication } from "@nestjs/common";
import { ARCHIVED_PROJECT_STATUS, spaceTimelineSchema } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs, siteDay } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** Two years of work: the plan and the progress run from here to about today, so the timeline has about 25 frames. */
const START = siteDay(-720);
const dayAfter = (n: number) => new Date(Date.parse(`${START}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const ltreeOf = (id: string) => id.replace(/-/g, "");

/**
 * The model timeline's performance guard (3D space Phase A): a 500-node building and a 40 km road with 2,000
 * allocations, range entries and range corrections, each answered well within the time the slider can wait.
 *
 * The data is written with a few bulk inserts, not through the API, so the setup stays fast. The timeline is expected
 * under about 1 s; on a quiet machine the building answers in about 0.1 s and the road in about 0.3 s. The budget, 3 s
 * for the best of three answers, leaves room for a machine busy with other test runs and still fails a change that
 * makes the timeline an order of magnitude slower (such as a query per frame or per allocation).
 */
describe("space timeline: performance on a large building and a long road", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let tenantId: string;
  const projects: string[] = [];

  /** Rows inserted with one statement: `columns` and one array per column, cast to `types`. */
  const bulkInsert = async (table: string, columns: string[], types: string[], rows: unknown[][]) => {
    if (!rows.length) return;
    const arrays = columns.map((_, i) => rows.map((r) => r[i]));
    await db.query(`insert into ${table} (${columns.join(", ")}) select * from unnest(${types.map((t, i) => `$${i + 1}::${t}[]`).join(", ")})`, arrays);
  };

  /** A new project in the demo company, with its main contract (and, for a road, its alignment and root package). */
  const createProject = async (body: object) => {
    const id = (await pm.post("/api/v1/projects").send(body).expect(201)).body.id as string;
    projects.push(id);
    const contract = (await db.query(`select id from contracts where project_id = $1`, [id])).rows[0].id as string;
    return { id, contract };
  };

  /** One BOQ leaf item per entry of `items`, each with its own rate. */
  const addItems = async (projectId: string, contractId: string, items: { code: string; rate: number }[]) => {
    const rows = items.map((it, i) => {
      const id = randomUUID();
      return [id, tenantId, projectId, contractId, ltreeOf(id), i, it.code, `Item ${it.code}`, "m3", "1000000", String(it.rate)];
    });
    await bulkInsert(
      "boq_items",
      ["id", "tenant_id", "project_id", "contract_id", "path", "sort", "code", "name", "unit", "quantity", "rate"],
      ["uuid", "uuid", "uuid", "uuid", "ltree", "int", "text", "text", "text", "numeric", "numeric"],
      rows,
    );
    return rows.map((r) => r[0] as string);
  };

  /** An active baseline with one activity per group of allocations, each planned over its own stretch of the two years. */
  const addPlan = async (projectId: string, groups: { allocationId: string; quantity: number; rate: number }[][]) => {
    const baselineId = randomUUID();
    await db.query(`insert into baselines (id, tenant_id, project_id, name) values ($1, $2, $3, 'Budget guard')`, [baselineId, tenantId, projectId]);
    const activities: unknown[][] = [];
    const planned: unknown[][] = [];
    const linked: unknown[][] = [];
    groups.forEach((group, i) => {
      const activityId = randomUUID();
      const start = dayAfter(Math.floor((i * 600) / groups.length));
      const finish = dayAfter(Math.floor((i * 600) / groups.length) + 180);
      activities.push([activityId, tenantId, projectId, `1.${i + 1}`, `Activity ${i + 1}`, i, start, finish]);
      linked.push([baselineId, activityId, tenantId, start, finish, String(group.reduce((s, a) => s + a.quantity * a.rate, 0))]);
      for (const a of group) planned.push([baselineId, activityId, a.allocationId, tenantId, String(a.quantity), String(a.quantity * a.rate), i % 2 ? "s_curve" : "linear"]);
    });
    await bulkInsert("activities", ["id", "tenant_id", "project_id", "wbs", "name", "sort", "planned_start", "planned_finish"], ["uuid", "uuid", "uuid", "text", "text", "int", "date", "date"], activities);
    await bulkInsert("baseline_activities", ["baseline_id", "activity_id", "tenant_id", "planned_start", "planned_finish", "planned_value"], ["uuid", "uuid", "uuid", "date", "date", "numeric"], linked);
    await bulkInsert(
      "baseline_allocations",
      ["baseline_id", "activity_id", "allocation_id", "tenant_id", "planned_quantity", "planned_value", "cost_curve"],
      ["uuid", "uuid", "uuid", "uuid", "numeric", "numeric", "text"],
      planned,
    );
  };

  const insertAllocations = (rows: unknown[][]) =>
    bulkInsert(
      "allocations",
      ["id", "tenant_id", "project_id", "boq_item_id", "location_node_id", "quantity", "from_chainage", "to_chainage", "side", "layer"],
      ["uuid", "uuid", "uuid", "uuid", "uuid", "numeric", "numeric", "numeric", "text", "text"],
      rows,
    );
  const insertEntries = (rows: unknown[][]) =>
    bulkInsert(
      "progress_entries",
      ["tenant_id", "project_id", "allocation_id", "quantity", "from_chainage", "to_chainage", "side", "removes_range", "work_date", "source", "note"],
      ["uuid", "uuid", "uuid", "numeric", "numeric", "numeric", "text", "boolean", "date", "text", "text"],
      rows,
    );
  const insertNodes = (rows: unknown[][]) =>
    bulkInsert(
      "location_nodes",
      ["id", "tenant_id", "project_id", "parent_id", "node_type", "code", "name", "path", "sort", "from_chainage", "to_chainage", "side"],
      ["uuid", "uuid", "uuid", "uuid", "text", "text", "text", "ltree", "int", "numeric", "numeric", "text"],
      rows,
    );

  /** The best of three answers, in milliseconds, after one warm-up; every answer is a valid timeline. */
  const bestOfThree = async (projectId: string) => {
    const fetch = async () => spaceTimelineSchema.parse((await pm.get(`/api/v1/projects/${projectId}/space/timeline`).expect(200)).body);
    const first = await fetch();
    const times: number[] = [];
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      await fetch();
      times.push(performance.now() - t);
    }
    return { timeline: first, ms: Math.min(...times) };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    tenantId = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
  });
  afterAll(async () => {
    // Archived, so the demo company's portfolio screens in later test files do not carry them.
    if (projects.length) await db.query(`update projects set status = $1 where id = any($2::uuid[])`, [ARCHIVED_PROJECT_STATUS, projects]);
    await db.end();
    await app.close();
  });

  it("answers for a building of 500 locations within the budget", async () => {
    const { id: projectId, contract } = await createProject({ code: `T-TLB-${Date.now()}`, name: "Timeline budget tower", vertical: "building" });
    const items = await addItems(projectId, contract, [
      { code: "1", rate: 5200 },
      { code: "2", rate: 900 },
      { code: "3", rate: 350 },
    ]);
    // Site, building, 6 towers of 82 floors: 500 locations.
    const nodes: unknown[][] = [];
    const add = (parent: { id: string; path: string } | null, nodeType: string, code: string, sort: number) => {
      const id = randomUUID();
      const path = parent ? `${parent.path}.${ltreeOf(id)}` : ltreeOf(id);
      nodes.push([id, tenantId, projectId, parent?.id ?? null, nodeType, code, code, path, sort, null, null, null]);
      return { id, path };
    };
    const site = add(null, "site", "S1", 0);
    const block = add(site, "building", "B1", 0);
    const floors: string[] = [];
    for (let t = 0; t < 6; t++) {
      const tower = add(block, "tower", `T${t + 1}`, t);
      for (let f = 0; f < 82; f++) floors.push(add(tower, "floor", `T${t + 1}-F${f + 1}`, f).id);
    }
    expect(nodes).toHaveLength(500);
    await insertNodes(nodes);
    // Three items on every floor (1,476 allocations), each with three dated entries, one of them a correction.
    const allocations: unknown[][] = [];
    const entries: unknown[][] = [];
    const groups: { allocationId: string; quantity: number; rate: number }[][] = [];
    floors.forEach((floorId, f) => {
      items.forEach((itemId, i) => {
        const id = randomUUID();
        const rate = [5200, 900, 350][i]!;
        allocations.push([id, tenantId, projectId, itemId, floorId, "100", null, null, null, null]);
        const day = Math.floor((f / floors.length) * 600) + i * 30;
        entries.push([tenantId, projectId, id, "60", null, null, null, false, dayAfter(day), "manual", null]);
        entries.push([tenantId, projectId, id, "30", null, null, null, false, dayAfter(day + 20), "manual", null]);
        entries.push([tenantId, projectId, id, "-10", null, null, null, false, dayAfter(day + 25), "manual", "Recount"]);
        const g = Math.floor(f / 41) * 3 + i;
        (groups[g] ??= []).push({ allocationId: id, quantity: 100, rate });
      });
    });
    await insertAllocations(allocations);
    await insertEntries(entries.filter((e) => e[8]! <= siteDay(0)));
    await addPlan(projectId, groups);
    await db.query("analyze location_nodes; analyze allocations; analyze progress_entries; analyze baseline_allocations");

    const { timeline, ms } = await bestOfThree(projectId);
    expect(timeline.hasPlan).toBe(true);
    expect(timeline.frames.length).toBeGreaterThan(20);
    expect(timeline.frames[0]!.nodes).toHaveLength(500);
    expect(ms).toBeLessThan(3_000);
  });

  it("answers for a 40 km road of 2,000 allocations with range entries and corrections within the budget", async () => {
    const { id: projectId, contract } = await createProject({ code: `T-TLR-${Date.now()}`, name: "Timeline budget road", vertical: "road", lengthM: 40_000 });
    const layers = ["subgrade", "gsb", "wmm", "bc"];
    const rates = [400, 650, 900, 2100];
    const items = await addItems(
      projectId,
      contract,
      layers.map((_, i) => ({ code: String(i + 1), rate: rates[i]! })),
    );
    const root = (await db.query(`select id, path::text as path from location_nodes where project_id = $1 and parent_id is null`, [projectId])).rows[0] as { id: string; path: string };
    // 250 segments of 160 m, each with every layer on each side: 2,000 allocations.
    const nodes: unknown[][] = [];
    const allocations: unknown[][] = [];
    const entries: unknown[][] = [];
    const groups: { allocationId: string; quantity: number; rate: number }[][] = [];
    for (let s = 0; s < 250; s++) {
      const from = s * 160;
      const to = from + 160;
      const nodeId = randomUUID();
      nodes.push([nodeId, tenantId, projectId, root.id, "segment", `SG${s + 1}`, `Segment ${s + 1}`, `${root.path}.${ltreeOf(nodeId)}`, s, String(from), String(to), "both"]);
      layers.forEach((layer, l) => {
        for (const side of ["lhs", "rhs"]) {
          const id = randomUUID();
          allocations.push([id, tenantId, projectId, items[l]!, nodeId, "160", String(from), String(to), side, layer]);
          const day = Math.floor((s / 250) * 560) + l * 30;
          // Two additions over the stretch, a correction taking part of it out, and that part laid again.
          entries.push([tenantId, projectId, id, "100", String(from), String(from + 100), side, false, dayAfter(day), "manual", null]);
          entries.push([tenantId, projectId, id, "60", String(from + 100), String(to), side, false, dayAfter(day + 10), "manual", null]);
          entries.push([tenantId, projectId, id, "-40", String(from + 20), String(from + 60), side, true, dayAfter(day + 15), "manual", "Failed density test"]);
          entries.push([tenantId, projectId, id, "40", String(from + 20), String(from + 60), side, false, dayAfter(day + 30), "manual", null]);
          (groups[Math.floor(s / 25) * layers.length + l] ??= []).push({ allocationId: id, quantity: 160, rate: rates[l]! });
        }
      });
    }
    await insertNodes(nodes);
    expect(allocations).toHaveLength(2_000);
    await insertAllocations(allocations);
    await insertEntries(entries.filter((e) => e[8]! <= siteDay(0)));
    await addPlan(projectId, groups);
    await db.query("analyze location_nodes; analyze allocations; analyze progress_entries; analyze baseline_allocations");

    const { timeline, ms } = await bestOfThree(projectId);
    expect(timeline.hasPlan).toBe(true);
    expect(timeline.frames.length).toBeGreaterThan(20);
    // Every layer on each lane, and the first stretches covered by the end.
    expect(timeline.frames.at(-1)!.lanes.length).toBeGreaterThanOrEqual(layers.length * 2);
    expect(timeline.frames.at(-1)!.lanes.find((l) => l.layer === "subgrade" && l.lane === "lhs")!.covered[0]![0]).toBe(0);
    expect(ms).toBeLessThan(3_000);
  });
});
