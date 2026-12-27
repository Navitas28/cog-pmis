import { type INestApplication } from "@nestjs/common";
import type request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type MappingResult, type MappingView, type PlansResponse, type SpaceModel, toLonLat } from "@pmis/shared";
import { FixtureCadConverter } from "../src/design/cad/cad-converter.fixture";
import { createTestApp, drainJobs, loginAs } from "./helpers";

type Agent = ReturnType<typeof request.agent>;
interface ModelNode {
  id: string;
  name: string;
  shape: { source: string; footprint: { coordinates: number[][][] } | null; baseElevationM: number | null; heightM: number | null } | null;
}

const DXF = Buffer.from("0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0\n20\n0\n11\n1\n21\n1\n0\nENDSEC\n0\nEOF\n");
const square = (x: number, y: number) => [x, y, x + 4000, y, x + 4000, y + 4000, x, y + 4000];
/** The footprint of the tower, near Whitefield, about 20 m by 15 m. */
const FOOTPRINT = { type: "Polygon", coordinates: [[[77.7482, 12.9703], [77.74838, 12.9703], [77.74838, 12.97043], [77.7482, 12.97043], [77.7482, 12.9703]]] };

/** Regions of a placed plan become the shapes of location nodes (plan slice 6, ADR 0039). */
describe("plan regions and model mapping", () => {
  let app: INestApplication;
  let pm: Agent;
  let project: string;
  let folder: string;
  let tower: string;
  const levels: string[] = [];
  const units: Record<string, string> = {};
  const cad = new FixtureCadConverter();
  const space = (p = "") => `/api/v1/projects/${project}/space${p}`;
  const design = (p = "") => `/api/v1/projects/${project}/design${p}`;
  const nodes = async () => ((await pm.get(space()).expect(200)).body.nodes as ModelNode[]);
  const shapeOf = async (id: string) => (await nodes()).find((n) => n.id === id)!.shape;

  async function upload(name: string, fileId?: string): Promise<{ fileId: string; versionId: string }> {
    const started = await pm
      .post(fileId ? design(`/files/${fileId}/versions/uploads`) : design("/files/uploads"))
      .send({ ...(fileId ? {} : { folderId: folder, name }), file: { fileName: `${name}.dxf`, size: DXF.length } })
      .expect(201);
    const { upload: slot, versionId, fileId: id } = started.body as { upload: { url: string; headers: Record<string, string> }; versionId: string; fileId: string };
    await fetch(slot.url, { method: "PUT", body: new Uint8Array(DXF), headers: slot.headers });
    await pm.post(design(`/files/${id}/versions/${versionId}/complete`)).expect(201);
    await drainJobs(app);
    return { fileId: id, versionId };
  }
  const place = (d: { fileId: string; versionId: string }, levelNodeIds: string[]) =>
    pm
      .put(space("/plans"))
      .send({
        fileId: d.fileId,
        versionId: d.versionId,
        columnNodeId: tower,
        levelNodeIds,
        metresPerUnit: 0.001,
        references: [{ name: "A1", drawing: [0, 0], world: [0, 0] }, { name: "D4", drawing: [12000, 0], world: [12, 0] }],
      });
  const suggestedBody = (view: MappingView, pattern: string) => ({
    pattern,
    layerRoles: Object.fromEntries(view.layers.map((l) => [l.name, l.role])),
    regions: view.levels.flatMap((l) => Object.entries(l.suggested).map(([regionKey, nodeId]) => ({ levelNodeId: l.id, regionKey, nodeId }))),
  });

  beforeAll(async () => {
    cad.rooms = (name) => (/v2/.test(name) ? [{ label: "01", ring: square(0, 0) }, { label: "02", ring: square(5000, 0) }, { label: "04", ring: square(10000, 0) }] : [{ label: "01", ring: square(0, 0) }, { label: "02", ring: square(5000, 0) }, { label: "03", ring: square(10000, 0) }]);
    app = await createTestApp({ cad });
    pm = await loginAs(app, "pm@navkar.demo");
    project = (await pm.post("/api/v1/projects").send({ code: `T-MAP-${Date.now().toString(36)}`, name: "Mapping", vertical: "building" }).expect(201)).body.id as string;
    const loc = (b: object) => pm.post(`/api/v1/projects/${project}/locations`).send(b).expect(201).then((r) => r.body.id as string);
    const s = await loc({ nodeType: "site", name: "Site", code: "S1" });
    const block = await loc({ parentId: s, nodeType: "building", name: "Block", code: "BA" });
    tower = await loc({ parentId: block, nodeType: "tower", name: "Tower 1", code: "T1" });
    for (let i = 1; i <= 3; i++) levels.push(await loc({ parentId: tower, nodeType: "floor", name: `Floor ${i}`, code: `T1-F${i}` }));
    for (const lv of [1, 2]) for (const n of ["01", "02", "03", "04"]) units[`${lv}${n}`] = await loc({ parentId: levels[lv - 1], nodeType: "unit", name: `Flat ${lv}${n}`, code: `U${lv}${n}` });
    await pm.put(space(`/buildings/${tower}`)).send({ footprint: FOOTPRINT, groundLevelNodeId: levels[0], groundLevelHeightM: 3.6, typicalLevelHeightM: 3, belowGroundLevelHeightM: 3.3 }).expect(200);
    folder = ((await pm.post(design("/folders")).send({ name: "Plans" }).expect(201)).body as { id: string }).id;
  });
  afterAll(async () => {
    await app.close();
  });

  let plan: PlansResponse["placements"][number];
  let drawing: { fileId: string; versionId: string };

  it("lists the rooms of the drawing, with room layers chosen by their names, and matches them to the units of each level by the pattern", async () => {
    drawing = await upload("typical");
    plan = ((await place(drawing, [levels[0]!, levels[1]!]).expect(200)).body as PlansResponse).placements[0]!;
    const view = (await pm.get(space(`/plans/${plan.id}/mapping`)).expect(200)).body as MappingView;
    expect(view.regionTotal).toBe(3);
    expect(view.layers[0]).toMatchObject({ name: "WALLS", regions: 3, labelled: 3, role: "regions" });
    expect(view.levels.map((l) => l.name)).toEqual(["Floor 1", "Floor 2"]);
    expect(view.levels[0]!.candidates.map((c) => c.name)).toContain("Flat 101");
    // The label "01" matches "Flat 101", the only name on the level that ends with it.
    expect(view.levels[0]!.suggested).toEqual({ "room-01": units["101"], "room-02": units["102"], "room-03": units["103"] });
    plan = ((await pm.get(space("/plans")).expect(200)).body as PlansResponse).placements[0]!;
  });

  it("saves the mapping, writes dxf shapes from the regions at the levels' heights, and a level gets its regions from one plan only", async () => {
    // Store the pattern with an empty save, read the suggestions again, then confirm them.
    await pm.put(space(`/plans/${plan.id}/mapping`)).send({ pattern: "{level}{label}", layerRoles: { WALLS: "regions" }, regions: [] }).expect(200);
    const view = (await pm.get(space(`/plans/${plan.id}/mapping`)).expect(200)).body as MappingView;
    expect(view.levels[0]!.suggested).toEqual({ "room-01": units["101"], "room-02": units["102"], "room-03": units["103"] });
    expect(view.levels[1]!.suggested["room-01"]).toBe(units["201"]);
    const res = (await pm.put(space(`/plans/${plan.id}/mapping`)).send(suggestedBody(view, "{level}{label}")).expect(200)).body as MappingResult;
    expect(res.written).toBe(6);
    expect(res.skipped).toEqual([]);
    const shape = (await shapeOf(units["101"]!))!;
    expect(shape.source).toBe("dxf");
    // Level 1 is the ground level: base 0, height 3.6.
    expect(shape.baseElevationM).toBe(0);
    expect(shape.heightM).toBe(3.6);
    expect(shape.footprint!.coordinates[0]!.length).toBe(5);
    // Flat 104 had no region on this plan: no shape.
    expect(await shapeOf(units["104"]!)).toBeNull();

    // A second plan cannot give the regions of the same level.
    const other = await upload("other");
    const second = ((await place(other, [levels[0]!]).expect(200)).body as PlansResponse).placements.find((p) => p.fileId === other.fileId)!;
    const otherView = (await pm.get(space(`/plans/${second.id}/mapping`)).expect(200)).body as MappingView;
    await pm.put(space(`/plans/${second.id}/mapping`)).send({ pattern: "{label}", layerRoles: {}, regions: [{ levelNodeId: levels[0], regionKey: "room-01", nodeId: otherView.levels[0]!.candidates.find((c) => c.name === "Flat 104")!.id }] }).expect(409);
  });

  it("refuses a node of another level, and one node taking two regions", async () => {
    const body = (regions: object[]) => ({ pattern: "{level}{label}", layerRoles: { WALLS: "regions" }, regions });
    await pm.put(space(`/plans/${plan.id}/mapping`)).send(body([{ levelNodeId: levels[0], regionKey: "room-01", nodeId: units["201"] }])).expect(400);
    await pm.put(space(`/plans/${plan.id}/mapping`)).send(body([{ levelNodeId: levels[0], regionKey: "room-01", nodeId: units["101"] }, { levelNodeId: levels[0], regionKey: "room-02", nodeId: units["101"] }])).expect(400);
    await pm.put(space(`/plans/${plan.id}/mapping`)).send(body([{ levelNodeId: levels[0], regionKey: "nope", nodeId: units["101"] }])).expect(400);
  });

  it("answering the building questions again leaves the dxf shapes as they were", async () => {
    const before = await shapeOf(units["101"]!);
    await pm.put(space(`/buildings/${tower}`)).send({ footprint: FOOTPRINT, groundLevelNodeId: levels[0], groundLevelHeightM: 3.6, typicalLevelHeightM: 3.2, belowGroundLevelHeightM: 3.3 }).expect(200);
    expect(await shapeOf(units["101"]!)).toEqual(before);
  });

  it("updating to a new version keeps the mapping by region key and lists the room that is gone", async () => {
    const v2 = await upload("typical-v2", drawing.fileId);
    const res = (await pm.post(space(`/plans/${plan.id}/update`)).expect(201)).body as MappingResult;
    expect(res.removed.map((r) => [r.levelName, r.regionKey, r.nodeName]).sort()).toEqual([["Floor 1", "room-03", "Flat 103"], ["Floor 2", "room-03", "Flat 203"]]);
    expect(res.written).toBe(4);
    expect(await shapeOf(units["103"]!)).toBeNull();
    expect((await shapeOf(units["101"]!))!.source).toBe("dxf");
    const list = ((await pm.get(space("/plans")).expect(200)).body as PlansResponse).placements.find((p) => p.id === plan.id)!;
    expect(list.versionId).toBe(v2.versionId);
    // Nothing newer: refused.
    await pm.post(space(`/plans/${plan.id}/update`)).expect(409);
    // The new room 04 is open for matching.
    const view = (await pm.get(space(`/plans/${plan.id}/mapping`)).expect(200)).body as MappingView;
    expect(view.levels[0]!.suggested["room-04"]).toBe(units["104"]);
  });

  it("a room picked inside by hand is listed, mapped and drawn like a found one, and goes with its shape when taken away", async () => {
    const ring = [0, 6000, 3000, 6000, 3000, 9000, 0, 9000];
    const added = (await pm.post(space(`/plans/${plan.id}/regions`)).send({ ring, label: "Hall" }).expect(201)).body as MappingView;
    const picked = added.regions.find((r) => r.manual)!;
    expect(picked).toMatchObject({ label: "Hall", layer: "Picked by hand", areaM2: 9 });
    // The same room picked again is the same region.
    const again = (await pm.post(space(`/plans/${plan.id}/regions`)).send({ ring, label: "Entrance hall" }).expect(201)).body as MappingView;
    expect(again.regions.filter((r) => r.manual)).toHaveLength(1);
    expect(again.regions.find((r) => r.manual)!.label).toBe("Entrance hall");

    // What is mapped still, leaving out the rooms the new version lost.
    const lost = new Set(again.removed.map((r) => r.regionKey));
    const keep = again.levels.flatMap((l) => Object.entries(l.mapped).filter(([k]) => !lost.has(k)).map(([regionKey, nodeId]) => ({ levelNodeId: l.id, regionKey, nodeId })));
    const body = { pattern: "{level}{label}", layerRoles: { WALLS: "regions" }, regions: [...keep, { levelNodeId: levels[0], regionKey: picked.key, nodeId: units["104"] }] };
    const saved = (await pm.put(space(`/plans/${plan.id}/mapping`)).send(body).expect(200)).body as MappingResult;
    expect(saved.skipped).toEqual([]);
    const shape = (await shapeOf(units["104"]!))!;
    expect(shape.source).toBe("dxf");
    expect(shape.footprint!.coordinates[0]!.length).toBe(5);

    const gone = (await pm.delete(space(`/plans/${plan.id}/regions/${picked.key}`)).expect(200)).body as MappingView;
    expect(gone.regions.some((r) => r.manual)).toBe(false);
    expect(await shapeOf(units["104"]!)).toBeNull();
    // The others are untouched.
    expect((await shapeOf(units["101"]!))!.source).toBe("dxf");
    await pm.delete(space(`/plans/${plan.id}/regions/${picked.key}`)).expect(404);
  });

  it("refuses an outline with no area, an odd list of numbers and one that is too short", async () => {
    await pm.post(space(`/plans/${plan.id}/regions`)).send({ ring: [0, 0, 1, 1, 2, 2] }).expect(400);
    await pm.post(space(`/plans/${plan.id}/regions`)).send({ ring: [0, 0, 1, 1, 2] }).expect(400);
    await pm.post(space(`/plans/${plan.id}/regions`)).send({ ring: [0, 0, 1, 1] }).expect(400);
  });

  it("placing a plan again moves its room shapes with it, and keeps its claim on the level", async () => {
    const footprint = async () => (await shapeOf(units["101"]!))!.footprint!.coordinates[0]!;
    const was = await footprint();
    const list = ((await pm.get(space("/plans")).expect(200)).body as PlansResponse).placements.find((p) => p.id === plan.id)!;
    // The same two spots on the drawing 1 m further along, so the plan sits 1 m back.
    await pm
      .put(space("/plans"))
      .send({ fileId: list.fileId, versionId: list.versionId, columnNodeId: tower, levelNodeIds: [levels[0]], metresPerUnit: 0.001, references: [{ name: "A1", drawing: [1000, 0] }, { name: "D4", drawing: [13000, 0] }] })
      .expect(200);
    const now = await footprint();
    expect(now[0]![0]).toBeLessThan(was[0]![0]!);
    // Level 2 was left, so its rooms have no shape there any more.
    expect(await shapeOf(units["201"]!)).toBeNull();
    const other = ((await pm.get(space("/plans")).expect(200)).body as PlansResponse).placements.find((p) => p.id !== plan.id)!;
    await pm.put(space(`/plans/${other.id}/mapping`)).send({ pattern: "{label}", layerRoles: {}, regions: [{ levelNodeId: levels[0], regionKey: "room-01", nodeId: units["104"] }] }).expect(409);
  });

  it("a new version drawn with another offset leaves the plan and its picked rooms where they were on the ground", async () => {
    const ring = [0, 6000, 3000, 6000, 3000, 9000, 0, 9000];
    const added = (await pm.post(space(`/plans/${plan.id}/regions`)).send({ ring, label: "Store" }).expect(201)).body as MappingView;
    const picked = added.regions.find((r) => r.manual)!;
    await pm.put(space(`/plans/${plan.id}/mapping`)).send({ pattern: "{level}{label}", layerRoles: { WALLS: "regions" }, regions: [{ levelNodeId: levels[0], regionKey: "room-01", nodeId: units["101"] }, { levelNodeId: levels[0], regionKey: picked.key, nodeId: units["104"] }] }).expect(200);
    const corner = async (id: string) => (await shapeOf(id))!.footprint!.coordinates[0]![0]!;
    const [room, hand] = [await corner(units["101"]!), await corner(units["104"]!)];
    // The converter centres each version on its own extents: the same rooms come out 2 m and 1 m lower in numbers.
    cad.offset = (name) => (/v3/.test(name) ? [2000, 1000] : [0, 0]);
    const rooms = cad.rooms;
    cad.rooms = (name) => (/v3/.test(name) ? [{ label: "01", ring: square(-2000, -1000) }] : rooms(name));
    await upload("typical-v3", drawing.fileId);
    const res = (await pm.post(space(`/plans/${plan.id}/update`)).expect(201)).body as MappingResult;
    expect(res.skipped).toEqual([]);
    for (const [id, was] of [[units["101"]!, room], [units["104"]!, hand]] as const) {
      const now = await corner(id);
      expect(now[0]).toBeCloseTo(was[0]!, 7);
      expect(now[1]).toBeCloseTo(was[1]!, 7);
    }
  });

  it("moves picked rooms only once when two updates arrive together", async () => {
    const ring = [0, 12000, 3000, 12000, 3000, 15000, 0, 15000];
    await pm.post(space(`/plans/${plan.id}/regions`)).send({ ring, label: "Shed" }).expect(201);
    const rooms = cad.rooms;
    cad.offset = (name) => (/v[34]/.test(name) ? (/v4/.test(name) ? [3000, 2000] : [2000, 1000]) : [0, 0]);
    cad.rooms = (name) => (/v4/.test(name) ? [] : rooms(name));
    const shed = async () => ((await pm.get(space(`/plans/${plan.id}/mapping`)).expect(200)).body as MappingView).regions.find((r) => r.label === "Shed")!.ring!;
    const was = await shed();
    await upload("typical-v4", drawing.fileId);
    const both = await Promise.all([pm.post(space(`/plans/${plan.id}/update`)), pm.post(space(`/plans/${plan.id}/update`))]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    // The offset went from [2000, 1000] to [3000, 2000], once.
    expect(await shed()).toEqual(was.map((v) => v - 1000));
  });

  it("setting the site moves the origin and leaves placed plans where they are on the ground", async () => {
    // Where the plan's position and the column's reference points are on the ground, from the origin as it is now.
    const onTheGround = async () => {
      const origin = ((await pm.get(space()).expect(200)).body as SpaceModel).origin!;
      const plans = (await pm.get(space("/plans")).expect(200)).body as PlansResponse;
      const at = plans.placements.find((p) => p.id === plan.id)!.transform;
      return { origin, spots: [toLonLat(origin, [at.east, at.north]), ...plans.referencePoints.map((r) => toLonLat(origin, [r.east, r.north]))] };
    };
    const was = await onTheGround();
    const site = { type: "Point", coordinates: [77.752, 12.973] };
    await pm.put(`/api/v1/projects/${project}/spatial/site`).send({ geometry: site }).expect(200);
    const now = await onTheGround();
    expect(now.origin.lon).toBeCloseTo(77.752, 6);
    expect(now.spots).toHaveLength(was.spots.length);
    now.spots.forEach((spot, i) => {
      expect(spot[0]).toBeCloseTo(was.spots[i]![0]!, 6);
      expect(spot[1]).toBeCloseTo(was.spots[i]![1]!, 6);
    });
  });

  it("lets another plan map a level once a build from the drawing has cleared its rooms", async () => {
    const other = await upload("after-build");
    const res = await pm
      .put(space("/plans/from-drawing"))
      .send({
        fileId: drawing.fileId,
        versionId: (((await pm.get(space("/plans")).expect(200)).body as PlansResponse).placements.find((p) => p.id === plan.id)!).versionId,
        metresPerUnit: 0.001,
        pivot: [10000, 7500],
        anchor: { lon: 77.752, lat: 12.973 },
        rotationDeg: 0,
        groundLevelHeightM: 3.6,
        typicalLevelHeightM: 3,
        belowGroundLevelHeightM: 3.3,
        blocks: [{ columnNodeId: tower, groundLevelNodeId: levels[0], box: [0, 0, 20000, 15000], ring: [[0, 0], [20000, 0], [20000, 15000], [0, 15000]] }],
        sheets: [{ fileId: other.fileId, versionId: other.versionId, shift: [0, 0], levels: [{ columnNodeId: tower, levelNodeIds: [levels[0]] }] }],
      })
      .expect(200);
    expect((res.body as { roomsCleared: string[] }).roomsCleared).toHaveLength(1);
    const placed = ((await pm.get(space("/plans")).expect(200)).body as PlansResponse).placements.find((p) => p.fileId === other.fileId)!;
    await pm.put(space(`/plans/${placed.id}/mapping`)).send({ pattern: "{label}", layerRoles: {}, regions: [{ levelNodeId: levels[0], regionKey: "room-01", nodeId: units["101"] }] }).expect(200);
    // Its shapes go with it, so the next test starts from the first drawing alone.
    await pm.delete(design(`/files/${other.fileId}`)).expect(204);
  });

  it("deleting the design file takes its shapes with it", async () => {
    await pm.delete(design(`/files/${drawing.fileId}`)).expect(204);
    expect(await shapeOf(units["101"]!)).toBeNull();
    expect(await shapeOf(units["201"]!)).toBeNull();
    // The levels keep their generated shapes.
    expect((await shapeOf(levels[0]!))!.source).toBe("generated");
  });
});
