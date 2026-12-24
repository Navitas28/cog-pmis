import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ALIGNMENT_LENGTH_TOLERANCE, type AlignmentInput, getPack, type SiteGeometryInput } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { jsonOrNull } from "../common/row-values";
import { ProjectAccessService } from "../projects/project-access.service";
import { projectAlignment } from "./project-alignment";
import { SpaceModelService } from "../space/model.service";

/**
 * Where a project is (domain model 18, ADR 0009): the site as a point or boundary, and for linear projects the
 * alignment that chainage is measured along. Geometry is WGS84 and stored in PostGIS.
 */
@Injectable()
export class SpatialService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly models: SpaceModelService,
  ) {}

  async get(ctx: RequestContext, projectId: string) {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select ST_AsGeoJSON(p.geom, 7) as site,
             a.id as alignment_id, a.name, a.start_chainage::float8 as s, a.end_chainage::float8 as e,
             ST_AsGeoJSON(a.geom, 7) as line, ST_Length(a.geom::geography) as length_m,
             ST_AsGeoJSON(ST_Extent(ST_Collect(p.geom, a.geom))::geometry) as extent
      from projects p
      left join lateral ${projectAlignment(sql`p.id`, sql`p.tenant_id`)} a on true
      where p.id = ${projectId} and p.tenant_id = ${ctx.tenantId}
      group by p.geom, a.id, a.name, a.start_chainage, a.end_chainage, a.geom
    `);
    const r = res.rows[0] as Record<string, unknown>;
    const extent = jsonOrNull(r.extent) as { type: string; coordinates: number[][][] | number[] } | null;
    return {
      site: jsonOrNull(r.site),
      alignment: r.alignment_id
        ? {
            id: String(r.alignment_id),
            name: String(r.name),
            startChainage: Number(r.s),
            endChainage: Number(r.e),
            geometry: jsonOrNull(r.line),
            lengthM: r.length_m === null ? null : Math.round(Number(r.length_m) * 10) / 10,
          }
        : null,
      bounds: bbox(extent),
    };
  }

  async setSite(ctx: RequestContext, projectId: string, input: SiteGeometryInput) {
    await this.access.get(ctx, projectId);
    const g = input.geometry ? JSON.stringify(input.geometry) : null;
    if (g) await this.assertValid(g);
    const before = await this.db.execute(sql`select ST_AsGeoJSON(geom) as g from projects where id = ${projectId} and tenant_id = ${ctx.tenantId}`);
    await this.db.transaction((tx) =>
      this.models.keepingPlans(ctx, tx, projectId, () =>
        tx.execute(sql`
          update projects set geom = ${g === null ? sql`null` : sql`ST_SetSRID(ST_GeomFromGeoJSON(${g}), 4326)`}
          where id = ${projectId} and tenant_id = ${ctx.tenantId}
        `),
      ),
    );
    await this.audit.record(ctx, {
      action: "set_site_geometry",
      entityType: "project",
      entityId: projectId,
      before: { geometry: jsonOrNull((before.rows[0] as Record<string, unknown>)?.g) },
      after: { geometry: input.geometry },
    });
    return this.get(ctx, projectId);
  }

  /**
   * Replaces the alignment's line. Chainage stays as configured: start at the first vertex, end at the last,
   * measured in proportion along the line. A line much shorter or longer than the chainage range is refused,
   * because every stretch would land in the wrong place.
   */
  async setAlignment(ctx: RequestContext, projectId: string, input: AlignmentInput) {
    const project = await this.access.get(ctx, projectId);
    if (!getPack(project.vertical).nodeTypes.some((t) => t.linear)) throw new BadRequestException("Only linear projects have an alignment");
    const coords = input.reverse ? [...input.geometry.coordinates].reverse() : input.geometry.coordinates;
    const g = JSON.stringify({ type: "LineString", coordinates: coords });
    await this.assertValid(g);
    const res = await this.db.execute(sql`
      select a.id, a.start_chainage::float8 as s, a.end_chainage::float8 as e, ST_AsGeoJSON(a.geom) as before,
             ST_Length(ST_SetSRID(ST_GeomFromGeoJSON(${g}), 4326)::geography) as length_m
      from ${projectAlignment(projectId, ctx.tenantId)} a
    `);
    const a = res.rows[0] as Record<string, unknown> | undefined;
    if (!a) throw new NotFoundException("This project has no alignment");
    const chainageLength = Number(a.e) - Number(a.s);
    const lengthM = Number(a.length_m);
    const off = Math.abs(lengthM - chainageLength) / chainageLength;
    if (off > ALIGNMENT_LENGTH_TOLERANCE) {
      throw new BadRequestException(
        `The line is ${(lengthM / 1000).toFixed(2)} km long but the chainage runs ${(chainageLength / 1000).toFixed(2)} km. Use a line within ${ALIGNMENT_LENGTH_TOLERANCE * 100}% of the chainage length.`,
      );
    }
    await this.db.execute(sql`update alignments set geom = ST_SetSRID(ST_GeomFromGeoJSON(${g}), 4326) where id = ${String(a.id)} and tenant_id = ${ctx.tenantId}`);
    await this.audit.record(ctx, {
      action: "set_alignment",
      entityType: "alignment",
      entityId: String(a.id),
      before: { geometry: jsonOrNull(a.before) },
      after: { vertices: coords.length, lengthM: Math.round(lengthM), reversed: Boolean(input.reverse) },
    });
    return this.get(ctx, projectId);
  }

  private async assertValid(geojson: string) {
    const r = await this.db.execute(sql`select ST_IsValid(g) as ok, ST_IsValidReason(g) as why from (select ST_SetSRID(ST_GeomFromGeoJSON(${geojson}), 4326) as g) x`);
    const row = r.rows[0] as { ok: boolean; why: string };
    if (!row.ok) throw new BadRequestException(`The shape is not valid: ${row.why}`);
  }
}

/** [west, south, east, north] from a PostGIS extent as GeoJSON (a polygon, or a point for a single point). */
function bbox(g: { type: string; coordinates: number[][][] | number[] } | null): [number, number, number, number] | null {
  if (!g) return null;
  if (g.type === "Point") {
    const [x, y] = g.coordinates as number[];
    return [x!, y!, x!, y!];
  }
  const pts = (g.coordinates as number[][][]).flat();
  if (!pts.length) return null;
  const xs = pts.map((p) => p[0]!);
  const ys = pts.map((p) => p[1]!);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
