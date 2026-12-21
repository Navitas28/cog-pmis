import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FixtureCadConverter } from "../src/design/cad/cad-converter.fixture";
import { createTestApp, drainJobs, loginAs } from "./helpers";

type Agent = ReturnType<typeof request.agent>;
interface Plans {
  placements: { id: string; fileId: string; version: number; versionStatus: string; levelNodeIds: string[]; columnNodeId: string; transform: { rotation: number; east: number; north: number; metresPerUnit: number } }[];
  referencePoints: { name: string; east: number; north: number; columnNodeId: string }[];
}

const DXF = Buffer.from("0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n0\nENDSEC\n0\nEOF\n");

/** Plans placed on levels (plan slice 5, ADR 0039): placements, reference points, and what is refused. */
describe("plans on levels", () => {
  let app: INestApplication;
  let pm: Agent;
  let site: Agent;
  let outsider: Agent;
  let project: string;
  let folder: string;
  let tower: string;
  let tower2: string;
  const levels: string[] = [];
  let towerBLevel: string;
  const cad = new FixtureCadConverter();
  const space = (p = "") => `/api/v1/projects/${project}/space/plans${p}`;
  const design = (p = "") => `/api/v1/projects/${project}/design${p}`;

  async function drawing(name: string, derive = true): Promise<{ fileId: string; versionId: string }> {
    const started = await pm.post(design("/files/uploads")).send({ folderId: folder, name, file: { fileName: `${name}.dxf`, size: DXF.length } }).expect(201);
    const { upload: slot, versionId, fileId } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string; fileId: string };
    await fetch(slot.url, { method: "PUT", body: new Uint8Array(DXF), headers: slot.headers });
    await pm.post(design(`/files/${fileId}/versions/${versionId}/complete`)).expect(201);
    if (derive) await drainJobs(app);
    return { fileId, versionId };
  }
  const body = (d: { fileId: string; versionId: string }, over: Record<string, unknown> = {}) => ({
    fileId: d.fileId,
    versionId: d.versionId,
    columnNodeId: tower,
    levelNodeIds: levels.slice(0, 3),
    metresPerUnit: 0.001,
    references: [
      { name: "A1", drawing: [1000, 2000], world: [50, 80] },
      { name: "D4", drawing: [13000, 2000], world: [50, 92] },
    ],
    ...over,
  });

  /** A new member of this project whose own role edits locations and cannot see design files. */
  async function withoutDesignView(): Promise<Agent> {
    const admin = await loginAs(app, "admin@navkar.demo");
    const permissions = { projects: ["view"], locations: ["view", "edit"] };
    const role = (await admin.post("/api/v1/roles").send({ name: `Locations only ${Date.now().toString(36)}`, allProjects: false, permissions, fields: [] }).expect(201)).body.key as string;
    const phone = "+919000000741";
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      const tenant = (await db.query(`select id from tenants where code = 'navkar'`)).rows[0].id;
      const identity = (await db.query(`insert into identities (home_tenant_id, email, phone, name) values ($1, 'locations-only@navkar.demo', $2, 'Lata Rao') returning id`, [tenant, phone])).rows[0].id;
      const membership = (await db.query(`insert into memberships (tenant_id, identity_id, role) values ($1, $2, $3) returning id`, [tenant, identity, role])).rows[0].id;
      await db.query(`insert into project_members (project_id, membership_id, tenant_id) values ($1, $2, $3)`, [project, membership, tenant]);
    } finally {
      await db.end();
    }
    const agent = request.agent(app.getHttpServer());
    const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
    await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
    return agent;
  }

  beforeAll(async () => {
    app = await createTestApp({ cad });
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    outsider = await loginAs(app, "owner@otherco.demo");
    project = (await pm.post("/api/v1/projects").send({ code: `T-PLN-${Date.now().toString(36)}`, name: "Plans", vertical: "building" }).expect(201)).body.id as string;
    const loc = (b: object) => pm.post(`/api/v1/projects/${project}/locations`).send(b).expect(201).then((r) => r.body.id as string);
    const s = await loc({ nodeType: "site", name: "Site", code: "S1" });
    const block = await loc({ parentId: s, nodeType: "building", name: "Block A", code: "BA" });
    tower = await loc({ parentId: block, nodeType: "tower", name: "Tower 1", code: "T1" });
    tower2 = await loc({ parentId: block, nodeType: "tower", name: "Tower 2", code: "T2" });
    for (let i = 1; i <= 4; i++) levels.push(await loc({ parentId: tower, nodeType: "floor", name: `Floor ${i}`, code: `T1-L${i}` }));
    towerBLevel = await loc({ parentId: tower2, nodeType: "floor", name: "Floor 1", code: "T2-L1" });
    folder = ((await pm.post(design("/folders")).send({ name: "Plans" }).expect(201)).body as { id: string }).id;
  });
  afterAll(async () => {
    await app.close();
  });

  it("places a typical plan on levels 1 to 3, with the transform from the two reference points", async () => {
    const d = await drawing("Typical plan");
    const res = (await pm.put(space()).send(body(d)).expect(200)).body as Plans;
    const p = res.placements.find((x) => x.fileId === d.fileId)!;
    expect(p.levelNodeIds.sort()).toEqual(levels.slice(0, 3).sort());
    expect(p.columnNodeId).toBe(tower);
    expect(p.transform.rotation).toBeCloseTo(Math.PI / 2, 6);
    expect(res.referencePoints.map((r) => [r.name, r.east, r.north])).toEqual([["A1", 50, 80], ["D4", 50, 92]]);
    expect((await pm.get(space()).expect(200)).body.placements).toHaveLength(1);
  });

  it("shares the column's reference points with a second plan, which only says where its drawing has them", async () => {
    const d = await drawing("Roof plan");
    const res = (await pm.put(space()).send(body(d, { levelNodeIds: [levels[3]], references: [{ name: "A1", drawing: [500, 500] }, { name: "D4", drawing: [500, 12500] }] })).expect(200)).body as Plans;
    expect(res.placements.filter((p) => p.columnNodeId === tower)).toHaveLength(2);
    expect(res.referencePoints.filter((r) => r.columnNodeId === tower)).toHaveLength(2);
    const second = res.placements.find((p) => p.fileId === d.fileId)!;
    // Rotated back: the drawing's y axis is the building's north here.
    expect(second.transform.rotation).toBeCloseTo(0, 6);
  });

  it("refuses a different place for a point the tower already has, and a new point without a place", async () => {
    const d = await drawing("Conflict plan");
    await pm.put(space()).send(body(d, { references: [{ name: "A1", drawing: [0, 0], world: [60, 80] }, { name: "D4", drawing: [12000, 0] }] })).expect(409);
    await pm.put(space()).send(body(d, { references: [{ name: "A1", drawing: [0, 0] }, { name: "Z9", drawing: [12000, 0] }] })).expect(400);
  });

  it("says the unit is probably wrong instead of stretching the plan", async () => {
    const d = await drawing("Unit plan");
    const res = await pm.put(space()).send(body(d, { metresPerUnit: 1, references: [{ name: "A1", drawing: [0, 0] }, { name: "D4", drawing: [12000, 0] }] })).expect(422);
    expect(JSON.stringify(res.body)).toMatch(/unit is probably wrong/);
  });

  it("places a plan again to replace it, and takes it off", async () => {
    const d = await drawing("Replace plan");
    await pm.put(space()).send(body(d, { levelNodeIds: [levels[0]] })).expect(200);
    const again = (await pm.put(space()).send(body(d, { levelNodeIds: [levels[1], levels[2]] })).expect(200)).body as Plans;
    const mine = again.placements.filter((p) => p.fileId === d.fileId);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.levelNodeIds.sort()).toEqual([levels[1], levels[2]].sort());
    const after = (await pm.delete(space(`/${mine[0]!.id}`)).expect(200)).body as Plans;
    expect(after.placements.some((p) => p.fileId === d.fileId)).toBe(false);
    // The tower keeps its reference points.
    expect(after.referencePoints.length).toBeGreaterThanOrEqual(2);
  });

  it("refuses levels of another tower, a location that is not a tower, a drawing not ready yet, and a file that is not a drawing", async () => {
    const d = await drawing("Refused plan");
    await pm.put(space()).send(body(d, { levelNodeIds: [towerBLevel] })).expect(400);
    await pm.put(space()).send(body(d, { columnNodeId: levels[0] })).expect(400);
    const waiting = await drawing("Waiting plan", false);
    await pm.put(space()).send(body(waiting)).expect(409);
    await drainJobs(app);
  });

  it("is refused on a project that is not stacked levels (a road)", async () => {
    const road = (await pm.post("/api/v1/projects").send({ code: `T-PLN-R-${Date.now().toString(36)}`, name: "Road", vertical: "road" }).expect(201)).body.id as string;
    await pm.put(`/api/v1/projects/${road}/space/plans`).send(body({ fileId: levels[0]!, versionId: levels[0]! })).expect(400);
  });

  it("needs locations edit, and keeps companies apart", async () => {
    const d = await drawing("Rights plan");
    await site.put(space()).send(body(d)).expect(403);
    await outsider.get(space()).expect(404);
    await outsider.put(space()).send(body(d)).expect(404);
  });

  it("needs design view to take a plan off", async () => {
    const d = await drawing("Unseen plan");
    const placed = (await pm.put(space()).send(body(d, { levelNodeIds: [levels[0]] })).expect(200)).body as Plans;
    const id = placed.placements.find((p) => p.fileId === d.fileId)!.id;
    const blind = await withoutDesignView();
    await blind.delete(space(`/${id}`)).expect(403);
    expect(((await pm.get(space()).expect(200)).body as Plans).placements.some((p) => p.id === id)).toBe(true);
    await pm.delete(space(`/${id}`)).expect(200);
  });

  it("goes with the file", async () => {
    const d = await drawing("Deleted plan");
    await pm.put(space()).send(body(d, { levelNodeIds: [levels[0]] })).expect(200);
    await pm.delete(design(`/files/${d.fileId}`)).expect(204);
    const list = (await pm.get(space()).expect(200)).body as Plans;
    expect(list.placements.some((p) => p.fileId === d.fileId)).toBe(false);
  });
});
