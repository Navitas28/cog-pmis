import { type INestApplication } from "@nestjs/common";
import { BUILDING_PACK, INVALID_FOOTPRINT, ROAD_PACK, spaceModelSchema, type SpaceModel } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";
import { fakePlacement } from "./placement-fixture";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** A closed rectangle from (lon, lat), `dx` by `dy` degrees. */
function rect(lon: number, lat: number, dx: number, dy: number) {
  const r = (v: number) => Math.round(v * 1e7) / 1e7;
  return {
    type: "Polygon" as const,
    coordinates: [
      [
        [lon, lat],
        [r(lon + dx), lat],
        [r(lon + dx), r(lat + dy)],
        [lon, r(lat + dy)],
        [lon, lat],
      ] as [number, number][],
    ],
  };
}

/** A straight line heading north-east from (lon, lat), `metres` long, one vertex every 100 m. */
function line(lon: number, lat: number, metres: number) {
  const coords: [number, number][] = [];
  for (let m = 0; m <= metres; m += 100) coords.push([lon + (m * Math.SQRT1_2) / 108_900, lat + (m * Math.SQRT1_2) / 110_600]);
  return { type: "LineString" as const, coordinates: coords };
}

const SITE = rect(77.6, 12.9, 0.002, 0.001);
const FOOTPRINT = rect(77.6005, 12.9003, 0.0004, 0.0002);

