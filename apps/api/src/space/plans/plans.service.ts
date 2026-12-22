import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import { can, fitPlacement, getPack, type PlacementInput, type PlansResponse, type PlanTransform } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../../common/audit.service";
import { projectLabels } from "../../common/labels";
import { InjectDb, type Db } from "../../common/db.module";
import { isUuid } from "../../common/ids";
import type { RequestContext } from "../../common/request-context";
import { ProjectAccessService } from "../../projects/project-access.service";
import { SpaceMappingService } from "./mapping.service";

/** Metres two stated places of a reference point may differ by before they count as different places. */
const SAME_PLACE_M = 0.01;

/**
 * Plans on levels (ADR 0039, plan slice 5): a drawing version of the design module placed on the levels of one column
 * (tower) with a unit, an optional clip box and two reference points. Reference points belong to the column and are set
 * once, so every later plan of that column only says where its own drawing has them. Space data: it needs `locations`
 * edit and `design` view, and it is allowed while the design is frozen, since it changes no design file.
 */
@Injectable()
export class SpacePlansService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly mapping: SpaceMappingService,
  ) {}

  /** Every placement of the project and the reference points of its columns. Empty for a role that cannot see design files. */
  async list(ctx: RequestContext, projectId: string): Promise<PlansResponse> {
    await this.access.get(ctx, projectId);
    if (!can(ctx.access, "design", "view")) return { placements: [], referencePoints: [] };
    const placements = (await this.db.execute(sql`
      select p.id, p.file_id, f.name as file_name, p.version_id, v.version, v.status, p.column_node_id, p.transform, p.clip, p."references" as refs,
             (select max(x.version) from design_versions x where x.file_id = p.file_id and x.tenant_id = p.tenant_id and x.ready)::int as latest_version,
             coalesce((select array_agg(l.level_node_id::text order by n.sort, n.code) from model_placement_levels l join location_nodes n on n.id = l.level_node_id and n.tenant_id = l.tenant_id where l.placement_id = p.id), '{}') as levels
      from model_placements p
      join design_files f on f.id = p.file_id and f.tenant_id = p.tenant_id
      join design_versions v on v.id = p.version_id and v.tenant_id = p.tenant_id
      where p.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId}
      order by f.number, p.created_at
    `)).rows as Record<string, unknown>[];
    const points = (await this.db.execute(sql`
      select id, column_node_id, name, east_m, north_m from reference_points
      where tenant_id = ${ctx.tenantId} and project_id = ${projectId} order by name
    `)).rows as Record<string, unknown>[];
    return {
      placements: placements.map((p) => ({
        id: String(p.id),
        fileId: String(p.file_id),
        fileName: String(p.file_name),
        versionId: String(p.version_id),
        version: Number(p.version),
        versionStatus: String(p.status),
        latestVersion: Number(p.latest_version),
        columnNodeId: String(p.column_node_id),
        levelNodeIds: p.levels as string[],
        transform: p.transform as PlanTransform,
        clip: (p.clip as [number, number, number, number] | null) ?? null,
        references: p.refs as { name: string; drawing: [number, number] }[],
      })),
      referencePoints: points.map((r) => ({ id: String(r.id), columnNodeId: String(r.column_node_id), name: String(r.name), east: Number(r.east_m), north: Number(r.north_m) })),
    };
  }

  /** Places (or places again) a drawing on levels, and returns the project's placements. */
  async place(ctx: RequestContext, projectId: string, input: PlacementInput): Promise<PlansResponse> {
    const project = await this.access.get(ctx, projectId);
    if (!can(ctx.access, "design", "view")) throw new ForbiddenException("You cannot see design files");
    const space = getPack(project.vertical).space;
    if (space.kind !== "stack") throw new BadRequestException("Plans are placed on the levels of a building, and this project is not drawn as stacked levels");
    const [a, b] = input.references;
    if (a.name.toLowerCase() === b.name.toLowerCase()) throw new BadRequestException("The two reference points need different names");

    await this.db.transaction(async (tx) => {
      const { label } = await projectLabels(tx, ctx.tenantId, projectId);
      const columnName = label(space.column).toLowerCase();
      const version = (await tx.execute(sql`
        select v.id, v.file_name, d.status as derivation
        from design_versions v
        join design_files f on f.id = v.file_id and f.tenant_id = v.tenant_id
        left join design_derivations d on d.version_id = v.id and d.tenant_id = v.tenant_id
        where v.id = ${input.versionId} and v.file_id = ${input.fileId} and v.tenant_id = ${ctx.tenantId} and f.project_id = ${projectId} and v.ready
      `)).rows[0] as { file_name: string; derivation: string | null } | undefined;
      if (!version) throw new NotFoundException("Drawing not found");
      if (!/[.](dwg|dxf)$/i.test(version.file_name)) throw new BadRequestException("Only a DWG or DXF drawing can be placed");
      if (version.derivation !== "ready") throw new ConflictException("The drawing is not ready yet: wait until it is shown, or try preparing it again");

      const column = (await tx.execute(sql`select id, node_type from location_nodes where id = ${input.columnNodeId} and tenant_id = ${ctx.tenantId} and project_id = ${projectId}`)).rows[0] as { node_type: string } | undefined;
      if (!column) throw new NotFoundException("Location not found");
      if (column.node_type !== space.column) throw new BadRequestException(`A plan is placed on the levels of one ${columnName}, not on this location`);

      const levelIds = [...new Set(input.levelNodeIds)];
      const levels = (await tx.execute(sql`
        select l.id from location_nodes l join location_nodes c on c.id = ${input.columnNodeId} and c.tenant_id = l.tenant_id
        where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId} and l.node_type = ${space.level} and l.path <@ c.path and l.id <> c.id
          and l.id in (${sql.join(levelIds.map((id) => sql`${id}`), sql`, `)})
      `)).rows;
      if (levels.length !== levelIds.length) throw new BadRequestException(`Every ${label(space.level).toLowerCase()} must belong to the chosen ${columnName}`);

      // Reference points: the column's own point of that name wins; a new name needs its place on the building.
      const known = (await tx.execute(sql`select name, east_m, north_m from reference_points where tenant_id = ${ctx.tenantId} and column_node_id = ${input.columnNodeId} for update`)).rows as { name: string; east_m: string; north_m: string }[];
      const world = [a, b].map((r) => {
        const have = known.find((k) => k.name.toLowerCase() === r.name.toLowerCase());
        if (have) {
          const e = Number(have.east_m);
          const n = Number(have.north_m);
          if (r.world && Math.hypot(r.world[0] - e, r.world[1] - n) > SAME_PLACE_M) {
            throw new ConflictException(`"${r.name}" is already set on this ${columnName}, at ${e.toFixed(2)} m east and ${n.toFixed(2)} m north. Every plan uses the same point; leave its place out to use it.`);
          }
          return { name: have.name, point: [e, n] as [number, number], isNew: false };
        }
        if (!r.world) throw new BadRequestException(`Say where "${r.name}" is on the building (metres east and north of the project origin)`);
        return { name: r.name, point: r.world, isNew: true };
      });

      const fit = fitPlacement(input.metresPerUnit, a.drawing, b.drawing, world[0]!.point, world[1]!.point);
      if (!fit.ok) {
        const hint = fit.suggestedMetresPerUnit ? ` At ${Number(fit.suggestedMetresPerUnit.toPrecision(6))} m per unit they agree.` : "";
        throw new UnprocessableEntityException(`${fit.message}${hint}`);
      }

      for (const w of world) {
        if (w.isNew) await tx.execute(sql`insert into reference_points (tenant_id, project_id, column_node_id, name, east_m, north_m) values (${ctx.tenantId}, ${projectId}, ${input.columnNodeId}, ${w.name}, ${w.point[0]}, ${w.point[1]})`);
      }
      const refs = [
        { name: world[0]!.name, drawing: a.drawing },
        { name: world[1]!.name, drawing: b.drawing },
      ];
      const before = (await tx.execute(sql`select version_id from model_placements where file_id = ${input.fileId} and column_node_id = ${input.columnNodeId} and tenant_id = ${ctx.tenantId} for update`)).rows[0] as { version_id: string } | undefined;
      const saved = (await tx.execute(sql`
        insert into model_placements (tenant_id, project_id, kind, file_id, version_id, column_node_id, metres_per_unit, clip, "references", transform, created_by)
        values (${ctx.tenantId}, ${projectId}, 'plan', ${input.fileId}, ${input.versionId}, ${input.columnNodeId}, ${input.metresPerUnit}, ${input.clip ? JSON.stringify(input.clip) : null}::jsonb, ${JSON.stringify(refs)}::jsonb, ${JSON.stringify(fit.transform)}::jsonb, ${ctx.identityId})
        on conflict (file_id, column_node_id) do update set version_id = excluded.version_id, metres_per_unit = excluded.metres_per_unit, clip = excluded.clip,
          "references" = excluded."references", transform = excluded.transform, updated_at = now()
        returning id
      `)).rows[0] as { id: string };
      await tx.execute(sql`delete from model_placement_levels where placement_id = ${saved.id} and tenant_id = ${ctx.tenantId}`);
      for (const id of levelIds) await tx.execute(sql`insert into model_placement_levels (tenant_id, placement_id, level_node_id) values (${ctx.tenantId}, ${saved.id}, ${id})`);
      // Placed again: the room shapes follow the new place, version and levels.
      if (before) {
        await this.mapping.shiftRegions(tx, ctx.tenantId, saved.id, await this.mapping.versionShift(ctx.tenantId, projectId, before.version_id, input.versionId));
        await this.mapping.reapply(tx, ctx, projectId, saved.id);
      }
      await this.audit.record(ctx, { action: "place_plan", entityType: "design_file", entityId: input.fileId, after: { version: input.versionId, column: input.columnNodeId, levels: levelIds.length } }, tx);
    });
    return this.list(ctx, projectId);
  }

  /** Takes a plan off its levels. The reference points of the column stay. */
  async remove(ctx: RequestContext, projectId: string, placementId: string): Promise<PlansResponse> {
    await this.access.get(ctx, projectId);
    if (!can(ctx.access, "design", "view")) throw new ForbiddenException("You cannot see design files");
    if (!isUuid(placementId)) throw new NotFoundException("Placement not found");
    await this.db.transaction(async (tx) => {
      const gone = (await tx.execute(sql`delete from model_placements where id = ${placementId} and tenant_id = ${ctx.tenantId} and project_id = ${projectId} returning file_id`)).rows[0] as { file_id: string } | undefined;
      if (!gone) throw new NotFoundException("Placement not found");
      await this.audit.record(ctx, { action: "unplace_plan", entityType: "design_file", entityId: gone.file_id }, tx);
    });
    return this.list(ctx, projectId);
  }
}
