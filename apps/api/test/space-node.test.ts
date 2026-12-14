import { type INestApplication } from "@nestjs/common";
import { type NodeSummary, nodeSummarySchema } from "@pmis/shared";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

interface LocationRow {
  id: string;
  parentId: string | null;
  nodeType: string;
  name: string;
  percent: number | null;
  plannedPercent: number | null;
  ai: NodeSummary["progress"]["ai"];
  value: string;
  achievedValue: string;
  plannedValue: string;
}

async function loginByPhone(app: INestApplication, phone: string) {
  const agent = request.agent(app.getHttpServer());
  const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
  await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
  return agent;
}

/** Money as a number of paise, so sums of decimal strings compare exactly. */
const paise = (s: string) => Math.round(Number(s) * 100);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

/**
 * GET /projects/:id/space/nodes/:nodeId (3D space Phase A): one node's subtree, with the same figures as the progress,
 * BOQ, schedule, observations and project home screens, within the caller's permissions and field visibility.
 */
describe("space node summary", () => {
  let app: INestApplication;
  let db: Client;
  let admin: Agent;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let narrow: Agent;
  let building: string;
  let road: string;
  let locations: LocationRow[];
  let tower: LocationRow;

  const summary = async (agent: Agent, projectId: string, nodeId: string) => {
    const res = await agent.get(`/api/v1/projects/${projectId}/space/nodes/${nodeId}`).expect(200);
    return nodeSummarySchema.parse(res.body);
  };
  const subtreeOf = (rows: LocationRow[], rootId: string) => {
    const ids = new Set([rootId]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const r of rows) if (r.parentId && ids.has(r.parentId) && !ids.has(r.id)) grew = ids.add(r.id).size > 0;
    }
    return ids;
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    [admin, pm, site, other] = await Promise.all(["admin@navkar.demo", "pm@navkar.demo", "site@navkar.demo", "owner@otherco.demo"].map((e) => loginAs(app, e)));
    building = (await db.query(`select id from projects where code = 'WFR-01'`)).rows[0].id;
    road = (await db.query(`select id from projects where code = 'SH17-W'`)).rows[0].id;
    locations = (await pm.get(`/api/v1/projects/${building}/progress/locations`).expect(200)).body.locations;
    tower = locations.find((l) => l.nodeType === "tower")!;

    // A role that follows progress but sees neither the BOQ nor the schedule.
    const role = (
      await admin
        .post("/api/v1/roles")
        .send({ name: "Progress follower", allProjects: false, permissions: { projects: ["view"], locations: ["view"], progress: ["view"] }, fields: [] })
        .expect(201)
    ).body.key;
    const tenant = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
    const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, 'follower@navkar.demo', '+919000000387', 'Fara Lobo') returning id`, [tenant])).rows[0].id;
    const membership = (await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, $3) returning id`, [tenant, identity, role])).rows[0].id;
    await db.query(`insert into project_members (project_id, membership_id, tenant_id) values ($1, $2, $3)`, [building, membership, tenant]);
    narrow = await loginByPhone(app, "+919000000387");
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("names the node and its ancestors from the root down", async () => {
    const floor = locations.find((l) => l.nodeType === "floor" && l.parentId === tower.id)!;
    const s = await summary(pm, building, floor.id);
    expect(s.node).toMatchObject({ id: floor.id, nodeType: "floor", name: floor.name });
    const chain: LocationRow[] = [];
    for (let p = locations.find((l) => l.id === floor.parentId); p; p = locations.find((l) => l.id === p!.parentId)) chain.unshift(p);
    expect(s.node.path).toEqual(chain.map((c) => ({ id: c.id, name: c.name, nodeType: c.nodeType })));
  });

  it("gives the same progress as progress/locations for every node of both projects", async () => {
    for (const projectId of [building, road]) {
      const rows = (await pm.get(`/api/v1/projects/${projectId}/progress/locations`).expect(200)).body.locations as LocationRow[];
      for (const row of rows) {
        const s = await summary(pm, projectId, row.id);
        const { percent, plannedPercent, ai, value, achievedValue, plannedValue } = row;
        expect(s.progress, `${row.nodeType} ${row.name}`).toEqual({ percent, plannedPercent, ai, value, achievedValue, plannedValue });
      }
    }
  });

  it("lists every allocation in the subtree, and its sums equal the allocation totals", async () => {
    const s = await summary(pm, building, tower.id);
    const allocs = (await pm.get(`/api/v1/projects/${building}/allocations?locationNodeId=${tower.id}`).expect(200)).body as {
      id: string;
      quantity: string;
      doneQuantity: string;
      rate: string | null;
    }[];
    expect(allocs.length).toBeGreaterThan(0);
    expect(s.allocations.map((a) => a.id).sort()).toEqual(allocs.map((a) => a.id).sort());
    const byId = new Map(allocs.map((a) => [a.id, a]));
    for (const a of s.allocations) {
      const b = byId.get(a.id)!;
      expect(Number(a.allocatedQuantity)).toBe(Number(b.quantity));
      expect(Number(a.doneQuantity)).toBe(Number(b.doneQuantity));
      expect(Number(a.leftQuantity)).toBeCloseTo(Number(b.quantity) - Number(b.doneQuantity), 4);
      expect(a.rate).toBe(b.rate);
    }
    // The subtree's value is the sum of its allocation amounts.
    expect(sum(s.allocations.map((a) => paise(a.amount!)))).toBe(paise(s.progress.value!));
    expect(s.progress.value).toBe(tower.value);
  });

  it("lists the activities linked to work in the subtree once each, by planned start, with the schedule forecast", async () => {
    const s = await summary(pm, building, tower.id);
    const towerAllocs = new Set(s.allocations.map((a) => a.id));
    const activities = (await pm.get(`/api/v1/projects/${building}/activities`).expect(200)).body as { id: string; plannedStart: string | null }[];
    const linked: string[] = [];
    for (const act of activities) {
      const work = (await pm.get(`/api/v1/projects/${building}/activities/${act.id}/allocations`).expect(200)).body as { allocationIds: string[] };
      if (work.allocationIds.some((id) => towerAllocs.has(id))) linked.push(act.id);
    }
    expect(linked.length).toBeGreaterThan(0);
    expect(s.activities.map((a) => a.id).sort()).toEqual(linked.sort());
    expect(new Set(s.activities.map((a) => a.id)).size).toBe(s.activities.length);
    const starts = s.activities.map((a) => a.plannedStart ?? "9999");
    expect(starts).toEqual([...starts].sort());

    const forecast = (await pm.get(`/api/v1/projects/${building}/schedule/forecast`).expect(200)).body.activities as Record<string, unknown>[];
    const f = new Map(forecast.map((r) => [r.id, r]));
    for (const a of s.activities) {
      const r = f.get(a.id)!;
      expect(a).toMatchObject({ status: r.status, projectedFinish: r.projectedFinish, slackDays: r.slackDays, delayDays: r.delayDays, critical: r.critical, actualStart: r.actualStart, actualFinish: r.actualFinish });
    }
  });

  it("counts open observations of the subtree and shows the latest, as the review queue lists them", async () => {
    const root = locations.find((l) => l.parentId === null)!;
    const open = (await pm.get(`/api/v1/projects/${building}/observations?status=open`).expect(200)).body as { id: string; locationId: string }[];
    expect(open.length).toBeGreaterThan(0);
    for (const nodeId of [root.id, tower.id]) {
      const inside = subtreeOf(locations, nodeId);
      const expected = open.filter((o) => inside.has(o.locationId));
      const s = await summary(pm, building, nodeId);
      expect(s.observations.open).toBe(expected.length);
      expect(s.observations.latest.map((o) => o.id)).toEqual(expected.slice(0, s.observations.latest.length).map((o) => o.id));
      expect(s.observations.latest.length).toBe(Math.min(expected.length, 5));
    }
  });

  it("shows the hindrances of the subtree, as the project home does", async () => {
    const home = (await pm.get(`/api/v1/projects/${building}/home`).expect(200)).body.hindrances as { allocationId: string; task: { id: string } }[];
    expect(home.length).toBeGreaterThan(0);
    const root = locations.find((l) => l.parentId === null)!;
    expect((await summary(pm, building, root.id)).hindrances.map((h) => h.id).sort()).toEqual(home.map((h) => h.task.id).sort());
    const s = await summary(pm, building, tower.id);
    const towerAllocs = new Set(s.allocations.map((a) => a.id));
    expect(s.hindrances.map((h) => h.id).sort()).toEqual(
      home
        .filter((h) => towerAllocs.has(h.allocationId))
        .map((h) => h.task.id)
        .sort(),
    );
  });

  it("counts open tasks and comments on the node itself", async () => {
    const floor = locations.find((l) => l.nodeType === "floor" && l.parentId === tower.id)!;
    const before = (await summary(pm, building, floor.id)).counts;
    await pm.post(`/api/v1/projects/${building}/comments`).send({ entityType: "location", entityId: floor.id, body: "Shuttering on the east side" }).expect(201);
    const task = (await pm.post("/api/v1/tasks").send({ projectId: building, entityType: "location", entityId: floor.id, title: "Check the shuttering" }).expect(201)).body;
    await pm.post("/api/v1/tasks").send({ projectId: building, entityType: "location", entityId: tower.id, title: "On the tower, not the floor" }).expect(201);
    expect((await summary(pm, building, floor.id)).counts).toEqual({ openTasks: before.openTasks + 1, comments: before.comments + 1 });
    await pm.patch(`/api/v1/tasks/${task.id}`).send({ status: "done" }).expect(200);
    expect((await summary(pm, building, floor.id)).counts).toEqual({ openTasks: before.openTasks, comments: before.comments + 1 });
  });

  it("hides money from a role without the money tag, and keeps quantities", async () => {
    const s = await summary(site, building, tower.id);
    expect(s.progress).toMatchObject({ value: null, achievedValue: null, plannedValue: null, percent: tower.percent });
    if (s.progress.ai) expect(s.progress.ai.value).toBeNull();
    expect(s.allocations.length).toBeGreaterThan(0);
    for (const a of s.allocations) {
      expect(a.rate).toBeNull();
      expect(a.amount).toBeNull();
      expect(a.allocatedQuantity).toMatch(/^\d/);
    }
  });

  it("leaves the BOQ and schedule out for a role that cannot view them", async () => {
    const s = await summary(narrow, building, tower.id);
    expect(s.allocations).toEqual([]);
    expect(s.activities).toEqual([]);
    expect(s.progress.percent).toBe(tower.percent);
  });

  it("finds only nodes of the project, in the caller's tenant", async () => {
    const roadNode = (await pm.get(`/api/v1/projects/${road}/progress/locations`).expect(200)).body.locations[0].id;
    await pm.get(`/api/v1/projects/${building}/space/nodes/${roadNode}`).expect(404);
    await pm.get(`/api/v1/projects/${building}/space/nodes/not-a-node`).expect(404);
    await pm.get(`/api/v1/projects/${building}/space/nodes/00000000-0000-4000-8000-000000000000`).expect(404);
    await other.get(`/api/v1/projects/${building}/space/nodes/${tower.id}`).expect(404);
    const own = (await other.get("/api/v1/projects").expect(200)).body as { id: string }[];
    for (const p of own) await other.get(`/api/v1/projects/${p.id}/space/nodes/${tower.id}`).expect(404);
    // A node of the other tenant's project: found there by its own tenant, never under this tenant's project.
    const foreign = (
      await db.query(
        `insert into location_nodes (tenant_id, project_id, node_type, code, name, path) select tenant_id, id, 'site', 'S9', 'Other site', 'S9' from projects where code = 'OC-01' returning id, project_id`,
      )
    ).rows[0];
    expect((await summary(other, foreign.project_id, foreign.id)).node.name).toBe("Other site");
    await pm.get(`/api/v1/projects/${building}/space/nodes/${foreign.id}`).expect(404);
  });
});
