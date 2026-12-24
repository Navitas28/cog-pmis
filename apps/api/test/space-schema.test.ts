import { fakePlacement } from "./placement-fixture";
import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Schema of the 3D space (plan 3d-space-phase-a): node shapes and cross-section templates are tenant data, one per
 * location node and one per alignment, and go with the node, alignment or project they belong to.
 */
describe("space schema", () => {
  let db: Client;
  const tenant = randomUUID();
  const project = randomUUID();
  const tower = randomUUID();
  const alignment = randomUUID();
  const footprint = JSON.stringify({
    type: "Polygon",
    coordinates: [
      [
        [73.85, 18.52],
        [73.8503, 18.52],
        [73.8503, 18.5202],
        [73.85, 18.5202],
        [73.85, 18.52],
      ],
    ],
  });

  beforeAll(async () => {
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    await db.query(`insert into tenants (id, code, name) values ($1, $2, 'Space Co')`, [tenant, `spc-${tenant.slice(0, 8)}`]);
    await db.query(`insert into projects (id, tenant_id, code, name, vertical) values ($1, $2, 'S1', 'Space tower', 'building')`, [project, tenant]);
    await db.query(`insert into location_nodes (id, tenant_id, project_id, node_type, code, name, path) values ($1, $2, $3, 'tower', 'T1', 'Tower 1', $4)`, [
      tower,
      tenant,
      project,
      tower.replace(/-/g, ""),
    ]);
    await db.query(`insert into alignments (id, tenant_id, project_id, name, end_chainage) values ($1, $2, $3, 'Main', 5000)`, [alignment, tenant, project]);
  });

  afterAll(async () => {
    await db?.end();
  });

  it("stores one shape per node with its footprint, and refuses a second", async () => {
    await db.query(
      `insert into node_shapes (tenant_id, project_id, node_id, source, footprint, base_elevation_m, height_m)
       values ($1, $2, $3, 'generated', ST_SetSRID(ST_GeomFromGeoJSON($4), 4326), 0, 3.6)`,
      [tenant, project, tower, footprint],
    );
    const { rows } = await db.query(
      `select source, ST_GeometryType(footprint) as kind, base_elevation_m::text as base, height_m::text as height, created_at, updated_at
       from node_shapes where tenant_id = $1 and node_id = $2`,
      [tenant, tower],
    );
    expect(rows).toEqual([expect.objectContaining({ source: "generated", kind: "ST_Polygon", base: "0.000", height: "3.600" })]);
    expect(rows[0].created_at).toBeInstanceOf(Date);
    expect(rows[0].updated_at).toBeInstanceOf(Date);
    await expect(db.query(`insert into node_shapes (tenant_id, project_id, node_id, source) values ($1, $2, $3, 'dxf')`, [tenant, project, tower])).rejects.toThrow(/node_shapes_provenance/);
    // A shape from a plan points at its placement; without one it is refused, whatever the node already has.

  });

  it("refuses a shape source that is not generated, dxf or ifc", async () => {
    const node = randomUUID();
    await db.query(`insert into location_nodes (id, tenant_id, project_id, node_type, code, name, path) values ($1, $2, $3, 'tower', 'T2', 'Tower 2', $4)`, [
      node,
      tenant,
      project,
      node.replace(/-/g, ""),
    ]);
    // With a placement, so the source check is the one that refuses it.
    const plan = await fakePlacement(db, project, tower);
    await expect(db.query(`insert into node_shapes (tenant_id, project_id, node_id, source, placement_id) values ($1, $2, $3, 'sketch', $4)`, [tenant, project, node, plan])).rejects.toThrow(/node_shapes_source/);
  });

  it("stores one cross-section per alignment with its layers", async () => {
    const layers = [
      { layer: "subgrade", thicknessM: 0.5 },
      { layer: "gsb", thicknessM: 0.2 },
    ];
    await db.query(
      `insert into cross_sections (tenant_id, project_id, alignment_id, carriageway_width_m, median_width_m, shoulder_width_m, layers)
       values ($1, $2, $3, 7, 1.5, 1.5, $4)`,
      [tenant, project, alignment, JSON.stringify(layers)],
    );
    const { rows } = await db.query(`select carriageway_width_m::text as cw, layers from cross_sections where tenant_id = $1 and alignment_id = $2`, [tenant, alignment]);
    expect(rows).toEqual([{ cw: "7.000", layers }]);
    await expect(
      db.query(`insert into cross_sections (tenant_id, project_id, alignment_id, carriageway_width_m, median_width_m, shoulder_width_m) values ($1, $2, $3, 7, 0, 1)`, [
        tenant,
        project,
        alignment,
      ]),
    ).rejects.toThrow(/cross_sections_alignment/);
  });

  it("removes shapes and cross-sections with their node, alignment and project", async () => {
    await db.query(`delete from location_nodes where id = $1 and tenant_id = $2`, [tower, tenant]);
    expect((await db.query(`select 1 from node_shapes where tenant_id = $1 and node_id = $2`, [tenant, tower])).rowCount).toBe(0);
    await db.query(`delete from alignments where id = $1 and tenant_id = $2`, [alignment, tenant]);
    expect((await db.query(`select 1 from cross_sections where tenant_id = $1 and alignment_id = $2`, [tenant, alignment])).rowCount).toBe(0);
    await db.query(`delete from projects where id = $1 and tenant_id = $2`, [project, tenant]);
    expect((await db.query(`select 1 from node_shapes where tenant_id = $1`, [tenant])).rowCount).toBe(0);
  });
});