describe("3D space model", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let seq = 0;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
  });
  afterAll(async () => {
    await db?.end();
    await app.close();
  });

  const model = async (agent: Agent, projectId: string) => spaceModelSchema.parse((await agent.get(`/api/v1/projects/${projectId}/space`).expect(200)).body) as SpaceModel;

  /** A building project with a site, a building, a tower of the given levels (in sort order) and a second tower. */
  async function building(levels: string[]) {
    seq += 1;
    const id = (await pm.post("/api/v1/projects").send({ code: `T-SPC-B${seq}`, name: `Space building ${seq}`, vertical: "building" }).expect(201)).body.id as string;
    const url = (p: string) => `/api/v1/projects/${id}${p}`;
    const siteNode = (await pm.post(url("/locations")).send({ nodeType: "site", name: "Main site", code: "S1" }).expect(201)).body.id as string;
    const block = (await pm.post(url("/locations")).send({ parentId: siteNode, nodeType: "building", name: "Block A", code: "BA" }).expect(201)).body.id as string;
    const tower = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 1", code: "T1" }).expect(201)).body.id as string;
    const levelIds: Record<string, string> = {};
    for (const [i, name] of levels.entries()) {
      levelIds[name] = (await pm.post(url("/locations")).send({ parentId: tower, nodeType: "floor", name, code: `T1-L${i}` }).expect(201)).body.id as string;
    }
    const tower2 = (await pm.post(url("/locations")).send({ parentId: block, nodeType: "tower", name: "Tower 2", code: "T2" }).expect(201)).body.id as string;
    return { id, siteNode, block, tower, tower2, levelIds };
  }

  const answers = (groundLevelNodeId: string) => ({
    footprint: FOOTPRINT,
    groundLevelNodeId,
    groundLevelHeightM: 3.6,
    typicalLevelHeightM: 3,
    belowGroundLevelHeightM: 3.3,
  });

  it("gives an empty building model before any geometry: nodes in tree order, no origin or bounds", async () => {
    const b = await building(["Basement", "Ground floor", "Floor 1"]);
    const m = await model(pm, b.id);
    expect(m).toMatchObject({ projectId: b.id, vertical: "building", space: BUILDING_PACK.space, origin: null, site: null, bounds: null, alignment: null, crossSection: null });
    expect(m.nodes.map((n) => n.name)).toEqual(["Main site", "Block A", "Tower 1", "Basement", "Ground floor", "Floor 1", "Tower 2"]);
    expect(m.nodes.map((n) => n.depth)).toEqual([0, 1, 2, 3, 3, 3, 2]);
    expect(m.nodes[2]).toMatchObject({ id: b.tower, parentId: b.block, nodeType: "tower", code: "T1", shape: null, resolvedFootprint: null });
  });

  it("generates the tower's levels from the building questions: below-ground levels downward from 0, the rest stacked up", async () => {
    const b = await building(["Basement 2", "Basement 1", "Ground floor", "Floor 1", "Floor 2"]);
    const r = await pm.put(`/api/v1/projects/${b.id}/space/buildings/${b.tower}`).send(answers(b.levelIds["Ground floor"]!)).expect(200);
    const m = spaceModelSchema.parse(r.body);
    const byName = new Map(m.nodes.map((n) => [n.name, n]));
    expect(byName.get("Tower 1")!.shape).toEqual({ source: "generated", footprint: FOOTPRINT, baseElevationM: null, heightM: null });
    const levels = ["Basement 2", "Basement 1", "Ground floor", "Floor 1", "Floor 2"].map((name) => byName.get(name)!);
    expect(levels.map((n) => [n.shape!.source, n.shape!.footprint, n.shape!.baseElevationM, n.shape!.heightM])).toEqual([
      ["generated", null, -6.6, 3.3],
      ["generated", null, -3.3, 3.3],
      ["generated", null, 0, 3.6],
      ["generated", null, 3.6, 3],
      ["generated", null, 6.6, 3],
    ]);
    // Levels inherit the tower's footprint; nodes above the tower and the other tower have none.
    expect(levels.every((n) => JSON.stringify(n.resolvedFootprint) === JSON.stringify(FOOTPRINT))).toBe(true);
    expect(byName.get("Block A")!.resolvedFootprint).toBeNull();
    expect(byName.get("Tower 2")!.shape).toBeNull();
    // With no site, the origin is the footprint's centre and the bounds are the footprint's.
    expect(m.origin!.lon).toBeCloseTo(77.6007, 6);
    expect(m.origin!.lat).toBeCloseTo(12.9004, 6);
    expect(m.bounds).toEqual([77.6005, 12.9003, 77.6009, 12.9005]);
    expect(await model(pm, b.id)).toEqual(m);

    // A site moves the origin to its centre and widens the bounds.
    await pm.put(`/api/v1/projects/${b.id}/spatial/site`).send({ geometry: SITE }).expect(200);
    const sited = await model(pm, b.id);
    expect(sited.site).toEqual(SITE);
    expect(sited.origin!.lon).toBeCloseTo(77.601, 6);
    expect(sited.origin!.lat).toBeCloseTo(12.9005, 6);
    expect(sited.bounds).toEqual([77.6, 12.9, 77.602, 12.901]);
  });

  it("re-running the questions replaces generated shapes only; imported shapes stay and generated levels stack against them", async () => {
    const b = await building(["Basement 1", "Ground floor", "Floor 1", "Floor 2", "Floor 3"]);
    const url = `/api/v1/projects/${b.id}/space/buildings/${b.tower}`;
    await pm.put(url).send(answers(b.levelIds["Ground floor"]!)).expect(200);
    // Floor 2 comes from a CAD plan, taller than typical; Floor 3 from an IFC model without elevations yet.
    const plan = await fakePlacement(db, b.id, b.tower);
    await db.query(`update node_shapes set source = 'dxf', placement_id = $2, base_elevation_m = 6.6, height_m = 4.5 where node_id = $1`, [b.levelIds["Floor 2"], plan]);
    await db.query(`update node_shapes set source = 'ifc', placement_id = $2, base_elevation_m = null, height_m = null where node_id = $1`, [b.levelIds["Floor 3"], plan]);

    const moved = rect(77.61, 12.91, 0.0003, 0.0003);
    const m = spaceModelSchema.parse(
      (
        await pm
          .put(url)
          .send({ ...answers(b.levelIds["Floor 1"]!), footprint: moved, groundLevelHeightM: 4, typicalLevelHeightM: 3.2, belowGroundLevelHeightM: 2.8 })
          .expect(200)
      ).body,
    );
    const shape = (name: string) => m.nodes.find((n) => n.name === name)!.shape!;
    expect(shape("Tower 1")).toMatchObject({ source: "generated", footprint: moved });
    expect([shape("Basement 1"), shape("Ground floor"), shape("Floor 1"), shape("Floor 2"), shape("Floor 3")].map((s) => [s.source, s.baseElevationM, s.heightM])).toEqual([
      ["generated", -5.6, 2.8],
      ["generated", -2.8, 2.8],
      ["generated", 0, 4],
      ["dxf", 6.6, 4.5],
      ["ifc", null, null],
    ]);
  });

  it("stacks generated levels below and above an imported level that sits at its own elevation", async () => {
    const b = await building(["Basement 2", "Basement 1", "Ground floor", "Floor 1", "Floor 2"]);
    const url = `/api/v1/projects/${b.id}/space/buildings/${b.tower}`;
    await pm.put(url).send(answers(b.levelIds["Ground floor"]!)).expect(200);
    const plan = await fakePlacement(db, b.id, b.tower);
    await db.query(`update node_shapes set source = 'dxf', placement_id = $2, base_elevation_m = -4, height_m = 4 where node_id = $1`, [b.levelIds["Basement 1"], plan]);
    await db.query(`update node_shapes set source = 'dxf', placement_id = $2, base_elevation_m = 3.6, height_m = 5 where node_id = $1`, [b.levelIds["Floor 1"], plan]);
    const m = spaceModelSchema.parse((await pm.put(url).send(answers(b.levelIds["Ground floor"]!)).expect(200)).body);
    const shape = (name: string) => m.nodes.find((n) => n.name === name)!.shape!;
    expect(["Basement 2", "Basement 1", "Ground floor", "Floor 1", "Floor 2"].map((n) => [shape(n).source, shape(n).baseElevationM, shape(n).heightM])).toEqual([
      ["generated", -7.3, 3.3],
      ["dxf", -4, 4],
      ["generated", 0, 3.6],
      ["dxf", 3.6, 5],
      ["generated", 8.6, 3],
    ]);
  });

  it("refuses building questions for a node of the wrong type, a ground level outside the column, an imported column shape or a bad footprint", async () => {
    const b = await building(["Ground floor", "Floor 1"]);
    const other = await building(["Ground floor"]);
    const put = (nodeId: string, body: object) => pm.put(`/api/v1/projects/${b.id}/space/buildings/${nodeId}`).send(body);

    expect((await put(b.block, answers(b.levelIds["Ground floor"]!)).expect(400)).body.message).toBe("Only a tower takes these shape questions, not this location");
    expect((await put(b.tower, answers(b.tower2)).expect(400)).body.message).toBe("The ground level must be a floor of Tower 1");
    await put(b.tower, answers(other.levelIds["Ground floor"]!)).expect(400);
    // A node of another project is not found here.
    expect((await put(other.tower, answers(other.levelIds["Ground floor"]!)).expect(404)).body.message).toBe("Location not found");
    await put("not-a-uuid", answers(b.levelIds["Ground floor"]!)).expect(404);
    await put(b.tower, { ...answers(b.levelIds["Ground floor"]!), typicalLevelHeightM: 1 }).expect(400);

    const bowtie = {
      type: "Polygon",
      coordinates: [
        [
          [77.59, 12.97],
          [77.6, 12.98],
          [77.6, 12.97],
          [77.59, 12.98],
          [77.59, 12.97],
        ],
      ],
    };
    const refused = (await put(b.tower, { ...answers(b.levelIds["Ground floor"]!), footprint: bowtie }).expect(400)).body;
    expect(refused.message).toMatch(/^The footprint is not valid: Self-intersection/);
    expect(refused.code).toBe(INVALID_FOOTPRINT);
    expect((await model(pm, b.id)).nodes.every((n) => n.shape === null)).toBe(true);

    await pm.put(`/api/v1/projects/${b.id}/space/buildings/${b.tower}`).send(answers(b.levelIds["Ground floor"]!)).expect(200);
    await db.query(`update node_shapes set source = 'ifc', placement_id = $2 where node_id = $1`, [b.tower, await fakePlacement(db, b.id, b.tower)]);
    expect((await put(b.tower, answers(b.levelIds["Ground floor"]!)).expect(409)).body.message).toBe("The shape of Tower 1 comes from an imported IFC file and is not regenerated");

    // Site staff see the model of their project but cannot change it.
    const seeded = ((await site.get("/api/v1/projects").expect(200)).body as { id: string; vertical: string }[]).find((p) => p.vertical === "building")!;
    const tower = (await model(site, seeded.id)).nodes.find((n) => n.nodeType === "tower")!;
    await site.put(`/api/v1/projects/${seeded.id}/space/buildings/${tower.id}`).send(answers(b.levelIds["Ground floor"]!)).expect(403);
  });

  const CROSS_SECTION = {
    carriagewayWidthM: 7,
    medianWidthM: 1.5,
    shoulderWidthM: 1.5,
    layers: ROAD_PACK.layers.map((l) => ({ layer: l.key, thicknessM: l.thicknessM! })),
  };

  it("keeps one cross-section per road alignment, with layers of the pack only, and draws the alignment once its line is in", async () => {
    seq += 1;
    const id = (await pm.post("/api/v1/projects").send({ code: `T-SPC-R${seq}`, name: `Space road ${seq}`, vertical: "road", lengthM: 5000 }).expect(201)).body.id as string;
    const url = `/api/v1/projects/${id}/space/cross-section`;

    const empty = await model(pm, id);
    expect(empty).toMatchObject({ vertical: "road", space: { kind: "corridor" }, origin: null, bounds: null, alignment: null, crossSection: null });

    const unknown = await pm
      .put(url)
      .send({ ...CROSS_SECTION, layers: [{ layer: "gsb", thicknessM: 0.2 }, { layer: "tiles", thicknessM: 0.1 }] })
      .expect(400);
    expect(unknown.body.message).toBe('"tiles" is not a layer of this project. Use one of: subgrade, gsb, wmm, dbm, bc');
    await pm.put(url).send({ ...CROSS_SECTION, carriagewayWidthM: 0 }).expect(400);
    const upsideDown = await pm.put(url).send({ ...CROSS_SECTION, layers: [...CROSS_SECTION.layers].reverse() }).expect(400);
    expect(upsideDown.body.message).toBe("Layers go bottom up in construction order: dbm comes before bc");

    // The template does not need the line: it is kept on the alignment and shows before the line is imported.
    const first = spaceModelSchema.parse((await pm.put(url).send(CROSS_SECTION).expect(200)).body);
    expect(first.crossSection).toEqual(CROSS_SECTION);
    expect(first.alignment).toBeNull();

    const narrower = { ...CROSS_SECTION, carriagewayWidthM: 5.5, medianWidthM: 0, layers: [{ layer: "wmm", thicknessM: 0.3 }, { layer: "bc", thicknessM: 0.05 }] };
    expect(spaceModelSchema.parse((await pm.put(url).send(narrower).expect(200)).body).crossSection).toEqual(narrower);

    const l = line(76.6, 12.3, 5000);
    await pm.put(`/api/v1/projects/${id}/spatial/alignment`).send({ geometry: l }).expect(200);
    const m = await model(pm, id);
    expect(m.crossSection).toEqual(narrower);
    expect(m.alignment).toMatchObject({ name: expect.any(String), startChainage: 0, endChainage: 5000 });
    expect(m.alignment!.geometry.coordinates).toHaveLength(l.coordinates.length);
    expect(Math.abs(m.alignment!.lengthM - 5000)).toBeLessThan(25);
    // The origin is the line's midpoint; the bounds are the line's.
    expect(m.origin!.lon).toBeCloseTo(76.6 + (2500 * Math.SQRT1_2) / 108_900, 4);
    expect(m.origin!.lat).toBeCloseTo(12.3 + (2500 * Math.SQRT1_2) / 110_600, 4);
    expect(m.bounds![0]).toBeCloseTo(76.6, 6);
    expect(m.bounds![3]).toBeCloseTo(l.coordinates.at(-1)![1], 6);
    expect(m.nodes[0]).toMatchObject({ nodeType: "package", depth: 0, shape: null });
  });

  it("refuses a cross-section for a project without an alignment", async () => {
    const b = await building(["Ground floor"]);
    expect((await pm.put(`/api/v1/projects/${b.id}/space/cross-section`).send(CROSS_SECTION).expect(404)).body.message).toBe("This project has no alignment");
  });

  it("keeps every space endpoint to the caller's company", async () => {
    const b = await building(["Ground floor", "Floor 1"]);
    await pm.put(`/api/v1/projects/${b.id}/space/buildings/${b.tower}`).send(answers(b.levelIds["Ground floor"]!)).expect(200);
    seq += 1;
    const road = (await pm.post("/api/v1/projects").send({ code: `T-SPC-R${seq}`, name: `Space road ${seq}`, vertical: "road", lengthM: 5000 }).expect(201)).body.id as string;
    await pm.put(`/api/v1/projects/${road}/space/cross-section`).send(CROSS_SECTION).expect(200);
    const before = [await model(pm, b.id), await model(pm, road)];

    await other.get(`/api/v1/projects/${b.id}/space`).expect(404);
    await other.get(`/api/v1/projects/${road}/space`).expect(404);
    await other
      .put(`/api/v1/projects/${b.id}/space/buildings/${b.tower}`)
      .send({ ...answers(b.levelIds["Ground floor"]!), typicalLevelHeightM: 4 })
      .expect(404);
    await other
      .put(`/api/v1/projects/${road}/space/cross-section`)
      .send({ ...CROSS_SECTION, carriagewayWidthM: 3 })
      .expect(404);

    // The other company's own project cannot reach this company's nodes either (its seeded project, so no new project
    // shows in that company's lists).
    const theirs = ((await other.get("/api/v1/projects").expect(200)).body as { id: string }[])[0]!.id;
    await other
      .put(`/api/v1/projects/${theirs}/space/buildings/${b.tower}`)
      .send(answers(b.levelIds["Ground floor"]!))
      .expect(404);
    expect((await model(other, theirs)).nodes.map((n) => n.id)).not.toContain(b.tower);

    expect([await model(pm, b.id), await model(pm, road)]).toEqual(before);
  });
});
