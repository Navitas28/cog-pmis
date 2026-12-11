import { type INestApplication } from "@nestjs/common";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

type Agent = Awaited<ReturnType<typeof loginAs>>;

/** A straight line heading north-east from (lon, lat), `metres` long, one vertex every 100 m. */
function line(lon: number, lat: number, metres: number) {
  const coords: [number, number][] = [];
  for (let m = 0; m <= metres; m += 100) coords.push([lon + (m * Math.SQRT1_2) / 108_900, lat + (m * Math.SQRT1_2) / 110_600]);
  return { type: "LineString" as const, coordinates: coords };
}

describe("project site and alignment", () => {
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

  it("returns the seeded building site and the road alignment along the real road", async () => {
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; vertical: string; position: [number, number] | null }[];
    const building = projects.find((p) => p.vertical === "building")!;
    const road = projects.find((p) => p.vertical === "road")!;

    const b = (await pm.get(`/api/v1/projects/${building.id}/spatial`).expect(200)).body;
    expect(b.site.type).toBe("Polygon");
    expect(b.alignment).toBeNull();
    expect(b.bounds).toEqual([77.74732, 12.96973, 77.74906, 12.97105]);
    // The pin sits inside the site.
    expect(building.position![0]).toBeGreaterThan(77.74732);
    expect(building.position![0]).toBeLessThan(77.74906);

    const r = (await pm.get(`/api/v1/projects/${road.id}/spatial`).expect(200)).body;
    expect(r.site).toBeNull();
    expect(r.alignment).toMatchObject({ startChainage: 0, endChainage: 24000 });
    expect(Math.abs(r.alignment.lengthM - 24000)).toBeLessThan(120);
    expect(road.position).not.toBeNull();
  });

  it("sets, validates and clears a building site", async () => {
    const id = (await pm.post("/api/v1/projects").send({ code: "T-GEO-B", name: "Geo building", vertical: "building" }).expect(201)).body.id;
    const url = `/api/v1/projects/${id}/spatial/site`;
    expect((await pm.get("/api/v1/projects").expect(200)).body.find((p: { id: string }) => p.id === id).position).toBeNull();

    const point = { type: "Point", coordinates: [77.5946, 12.9716] };
    const r = await pm.put(url).send({ geometry: point }).expect(200);
    expect(r.body.site).toEqual(point);
    expect(r.body.bounds).toEqual([77.5946, 12.9716, 77.5946, 12.9716]);
    expect((await pm.get("/api/v1/projects").expect(200)).body.find((p: { id: string }) => p.id === id).position).toEqual([77.5946, 12.9716]);

    // A ring that crosses itself is refused with PostGIS's reason.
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
    const bad = await pm.put(url).send({ geometry: bowtie }).expect(400);
    expect(bad.body.message).toMatch(/^The shape is not valid: Self-intersection/);
    await pm
      .put(url)
      .send({ geometry: { type: "Point", coordinates: [200, 12] } })
      .expect(400);
    await pm
      .put(url)
      .send({
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [77.59, 12.97],
              [77.6, 12.98],
              [77.6, 12.97],
            ],
          ],
        },
      })
      .expect(400);

    await site.put(url).send({ geometry: point }).expect(403);
    await other.put(url).send({ geometry: point }).expect(404);
    await other.get(`/api/v1/projects/${id}/spatial`).expect(404);

    const cleared = await pm.put(url).send({ geometry: null }).expect(200);
    expect(cleared.body.site).toBeNull();
    expect(cleared.body.bounds).toBeNull();
    await pm
      .put(`/api/v1/projects/${id}/spatial/alignment`)
      .send({ geometry: line(77.59, 12.97, 1000) })
      .expect(400);
  });

  it("imports an alignment for a road, reversed when asked, and refuses one of the wrong length", async () => {
    const id = (await pm.post("/api/v1/projects").send({ code: "T-GEO-R", name: "Geo road", vertical: "road", lengthM: 5000 }).expect(201)).body.id;
    const url = `/api/v1/projects/${id}/spatial/alignment`;
    expect((await pm.get(`/api/v1/projects/${id}/spatial`).expect(200)).body.alignment.geometry).toBeNull();

    const tooShort = await pm
      .put(url)
      .send({ geometry: line(76.6, 12.3, 3000) })
      .expect(400);
    expect(tooShort.body.message).toBe("The line is 3.00 km long but the chainage runs 5.00 km. Use a line within 5% of the chainage length.");

    const l = line(76.6, 12.3, 5000);
    const r = await pm.put(url).send({ geometry: l, reverse: true }).expect(200);
    const [x0, y0] = r.body.alignment.geometry.coordinates[0];
    expect(x0).toBeCloseTo(l.coordinates.at(-1)![0], 6);
    expect(y0).toBeCloseTo(l.coordinates.at(-1)![1], 6);
    expect(Math.abs(r.body.alignment.lengthM - 5000)).toBeLessThan(25);
    const position = (await pm.get("/api/v1/projects").expect(200)).body.find((p: { id: string }) => p.id === id).position as [number, number];
    expect(position[0]).toBeCloseTo(76.6 + (2500 * Math.SQRT1_2) / 108_900, 3);

    // 3D positions from GPS files are accepted; height is dropped.
    const z = { type: "LineString", coordinates: l.coordinates.map(([x, y]) => [x, y, 812.5]) };
    const r3 = await pm.put(url).send({ geometry: z }).expect(200);
    expect(r3.body.alignment.geometry.coordinates[0]).toHaveLength(2);
    await site.put(url).send({ geometry: l }).expect(403);
  });
});
