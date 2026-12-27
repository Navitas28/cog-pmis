import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type PlanTransform, toLonLat, toLocal, type BuildingInput, type CrossSectionInput, getPack, INVALID_FOOTPRINT, type SpaceModel, type SpaceNode, type SpaceShapeSource, type SpacePolygon } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { jsonOrNull, numOrNull } from "../common/row-values";
import { inTreeOrder } from "../locations/tree-order";
import { ProjectAccessService } from "../projects/project-access.service";
import { projectAlignment } from "../spatial/project-alignment";
import { stackLevels } from "./model-stack";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/**
 * The 3D model (domain model 18.2): the location tree with node shapes, the site and alignment, the cross-section.
 * Every query filters by tenant; access through ProjectAccessService.get.
 */
@Injectable()
export class SpaceModelService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  /**
   * GET /projects/:id/space. The origin is the site's centroid (a site point is its own centroid), else the alignment's
   * midpoint, else the centroid of the first footprint in tree order; bounds cover the site, the alignment and every
   * footprint.
   */
  async get(ctx: RequestContext, projectId: string): Promise<SpaceModel> {
    const project = await this.access.get(ctx, projectId);
    const [nodes, place] = await Promise.all([this.nodes(ctx.tenantId, projectId), this.place(ctx.tenantId, projectId)]);
    const firstFootprint = nodes.find((n) => n.shape?.footprint)?.shape?.footprint ?? null;
    return {
      projectId,
      vertical: project.vertical as SpaceModel["vertical"],
      space: getPack(project.vertical).space,
      origin: place.origin ?? (firstFootprint ? await this.centroid(firstFootprint) : null),
      site: place.site,
      bounds: place.bounds,
      nodes,
      alignment: place.alignment,
      crossSection: place.crossSection,
    };
  }

  /** The origin as `get` would give it from inside a transaction that is changing shapes. */
  async originIn(tx: Tx, tenantId: string, projectId: string) {
    const [nodes, place] = await Promise.all([this.nodes(tenantId, projectId, tx), this.place(tenantId, projectId, tx)]);
    const first = nodes.find((n) => n.shape?.footprint)?.shape?.footprint ?? null;
    return place.origin ?? (first ? await this.centroid(first, tx) : null);
  }

  /**
   * Runs a change that may move the origin (the site, the first footprint, its removal) and carries everything placed
   * along with it (ADR 0039: every plan lines up on the same origin). Every writer that can move the origin uses this.
   */
  async keepingPlans<T>(ctx: RequestContext, tx: Tx, projectId: string, change: () => Promise<T>): Promise<T> {
    const before = await this.originIn(tx, ctx.tenantId, projectId);
    const result = await change();
    const after = await this.originIn(tx, ctx.tenantId, projectId);
    if (before && after && (before.lon !== after.lon || before.lat !== after.lat)) await this.reframe(ctx, tx, projectId, before, after, []);
    return result;
  }

  /** The origin of the project's local frame (the same as `get` gives), or null when nothing is placed yet. */
  async origin(ctx: RequestContext, projectId: string) {
    return (await this.get(ctx, projectId)).origin;
  }

  /**
   * A new origin moves the local metres of everything already placed: brings reference points and placements, apart from
   * the columns in `skip`, into the new origin's metres, so they stay where they are on the ground.
   */
  async reframe(ctx: RequestContext, tx: Tx, projectId: string, before: { lon: number; lat: number }, after: { lon: number; lat: number }, skip: string[]) {
    const move = (e: number, n: number) => toLocal(after, toLonLat(before, [e, n])) as [number, number];
    const points = (await tx.execute(sql`select id, column_node_id, east_m, north_m from reference_points where project_id = ${projectId} and tenant_id = ${ctx.tenantId}`)).rows as { id: string; column_node_id: string; east_m: string; north_m: string }[];
    for (const p of points.filter((x) => !skip.includes(x.column_node_id))) {
      const [e, n] = move(Number(p.east_m), Number(p.north_m));
      await tx.execute(sql`update reference_points set east_m = ${e}, north_m = ${n} where id = ${p.id} and tenant_id = ${ctx.tenantId}`);
    }
    const placed = (await tx.execute(sql`select id, column_node_id, transform from model_placements where project_id = ${projectId} and tenant_id = ${ctx.tenantId}`)).rows as { id: string; column_node_id: string; transform: PlanTransform }[];
    for (const p of placed.filter((x) => !skip.includes(x.column_node_id))) {
      const [east, north] = move(p.transform.east, p.transform.north);
      await tx.execute(sql`update model_placements set transform = ${JSON.stringify({ ...p.transform, east, north })}::jsonb, updated_at = now() where id = ${p.id} and tenant_id = ${ctx.tenantId}`);
    }
  }

  /**
   * PUT /projects/:id/space/buildings/:nodeId. Stores the footprint on the column node and regenerates the `generated`
   * shapes of its level children in sort order (stackLevels): levels before the ground level go below ground. Shapes
   * from a CAD or IFC import are never touched; generated levels stack against them. A column whose own shape was
   * imported is refused (409): its footprint answer would be ignored. Returns the model.
   */
  async setBuilding(ctx: RequestContext, projectId: string, nodeId: string, input: BuildingInput): Promise<SpaceModel> {
    const project = await this.access.get(ctx, projectId);
    const space = getPack(project.vertical).space;
    if (space.kind !== "stack") throw new BadRequestException("This project is not drawn as stacked levels, so it takes no shape questions");
    if (!isUuid(nodeId)) throw new NotFoundException("Location not found");
    const footprint = JSON.stringify(input.footprint);
    await this.db.transaction(async (tx) => {
      const { label } = await projectLabels(tx, ctx.tenantId, projectId);
      const column = (
        await tx.execute(sql`
          select n.node_type, n.name, s.source, ST_AsGeoJSON(s.footprint, 7) as footprint
          from location_nodes n
          left join node_shapes s on s.node_id = n.id and s.tenant_id = n.tenant_id and s.project_id = n.project_id
          where n.id = ${nodeId} and n.project_id = ${projectId} and n.tenant_id = ${ctx.tenantId}
          for update of n
        `)
      ).rows[0] as Record<string, unknown> | undefined;
      if (!column) throw new NotFoundException("Location not found");
      if (column.node_type !== space.column) throw new BadRequestException(`Only a ${label(space.column).toLowerCase()} takes these shape questions, not this location`);
      if (column.source && column.source !== "generated") {
        throw new ConflictException(`The shape of ${String(column.name)} comes from an imported ${String(column.source).toUpperCase()} file and is not regenerated`);
      }
      const levels = (
        await tx.execute(sql`
          select n.id, s.source, s.base_elevation_m::float8 as base, s.height_m::float8 as height
          from location_nodes n
          left join node_shapes s on s.node_id = n.id and s.tenant_id = n.tenant_id and s.project_id = n.project_id
          where n.parent_id = ${nodeId} and n.node_type = ${space.level} and n.project_id = ${projectId} and n.tenant_id = ${ctx.tenantId}
          order by n.sort, n.code
        `)
      ).rows as Record<string, unknown>[];
      const groundIndex = levels.findIndex((l) => l.id === input.groundLevelNodeId);
      if (groundIndex < 0) {
        throw new BadRequestException(`The ground level must be a ${label(space.level).toLowerCase()} of ${String(column.name)}`);
      }
      await this.assertValid(tx, footprint);
      // With no site point or alignment the origin comes from the first footprint, so this answer can move it.
      const before = await this.originIn(tx, ctx.tenantId, projectId);
      // A level's own outline, taken from a drawing, stays while the column's outline does; a new one replaces both.
      const drawn = (await tx.execute(sql`select ST_AsGeoJSON(ST_SetSRID(ST_GeomFromGeoJSON(${footprint}), 4326), 7) as g`)).rows[0] as { g: string };
      const sameOutline = drawn.g === column.footprint;
      const stack = stackLevels(
        levels.map((l) => ({
          id: String(l.id),
          kept: l.source && l.source !== "generated" ? { baseElevationM: numOrNull(l.base), heightM: numOrNull(l.height) } : null,
        })),
        groundIndex,
        input,
      );

      await tx.execute(sql`
        insert into node_shapes (tenant_id, project_id, node_id, source, footprint, base_elevation_m, height_m)
        values (${ctx.tenantId}, ${projectId}, ${nodeId}, 'generated', ST_SetSRID(ST_GeomFromGeoJSON(${footprint}), 4326), null, null)
        on conflict (node_id) do update set footprint = excluded.footprint, base_elevation_m = null, height_m = null, updated_at = now()
        where node_shapes.source = 'generated'
      `);
      if (stack.size) {
        const rows = [...stack].map(([id, l]) => sql`(${ctx.tenantId}::uuid, ${projectId}::uuid, ${id}::uuid, 'generated', null::geometry, ${l.baseElevationM}::numeric, ${l.heightM}::numeric)`);
        await tx.execute(sql`
          insert into node_shapes (tenant_id, project_id, node_id, source, footprint, base_elevation_m, height_m)
          values ${sql.join(rows, sql`, `)}
          on conflict (node_id) do update
            set footprint = case when ${sameOutline}::boolean then node_shapes.footprint end, base_elevation_m = excluded.base_elevation_m, height_m = excluded.height_m, updated_at = now()
          where node_shapes.source = 'generated'
        `);
      }
      const after = await this.originIn(tx, ctx.tenantId, projectId);
      if (before && after && (before.lon !== after.lon || before.lat !== after.lat)) await this.reframe(ctx, tx, projectId, before, after, []);
      await this.audit.record(
        ctx,
        {
          action: "set_building_shape",
          entityType: "location_node",
          entityId: nodeId,
          before: {
            footprint: jsonOrNull(column.footprint),
            levels: levels.filter((l) => l.source === "generated").map((l) => ({ nodeId: String(l.id), baseElevationM: numOrNull(l.base), heightM: numOrNull(l.height) })),
          },
          after: {
            footprint: input.footprint,
            groundLevelNodeId: input.groundLevelNodeId,
            groundLevelHeightM: input.groundLevelHeightM,
            typicalLevelHeightM: input.typicalLevelHeightM,
            belowGroundLevelHeightM: input.belowGroundLevelHeightM,
            levels: [...stack].map(([id, l]) => ({ nodeId: id, ...l })),
          },
        },
        tx,
      );
    });
    return this.get(ctx, projectId);
  }

  /**
   * PUT /projects/:id/space/cross-section. Kept on the project's alignment (first by name), one per alignment. Layer keys
   * must be layers of the project's pack, bottom up in the pack's construction order. Returns the model.
   */
  async setCrossSection(ctx: RequestContext, projectId: string, input: CrossSectionInput): Promise<SpaceModel> {
    const project = await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const alignment = (
        await tx.execute(sql`select a.id from ${projectAlignment(projectId, ctx.tenantId)} a for update`)
      ).rows[0] as { id: string } | undefined;
      if (!alignment) throw new NotFoundException("This project has no alignment");
      const order = getPack(project.vertical).layers.map((l) => l.key);
      const packIndex = input.layers.map((l) => order.indexOf(l.layer));
      const unknown = input.layers.find((_, i) => packIndex[i]! < 0);
      if (unknown) {
        throw new BadRequestException(
          order.length ? `"${unknown.layer}" is not a layer of this project. Use one of: ${order.join(", ")}` : "This project has no layers to build a cross-section from",
        );
      }
      const outOfOrder = packIndex.findIndex((p, i) => i > 0 && p < packIndex[i - 1]!);
      if (outOfOrder > 0) {
        throw new BadRequestException(`Layers go bottom up in construction order: ${input.layers[outOfOrder]!.layer} comes before ${input.layers[outOfOrder - 1]!.layer}`);
      }
      const before = (
        await tx.execute(sql`
          select carriageway_width_m::float8 as carriageway, median_width_m::float8 as median, shoulder_width_m::float8 as shoulder, layers
          from cross_sections where alignment_id = ${alignment.id} and tenant_id = ${ctx.tenantId} and project_id = ${projectId}
        `)
      ).rows[0] as Record<string, unknown> | undefined;
      await tx.execute(sql`
        insert into cross_sections (tenant_id, project_id, alignment_id, carriageway_width_m, median_width_m, shoulder_width_m, layers)
        values (${ctx.tenantId}, ${projectId}, ${alignment.id}, ${input.carriagewayWidthM}, ${input.medianWidthM}, ${input.shoulderWidthM}, ${JSON.stringify(input.layers)}::jsonb)
        on conflict (alignment_id) do update set carriageway_width_m = excluded.carriageway_width_m, median_width_m = excluded.median_width_m,
          shoulder_width_m = excluded.shoulder_width_m, layers = excluded.layers, updated_at = now()
      `);
      await this.audit.record(
        ctx,
        {
          action: "set_cross_section",
          entityType: "alignment",
          entityId: alignment.id,
          before: before
            ? { carriagewayWidthM: numOrNull(before.carriageway), medianWidthM: numOrNull(before.median), shoulderWidthM: numOrNull(before.shoulder), layers: before.layers }
            : null,
          after: input,
        },
        tx,
      );
    });
    return this.get(ctx, projectId);
  }

  /** Every location node of the project in tree order (siblings by sort), with its shape and resolved footprint. */
  private async nodes(tenantId: string, projectId: string, db: Db | Tx = this.db): Promise<SpaceNode[]> {
    const res = await db.execute(sql`
      select n.id, n.parent_id, n.node_type, n.code, n.name, n.sort, nlevel(n.path) - 1 as depth,
             n.from_chainage::float8 as from_chainage, n.to_chainage::float8 as to_chainage, n.side,
             s.source, ST_AsGeoJSON(s.footprint, 7) as footprint, s.base_elevation_m::float8 as base, s.height_m::float8 as height
      from location_nodes n
      left join node_shapes s on s.node_id = n.id and s.tenant_id = n.tenant_id and s.project_id = n.project_id
      where n.project_id = ${projectId} and n.tenant_id = ${tenantId}
      order by n.sort, n.from_chainage nulls first, n.code
    `);
    const ordered = inTreeOrder(
      res.rows.map((r: Record<string, unknown>) => ({
        id: String(r.id),
        parentId: (r.parent_id as string | null) ?? null,
        nodeType: String(r.node_type),
        code: String(r.code),
        name: String(r.name),
        depth: Number(r.depth),
        sort: Number(r.sort),
        fromChainage: numOrNull(r.from_chainage),
        toChainage: numOrNull(r.to_chainage),
        side: (r.side as SpaceNode["side"]) ?? null,
        shape: r.source
          ? { source: r.source as SpaceShapeSource, footprint: jsonOrNull(r.footprint) as SpacePolygon | null, baseElevationM: numOrNull(r.base), heightM: numOrNull(r.height) }
          : null,
      })),
    );
    const resolved = new Map<string, SpacePolygon | null>();
    return ordered.map((n) => {
      const footprint = n.shape?.footprint ?? (n.parentId ? (resolved.get(n.parentId) ?? null) : null);
      resolved.set(n.id, footprint);
      return { ...n, resolvedFootprint: footprint };
    });
  }

  /**
   * The site polygon, the alignment (first by name, as SpatialService and ProgressService.linear take it) with its
   * cross-section, the origin from the site or the alignment, and the bounds of everything placed.
   */
  private async place(tenantId: string, projectId: string, db: Db | Tx = this.db) {
    const res = await db.execute(sql`
      select GeometryType(p.geom) as site_type, ST_AsGeoJSON(p.geom, 7) as site, ST_AsGeoJSON(ST_Centroid(p.geom), 7) as site_centre,
             a.id as alignment_id, a.name, a.start_chainage::float8 as s, a.end_chainage::float8 as e,
             GeometryType(a.geom) as line_type, ST_AsGeoJSON(a.geom, 7) as line, ST_Length(a.geom::geography) as length_m,
             case when GeometryType(a.geom) = 'LINESTRING' then ST_AsGeoJSON(ST_LineInterpolatePoint(a.geom, 0.5), 7) end as line_mid,
             c.carriageway_width_m::float8 as carriageway, c.median_width_m::float8 as median, c.shoulder_width_m::float8 as shoulder, c.layers,
             b.w, b.s as south, b.e as east, b.n
      from projects p
      left join lateral ${projectAlignment(sql`p.id`, sql`p.tenant_id`)} a on true
      left join cross_sections c on c.alignment_id = a.id and c.tenant_id = p.tenant_id and c.project_id = p.id
      cross join lateral (
        select ST_XMin(x) as w, ST_YMin(x) as s, ST_XMax(x) as e, ST_YMax(x) as n
        from (
          select ST_Extent(g) as x from (
            select p.geom as g
            union all select a.geom
            union all select footprint from node_shapes where project_id = p.id and tenant_id = p.tenant_id
          ) parts
        ) e
      ) b
      where p.id = ${projectId} and p.tenant_id = ${tenantId}
    `);
    const r = res.rows[0] as Record<string, unknown>;
    const point = (v: unknown) => {
      const g = jsonOrNull(v) as { coordinates: [number, number] } | null;
      return g ? { lon: g.coordinates[0], lat: g.coordinates[1] } : null;
    };
    return {
      site: r.site_type === "POLYGON" ? (jsonOrNull(r.site) as SpacePolygon) : null,
      origin: point(r.site_centre) ?? point(r.line_mid),
      bounds: r.w === null || r.w === undefined ? null : ([Number(r.w), Number(r.south), Number(r.east), Number(r.n)] as [number, number, number, number]),
      // An alignment whose line is not imported yet has nothing to draw; its cross-section still shows.
      alignment:
        r.line_type === "LINESTRING"
        ? {
            id: String(r.alignment_id),
            name: String(r.name),
            startChainage: Number(r.s),
            endChainage: Number(r.e),
            lengthM: Math.round(Number(r.length_m) * 10) / 10,
            geometry: jsonOrNull(r.line),
          }
        : null,
      crossSection:
        r.carriageway === null || r.carriageway === undefined
          ? null
          : {
              carriagewayWidthM: Number(r.carriageway),
              medianWidthM: Number(r.median),
              shoulderWidthM: Number(r.shoulder),
              layers: r.layers as CrossSectionInput["layers"],
            },
    };
  }

  async assertValid(tx: Tx, geojson: string) {
    const r = await tx.execute(sql`select ST_IsValid(g) as ok, ST_IsValidReason(g) as why from (select ST_SetSRID(ST_GeomFromGeoJSON(${geojson}), 4326) as g) x`);
    const row = r.rows[0] as { ok: boolean; why: string };
    if (!row.ok) throw new BadRequestException({ message: `The footprint is not valid: ${row.why}`, code: INVALID_FOOTPRINT });
  }

  private async centroid(polygon: SpacePolygon, db: Db | Tx = this.db) {
    const res = await db.execute(sql`select ST_AsGeoJSON(ST_Centroid(ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(polygon)}), 4326)), 7) as c`);
    const g = jsonOrNull((res.rows[0] as Record<string, unknown>).c) as { coordinates: [number, number] };
    return { lon: g.coordinates[0], lat: g.coordinates[1] };
  }
}
