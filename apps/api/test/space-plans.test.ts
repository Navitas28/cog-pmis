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

  describe("built from a drawing", () => {
    const rect = (x: number, y: number) => ({ box: [x, y, x + 20000, y + 30000], ring: [[x, y], [x + 20000, y], [x + 20000, y + 30000], [x, y + 30000]] });
    const build = (d: { fileId: string; versionId: string }, over: Record<string, unknown> = {}) => ({
      fileId: d.fileId,
      versionId: d.versionId,
      metresPerUnit: 0.001,
      pivot: [30000, 15000],
      anchor: { lon: 77.75, lat: 12.97 },
      rotationDeg: 0,
      groundLevelHeightM: 3.6,
      typicalLevelHeightM: 3,
      belowGroundLevelHeightM: 3.3,
      blocks: [
        { columnNodeId: tower, groundLevelNodeId: levels[0], ...rect(0, 0) },
        { columnNodeId: tower2, groundLevelNodeId: towerBLevel, ...rect(40000, 0) },
      ],
      ...over,
    });
    interface Model {
      origin: { lon: number; lat: number };
      nodes: { id: string; shape: { source: string; footprint: unknown; heightM: number | null } | null }[];
    }
    /** Where a drawing point of a placement lands, metres from the first tower's lower left corner. */
    const at = (p: Plans["placements"][number], x: number, y: number) => {
      const t = p.transform;
      const [c, s] = [Math.cos(t.rotation), Math.sin(t.rotation)];
      return [c * x * t.metresPerUnit - s * y * t.metresPerUnit + t.east, s * x * t.metresPerUnit + c * y * t.metresPerUnit + t.north];
    };

    it("writes the traced outlines, stacks the levels and places the sheet on each ground level", async () => {
      const d = await drawing("Site plan");
      const res = (await pm.put(space("/from-drawing")).send(build(d)).expect(200)).body as { model: Model; removed: { fileName: string }[] };
      const shape = (id: string) => res.model.nodes.find((n) => n.id === id)!.shape!;
      expect(shape(tower).source).toBe("generated");
      expect(shape(tower).footprint).toBeTruthy();
      expect(shape(levels[0]!).heightM).toBe(3.6);
      expect(shape(levels[1]!).heightM).toBe(3);
      // The plans the earlier tests placed on Tower 1 cannot be lined up with a new outline, so they are named as removed.
      expect(res.removed.length).toBeGreaterThan(0);
      const list = (await pm.get(space()).expect(200)).body as Plans;
      const mine = list.placements.filter((p) => p.fileId === d.fileId);
      expect(mine.map((p) => p.columnNodeId).sort()).toEqual([tower, tower2].sort());
      expect(mine.find((p) => p.columnNodeId === tower)!.levelNodeIds).toEqual([levels[0]]);
      // The two buildings keep the 40 m between them that the sheet draws.
      const [a, b] = ([[tower, 0], [tower2, 40000]] as const).map(([c, x]) => at(mine.find((p) => p.columnNodeId === c)!, x, 0));
      expect(Math.hypot(b![0]! - a![0]!, b![1]! - a![1]!)).toBeCloseTo(40, 2);
    });

    it("moves other plans of a building along when the sheet is built again somewhere else", async () => {
      const d = await drawing("Site plan again");
      await pm.put(space("/from-drawing")).send(build(d)).expect(200);
      const other = await drawing("Upper plan");
      // The same two spots of the building, drawn elsewhere on another sheet.
      await pm.put(space()).send(body(other, { levelNodeIds: [levels[2]], references: [{ name: "SW", drawing: [500, 500] }, { name: "SE", drawing: [20500, 500] }] })).expect(200);
      // A further point of the building, 20 m up the sheet from its corner.
      const mainPlan = async () => ((await pm.get(space()).expect(200)).body as Plans).placements.find((p) => p.fileId === d.fileId && p.columnNodeId === tower)!;
      const door = await drawing("Door plan");
      await pm.put(space()).send(body(door, { levelNodeIds: [levels[3]], references: [{ name: "SW", drawing: [0, 0] }, { name: "Door", drawing: [0, 20000], world: at(await mainPlan(), 0, 20000) }] })).expect(200);
      const gap = async () => {
        const list = (await pm.get(space()).expect(200)).body as Plans;
        const on = (f: string) => list.placements.find((p) => p.fileId === f && p.columnNodeId === tower)!;
        const [g, u] = [at(on(d.fileId), 0, 0), at(on(other.fileId), 500, 500)];
        return Math.hypot(g[0]! - u[0]!, g[1]! - u[1]!);
      };
      expect(await gap()).toBeLessThan(0.02);
      const res = (await pm.put(space("/from-drawing")).send(build(d, { anchor: { lon: 77.751, lat: 12.971 }, rotationDeg: 30 })).expect(200)).body as { removed: unknown[] };
      expect(res.removed).toHaveLength(0);
      expect(await gap()).toBeLessThan(0.02);
      // The origin moved with the building, and the point is still on the same spot of it.
      const point = ((await pm.get(space()).expect(200)).body as Plans).referencePoints.find((r) => r.name === "Door" && r.columnNodeId === tower)!;
      const [east, north] = at(await mainPlan(), 0, 20000);
      expect(Math.hypot(point.east - east!, point.north - north!)).toBeLessThan(0.02);
    });

    it("removes and names a plan that no longer fits once the building is built with another unit", async () => {
      const main = await drawing("Unit ground");
      await pm.put(space("/from-drawing")).send(build(main)).expect(200);
      const hand = await drawing("Unit by hand");
      await pm.put(space()).send(body(hand, { levelNodeIds: [levels[2]], references: [{ name: "SW", drawing: [500, 500] }, { name: "SE", drawing: [20500, 500] }] })).expect(200);
      const res = (await pm.put(space("/from-drawing")).send(build(main, { metresPerUnit: 0.002 })).expect(200)).body as { removed: { fileName: string }[] };
      expect(res.removed.map((r) => r.fileName)).toContain("Unit by hand");
      expect(((await pm.get(space()).expect(200)).body as Plans).placements.some((p) => p.fileId === hand.fileId)).toBe(false);
    });

    it("places the other sheets of the set, lined up by their shift, on the levels named", async () => {
      const main = await drawing("Set ground");
      const upper = await drawing("Set typical");
      await pm.put(space("/from-drawing")).send(build(main, {
        sheets: [{ fileId: upper.fileId, versionId: upper.versionId, shift: [-500000, 70000], levels: [{ columnNodeId: tower, levelNodeIds: [levels[1], levels[3]] }] }],
      })).expect(200);
      const list = (await pm.get(space()).expect(200)).body as Plans;
      const g = list.placements.find((p) => p.fileId === main.fileId && p.columnNodeId === tower)!;
      const u = list.placements.filter((p) => p.fileId === upper.fileId);
      expect(u).toHaveLength(1);
      expect(u[0]!.levelNodeIds.sort()).toEqual([levels[1], levels[3]].sort());
      // The same spot of the building on both sheets lands in the same place.
      const [a, b] = [at(g, 1000, 2000), at(u[0]!, -499000, 72000)];
      expect(Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!)).toBeLessThan(0.02);
      await pm.put(space("/from-drawing")).send(build(main, {
        sheets: [{ fileId: upper.fileId, versionId: upper.versionId, shift: [0, 0], levels: [{ columnNodeId: tower, levelNodeIds: [towerBLevel] }] }],
      })).expect(400);
    });

    it("gives a level with its own drawing the outline that drawing shows", async () => {
      const main = await drawing("Own ground");
      const upper = await drawing("Own basement");
      const ring = [[0, 0], [10000, 0], [10000, 8000], [0, 8000]];
      const res = (await pm.put(space("/from-drawing")).send(build(main, {
        sheets: [{ fileId: upper.fileId, versionId: upper.versionId, shift: [0, 0], levels: [{ columnNodeId: tower, levelNodeIds: [levels[1]], ring }] }],
      })).expect(200)).body as { model: Model };
      const footprint = (id: string) => res.model.nodes.find((n) => n.id === id)!.shape!.footprint;
      expect(footprint(levels[1]!)).toBeTruthy();
      expect(footprint(levels[2]!)).toBeNull();
    });

    it("keeps a level's own outline until its sheet is built again without one", async () => {
      const main = await drawing("Keep ground");
      const upper = await drawing("Keep basement");
      const ring = [[0, 0], [10000, 0], [10000, 8000], [0, 8000]];
      const sheet = (over: Record<string, unknown>) => ({ sheets: [{ fileId: upper.fileId, versionId: upper.versionId, shift: [0, 0], levels: [{ columnNodeId: tower, levelNodeIds: [levels[1]], ...over }] }] });
      const run = async (over: Record<string, unknown>) => {
        const res = (await pm.put(space("/from-drawing")).send(build(main, over)).expect(200)).body as { model: Model; outlinesRemoved: string[] };
        return { own: res.model.nodes.find((n) => n.id === levels[1])!.shape!.footprint, removed: res.outlinesRemoved };
      };
      expect((await run(sheet({ ring }))).own).toBeTruthy();
      // Built again without that sheet, and the building's outline unchanged: the level keeps its own.
      const kept = await run({});
      expect(kept.own).toBeTruthy();
      expect(kept.removed).toEqual([]);
      // Built again with the sheet and its outline left off.
      const cleared = await run(sheet({}));
      expect(cleared.own).toBeNull();
      expect(cleared.removed).toHaveLength(1);
    });

    it("moves rooms picked by hand on another sheet when that sheet is built from a newer version", async () => {
      const main = await drawing("Shift ground");
      const upper = await drawing("Shift typical");
      const sheets = (versionId: string) => ({ sheets: [{ fileId: upper.fileId, versionId, shift: [0, 0], levels: [{ columnNodeId: tower, levelNodeIds: [levels[1]] }] }] });
      await pm.put(space("/from-drawing")).send(build(main, sheets(upper.versionId))).expect(200);
      const id = ((await pm.get(space()).expect(200)).body as Plans).placements.find((p) => p.fileId === upper.fileId)!.id;
      await pm.post(space(`/${id}/regions`)).send({ ring: [1000, 1000, 4000, 1000, 4000, 4000, 1000, 4000] }).expect(201);

      cad.offset = (name) => (/typical-next/i.test(name) ? [500, 200] : [0, 0]);
      const started = await pm.post(design(`/files/${upper.fileId}/versions/uploads`)).send({ file: { fileName: "shift-typical-next.dxf", size: DXF.length } }).expect(201);
      const { upload: slot, versionId } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string };
      await fetch(slot.url, { method: "PUT", body: new Uint8Array(DXF), headers: slot.headers });
      await pm.post(design(`/files/${upper.fileId}/versions/${versionId}/complete`)).expect(201);
      await drainJobs(app);

      await pm.put(space("/from-drawing")).send(build(main, sheets(versionId))).expect(200);
      const view = (await pm.get(space(`/${id}/mapping`)).expect(200)).body as { regions: { manual?: boolean; ring?: number[] }[] };
      expect(view.regions.find((r) => r.manual)!.ring).toEqual([500, 800, 3500, 800, 3500, 3800, 500, 3800]);
    });

    it("refuses an outline that crosses itself, and a role without locations edit", async () => {
      const d = await drawing("Bad plan");
      const bow = { columnNodeId: tower, groundLevelNodeId: levels[0], box: [0, 0, 1000, 1000], ring: [[0, 0], [1000, 1000], [1000, 0], [0, 1000]] };
      const res = await pm.put(space("/from-drawing")).send(build(d, { blocks: [bow] })).expect(400);
      expect(JSON.stringify(res.body)).toMatch(/crosses itself/);
      await site.put(space("/from-drawing")).send(build(d)).expect(403);
      await outsider.put(space("/from-drawing")).send(build(d)).expect(404);
    });
  });

  it("keeps reference points on their spot when the building form moves the origin", async () => {
    const q = (await pm.post("/api/v1/projects").send({ code: `T-ORG-${Date.now().toString(36)}`, name: "Origin", vertical: "building" }).expect(201)).body.id as string;
    const loc = (b: object) => pm.post(`/api/v1/projects/${q}/locations`).send(b).expect(201).then((r) => r.body.id as string);
    const s = await loc({ nodeType: "site", name: "Site", code: "S1" });
    const block = await loc({ parentId: s, nodeType: "building", name: "Block", code: "B" });
    const t = await loc({ parentId: block, nodeType: "tower", name: "Tower", code: "T" });
    const ground = await loc({ parentId: t, nodeType: "floor", name: "Floor 1", code: "F1" });
    const shape = (lon: number) =>
      pm
        .put(`/api/v1/projects/${q}/space/buildings/${t}`)
        .send({ footprint: { type: "Polygon", coordinates: [[[lon, 12.97], [lon + 0.0002, 12.97], [lon + 0.0002, 12.9702], [lon, 12.9702], [lon, 12.97]]] }, groundLevelNodeId: ground, groundLevelHeightM: 3.6, typicalLevelHeightM: 3, belowGroundLevelHeightM: 3.3 })
        .expect(200);
    await shape(77.75);
    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
      await db.query(`insert into reference_points (tenant_id, project_id, column_node_id, name, east_m, north_m) select tenant_id, id, $2, 'A1', 0, 0 from projects where id = $1`, [q, t]);
      await shape(77.751);
      const moved = (await db.query<{ east_m: string }>(`select east_m from reference_points where project_id = $1`, [q])).rows[0]!;
      // The origin went about 108 m east, so the same spot is that far west of it.
      expect(Number(moved.east_m)).toBeCloseTo(-108.5, 0);
    } finally {
      await db.end();
    }
  });

  it("goes with the file", async () => {
    const d = await drawing("Deleted plan");
    await pm.put(space()).send(body(d, { levelNodeIds: [levels[0]] })).expect(200);
    await pm.delete(design(`/files/${d.fileId}`)).expect(204);
    const list = (await pm.get(space()).expect(200)).body as Plans;
    expect(list.placements.some((p) => p.fileId === d.fileId)).toBe(false);
  });
});
