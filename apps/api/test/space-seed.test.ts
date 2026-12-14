import { type INestApplication } from "@nestjs/common";
import { spaceModelSchema, type SpaceModel } from "@pmis/shared";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestApp, loginAs } from "./helpers";

/**
 * The demo projects open straight into the 3D space (plan 3d-space-phase-a, seed): the seed gives every tower a footprint
 * inside the site with generated levels, and the road a cross-section.
 */
describe("3D space of the seeded demo projects", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Awaited<ReturnType<typeof loginAs>>;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
  });
  afterAll(async () => {
    await db?.end();
    await app.close();
  });

  const projectId = async (code: string) => (await db.query(`select id from projects where code = $1`, [code])).rows[0].id as string;
  const model = async (id: string) => spaceModelSchema.parse((await pm.get(`/api/v1/projects/${id}/space`).expect(200)).body) as SpaceModel;

  it("gives every demo tower a generated footprint inside the site, apart from the others, and stacks its floors from the ground", async () => {
    const m = await model(await projectId("WFR-01"));
    const towers = m.nodes.filter((n) => n.nodeType === "tower");
    expect(towers.map((t) => t.name)).toEqual(["Tower 1", "Tower 2"]);
    expect(m.site).not.toBeNull();

    for (const t of towers) {
      expect(t.shape).toMatchObject({ source: "generated", baseElevationM: null, heightM: null });
      const fit = (
        await db.query(
          `select ST_CoveredBy(f, s) as inside, ST_Area(f::geography) as area
           from (select ST_SetSRID(ST_GeomFromGeoJSON($1), 4326) as f, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326) as s) g`,
          [JSON.stringify(t.shape!.footprint), JSON.stringify(m.site)],
        )
      ).rows[0];
      expect(fit.inside).toBe(true);
      // A realistic residential tower: 40 m by 22 m.
      expect(Number(fit.area)).toBeGreaterThan(850);
      expect(Number(fit.area)).toBeLessThan(910);

      // Floor 1 is at ground (no level is named "Ground"): 3.6 m, then typical floors of 3.0 m.
      const floors = m.nodes.filter((n) => n.parentId === t.id);
      expect(floors.map((f) => [f.name, f.shape?.source, f.shape?.baseElevationM, f.shape?.heightM])).toEqual([
        ["Floor 1", "generated", 0, 3.6],
        ["Floor 2", "generated", 3.6, 3],
        ["Floor 3", "generated", 6.6, 3],
        ["Floor 4", "generated", 9.6, 3],
        ["Floor 5", "generated", 12.6, 3],
        ["Floor 6", "generated", 15.6, 3],
        ["Floor 7", "generated", 18.6, 3],
        ["Floor 8", "generated", 21.6, 3],
        ["Floor 9", "generated", 24.6, 3],
        ["Floor 10", "generated", 27.6, 3],
        ["Floor 11", "generated", 30.6, 3],
        ["Floor 12", "generated", 33.6, 3],
      ]);
      expect(floors.every((f) => JSON.stringify(f.resolvedFootprint) === JSON.stringify(t.shape!.footprint))).toBe(true);
    }

    const gap = (
      await db.query(`select ST_Distance(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)::geography, ST_SetSRID(ST_GeomFromGeoJSON($2), 4326)::geography) as m`, [
        JSON.stringify(towers[0]!.shape!.footprint),
        JSON.stringify(towers[1]!.shape!.footprint),
      ])
    ).rows[0].m;
    expect(Number(gap)).toBeGreaterThan(20);
  });

  it("gives the demo road a divided cross-section with the pavement layers bottom up", async () => {
    const m = await model(await projectId("SH17-W"));
    expect(m.alignment).not.toBeNull();
    expect(m.crossSection).toEqual({
      carriagewayWidthM: 7,
      medianWidthM: 1.5,
      shoulderWidthM: 1.5,
      layers: [
        { layer: "subgrade", thicknessM: 0.5 },
        { layer: "gsb", thicknessM: 0.2 },
        { layer: "wmm", thicknessM: 0.25 },
        { layer: "dbm", thicknessM: 0.05 },
        { layer: "bc", thicknessM: 0.04 },
      ],
    });
  });
});
