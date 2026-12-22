import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { applyPlacement, can, drawingToLonLat, fitPlacement, type FromDrawingBlockInput, type FromDrawingInput, type FromDrawingResponse, getPack, type PlanTransform, toLocal, toLonLat, unapplyPlacement } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../../common/audit.service";
import { InjectDb, type Db } from "../../common/db.module";
import { projectLabels } from "../../common/labels";
import type { RequestContext } from "../../common/request-context";
import { numOrNull } from "../../common/row-values";
import { ProjectAccessService } from "../../projects/project-access.service";
import { stackLevels } from "../model-stack";
import { SpaceModelService } from "../model.service";
import { SpaceMappingService } from "./mapping.service";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Pt = [number, number];
type Origin = { lon: number; lat: number };

interface OldPlacement {
  id: string;
  file_id: string;
  version_id: string;
  file_name: string;
  transform: PlanTransform;
  refs: { name: string; drawing: Pt }[];
}

// The traced outline is stored as `generated`, not `dxf`: an imported shape belongs to one placement and goes with it, and
// taking a plan off must not take the building away. It can also be adjusted by hand on the map afterwards.

/** The names of the two points a traced building gets: the bottom corners of its box. */
const CORNERS = ["SW", "SE"] as const;

/**
 * The model built from a drawing (docs/plans/drawing-driven-3d.md, phase 1): for every building boxed on one sheet its
 * traced outline, its levels stacked, and the sheet placed on them, in one transaction. Where the sheet
 * was already placed on a building, everything else placed there moves with it; where it was not, the old placements
 * cannot be lined up with the new outline and are removed, and the answer names them.
 */
@Injectable()
export class FromDrawingService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly models: SpaceModelService,
    private readonly mapping: SpaceMappingService,
  ) {}

  async build(ctx: RequestContext, projectId: string, input: FromDrawingInput): Promise<FromDrawingResponse> {
    const project = await this.access.get(ctx, projectId);
    if (!can(ctx.access, "design", "view")) throw new ForbiddenException("You cannot see design files");
    const space = getPack(project.vertical).space;
    if (space.kind !== "stack") throw new BadRequestException("This project is not drawn as stacked levels, so it has no buildings to trace");
    const removed: FromDrawingResponse["removed"] = [];
    const roomsCleared: string[] = [];

    await this.db.transaction(async (tx) => {
      const { label } = await projectLabels(tx, ctx.tenantId, projectId);
      const columnWord = label(space.column).toLowerCase();
      const sheetFiles = new Set(input.sheets.map((x) => x.fileId));
      if (sheetFiles.has(input.fileId) || sheetFiles.size !== input.sheets.length) throw new BadRequestException("Each drawing once");
      for (const d of [input, ...input.sheets]) await this.assertReady(ctx, tx, projectId, d);

      const before = await this.models.originIn(tx, ctx.tenantId, projectId);
      const names = new Map<string, string>();
      for (const block of input.blocks) names.set(block.columnNodeId, await this.shape(ctx, tx, projectId, space, columnWord, input, block));
      const after = (await this.models.originIn(tx, ctx.tenantId, projectId))!;

      // A new origin moves the local metres of everything already placed on the other buildings.
      if (before && (before.lon !== after.lon || before.lat !== after.lat)) await this.reframe(ctx, tx, projectId, before, after, [...names.keys()]);

      for (const block of input.blocks) {
        const name = names.get(block.columnNodeId)!;
        const old = (await tx.execute(sql`
          select p.id, p.file_id, p.version_id, f.name as file_name, p.transform, p."references" as refs
          from model_placements p join design_files f on f.id = p.file_id and f.tenant_id = p.tenant_id
          where p.column_node_id = ${block.columnNodeId} and p.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId}
          for update of p
        `)).rows as unknown as OldPlacement[];
        const mine = old.find((p) => p.file_id === input.fileId);
        const others = old.filter((p) => p !== mine);

        const corners: [Pt, Pt] = [[block.box[0], block.box[1]], [block.box[2], block.box[1]]];
        const world = corners.map((c) => toLocal(after, drawingToLonLat(input, c)) as Pt) as [Pt, Pt];
        const fit = fitPlacement(input.metresPerUnit, corners[0], corners[1], world[0], world[1]);
        if (!fit.ok) throw new BadRequestException(`${name}: ${fit.message}`);

        const points = (await tx.execute(sql`select id, name, east_m, north_m from reference_points where column_node_id = ${block.columnNodeId} and tenant_id = ${ctx.tenantId}`)).rows as { id: string; name: string; east_m: string; north_m: string }[];
        if (mine) {
          // The same sheet was here before: a spot on it goes from its old place to its new one, and takes all the rest along.
          // A newer version of the sheet has its own drawing offset.
          const [sx, sy] = await this.mapping.versionShift(ctx.tenantId, projectId, mine.version_id, input.versionId);
          await this.mapping.shiftRegions(tx, ctx.tenantId, mine.id, [sx, sy]);
          // `reframe` leaves the traced buildings alone, so their points are still in the frame of `mine.transform`.
          const move = ([e, n]: Pt): Pt => {
            const [x, y] = unapplyPlacement(mine.transform, e, n);
            return applyPlacement(fit.transform, x + sx, y + sy);
          };
          for (const p of points) {
            const [e, n] = move([Number(p.east_m), Number(p.north_m)]);
            await tx.execute(sql`update reference_points set east_m = ${e}, north_m = ${n} where id = ${p.id} and tenant_id = ${ctx.tenantId}`);
          }
          for (const p of others) {
            const [a, b] = p.refs;
            const w = [a!, b!].map((r) => move(applyPlacement(p.transform, ...r.drawing))) as [Pt, Pt];
            const moved = fitPlacement(p.transform.metresPerUnit, a!.drawing, b!.drawing, w[0], w[1]);
            if (moved.ok) await tx.execute(sql`update model_placements set transform = ${JSON.stringify(moved.transform)}::jsonb, updated_at = now() where id = ${p.id} and tenant_id = ${ctx.tenantId}`);
          }
        } else {
          for (const p of others) {
            await tx.execute(sql`delete from model_placements where id = ${p.id} and tenant_id = ${ctx.tenantId}`);
            // A drawing that is placed again below is not lost.
            if (!input.sheets.some((x) => x.fileId === p.file_id && x.levels.some((l) => l.columnNodeId === block.columnNodeId))) removed.push({ columnName: name, fileName: p.file_name });
          }
          await tx.execute(sql`delete from reference_points where column_node_id = ${block.columnNodeId} and tenant_id = ${ctx.tenantId}`);
        }

        const refs = CORNERS.map((n, i) => ({ name: n, drawing: corners[i]! }));
        for (const [i, r] of refs.entries()) {
          await tx.execute(sql`
            insert into reference_points (tenant_id, project_id, column_node_id, name, east_m, north_m)
            values (${ctx.tenantId}, ${projectId}, ${block.columnNodeId}, ${r.name}, ${world[i]![0]}, ${world[i]![1]})
            on conflict (column_node_id, name) do update set east_m = excluded.east_m, north_m = excluded.north_m
          `);
        }
        const saved = (await tx.execute(sql`
          insert into model_placements (tenant_id, project_id, kind, file_id, version_id, column_node_id, metres_per_unit, clip, "references", transform, created_by)
          values (${ctx.tenantId}, ${projectId}, 'plan', ${input.fileId}, ${input.versionId}, ${block.columnNodeId}, ${input.metresPerUnit}, ${JSON.stringify(block.box)}::jsonb, ${JSON.stringify(refs)}::jsonb, ${JSON.stringify(fit.transform)}::jsonb, ${ctx.identityId})
          on conflict (file_id, column_node_id) do update set version_id = excluded.version_id, metres_per_unit = excluded.metres_per_unit, clip = excluded.clip,
            "references" = excluded."references", transform = excluded.transform, updated_at = now()
          returning id
        `)).rows[0] as { id: string };
        if (block.levelNodeIds) {
          await this.putOnLevels(ctx, tx, projectId, space, saved.id, block.columnNodeId, block.levelNodeIds);
        } else {
          // A sheet already on some levels stays on them; a new one goes on the ground level.
          const levels = (await tx.execute(sql`select 1 from model_placement_levels where placement_id = ${saved.id} and tenant_id = ${ctx.tenantId}`)).rows;
          if (!levels.length) await this.putOnLevels(ctx, tx, projectId, space, saved.id, block.columnNodeId, [block.groundLevelNodeId]);
        }

        // The other sheets draw the same spots `shift` away, so their two corners are the same places on the ground.
        for (const sheet of input.sheets) {
          const on = sheet.levels.find((l) => l.columnNodeId === block.columnNodeId);
          if (!on) continue;
          const [dx, dy] = sheet.shift;
          const at = corners.map(([x, y]) => [x + dx, y + dy] as Pt) as [Pt, Pt];
          const fitted = fitPlacement(input.metresPerUnit, at[0], at[1], world[0], world[1]);
          if (!fitted.ok) throw new BadRequestException(`${name}: ${fitted.message}`);
          const clip = [block.box[0] + dx, block.box[1] + dy, block.box[2] + dx, block.box[3] + dy];
          const spots = CORNERS.map((n, i) => ({ name: n, drawing: at[i]! }));
          const other = (await tx.execute(sql`
            insert into model_placements (tenant_id, project_id, kind, file_id, version_id, column_node_id, metres_per_unit, clip, "references", transform, created_by)
            values (${ctx.tenantId}, ${projectId}, 'plan', ${sheet.fileId}, ${sheet.versionId}, ${block.columnNodeId}, ${input.metresPerUnit}, ${JSON.stringify(clip)}::jsonb, ${JSON.stringify(spots)}::jsonb, ${JSON.stringify(fitted.transform)}::jsonb, ${ctx.identityId})
            on conflict (file_id, column_node_id) do update set version_id = excluded.version_id, metres_per_unit = excluded.metres_per_unit, clip = excluded.clip,
              "references" = excluded."references", transform = excluded.transform, updated_at = now()
            returning id
          `)).rows[0] as { id: string };
          await this.putOnLevels(ctx, tx, projectId, space, other.id, block.columnNodeId, on.levelNodeIds);
          // Rooms picked by hand on this sheet follow it to a newer version too. Without `mine` the old placement, rooms
          // and all, was removed above.
          const was = mine && old.find((p) => p.file_id === sheet.fileId);
          if (was) await this.mapping.shiftRegions(tx, ctx.tenantId, other.id, await this.mapping.versionShift(ctx.tenantId, projectId, was.version_id, sheet.versionId));
        }

        const rooms = await tx.execute(sql`
          delete from node_shapes s using location_nodes n, location_nodes c
          where s.node_id = n.id and s.tenant_id = ${ctx.tenantId} and s.project_id = ${projectId} and s.source = 'dxf'
            and n.tenant_id = s.tenant_id and c.id = ${block.columnNodeId} and c.tenant_id = s.tenant_id and n.path <@ c.path and n.id <> c.id
            and n.node_type <> ${space.level}
          returning s.node_id
        `);
        if (rooms.rows.length) roomsCleared.push(name);
      }
      await this.audit.record(ctx, { action: "build_from_drawing", entityType: "design_file", entityId: input.fileId, after: { version: input.versionId, columns: input.blocks.map((b) => b.columnNodeId), removed: removed.length } }, tx);
    });
    return { model: await this.models.get(ctx, projectId), removed, roomsCleared };
  }

  private async assertReady(ctx: RequestContext, tx: Tx, projectId: string, d: { fileId: string; versionId: string }) {
    const version = (await tx.execute(sql`
      select v.file_name, d.status as derivation
      from design_versions v
      join design_files f on f.id = v.file_id and f.tenant_id = v.tenant_id
      left join design_derivations d on d.version_id = v.id and d.tenant_id = v.tenant_id
      where v.id = ${d.versionId} and v.file_id = ${d.fileId} and v.tenant_id = ${ctx.tenantId} and f.project_id = ${projectId} and v.ready
    `)).rows[0] as { file_name: string; derivation: string | null } | undefined;
    if (!version) throw new NotFoundException("Drawing not found");
    if (!/[.](dwg|dxf)$/i.test(version.file_name)) throw new BadRequestException("Only a DWG or DXF drawing can be traced");
    if (version.derivation !== "ready") throw new ConflictException("The drawing is not ready yet: wait until it is shown, or try preparing it again");
  }

  private async putOnLevels(ctx: RequestContext, tx: Tx, projectId: string, space: { level: string }, placementId: string, columnNodeId: string, levelNodeIds: string[]) {
    const ids = [...new Set(levelNodeIds)];
    const found = (await tx.execute(sql`
      select l.id from location_nodes l join location_nodes c on c.id = ${columnNodeId} and c.tenant_id = l.tenant_id
      where l.tenant_id = ${ctx.tenantId} and l.project_id = ${projectId} and l.node_type = ${space.level} and l.path <@ c.path and l.id <> c.id
        and l.id in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})
    `)).rows;
    if (found.length !== ids.length) throw new BadRequestException("Every level must belong to its own building");
    await tx.execute(sql`delete from model_placement_levels where placement_id = ${placementId} and tenant_id = ${ctx.tenantId}`);
    for (const id of ids) await tx.execute(sql`insert into model_placement_levels (tenant_id, placement_id, level_node_id) values (${ctx.tenantId}, ${placementId}, ${id})`);
  }

  /** Writes a building's traced outline and stacks its levels; returns its name. */
  private async shape(
    ctx: RequestContext,
    tx: Tx,
    projectId: string,
    space: { column: string; level: string },
    columnWord: string,
    input: FromDrawingInput,
    block: FromDrawingBlockInput,
  ): Promise<string> {
    const column = (await tx.execute(sql`
      select n.node_type, n.name, s.source
      from location_nodes n
      left join node_shapes s on s.node_id = n.id and s.tenant_id = n.tenant_id and s.project_id = n.project_id
      where n.id = ${block.columnNodeId} and n.project_id = ${projectId} and n.tenant_id = ${ctx.tenantId}
      for update of n
    `)).rows[0] as { node_type: string; name: string; source: string | null } | undefined;
    if (!column) throw new NotFoundException("Location not found");
    if (column.node_type !== space.column) throw new BadRequestException(`An outline is traced for a ${columnWord}, not for this location`);
    if (column.source === "ifc") throw new ConflictException(`The shape of ${column.name} comes from a BIM model and is not replaced by a drawing`);

    const levels = (await tx.execute(sql`
      select n.id, s.source, s.base_elevation_m::float8 as base, s.height_m::float8 as height
      from location_nodes n
      left join node_shapes s on s.node_id = n.id and s.tenant_id = n.tenant_id and s.project_id = n.project_id
      where n.parent_id = ${block.columnNodeId} and n.node_type = ${space.level} and n.project_id = ${projectId} and n.tenant_id = ${ctx.tenantId}
      order by n.sort, n.code
    `)).rows as { id: string; source: string | null; base: unknown; height: unknown }[];
    const groundIndex = levels.findIndex((l) => l.id === block.groundLevelNodeId);
    if (groundIndex < 0) throw new BadRequestException(`Pick the level at ground of ${column.name}`);

    const ring = block.ring.map((p) => drawingToLonLat(input, p));
    const footprint = JSON.stringify({ type: "Polygon", coordinates: [[...ring, ring[0]]] });
    try {
      await this.models.assertValid(tx, footprint);
    } catch (e) {
      throw e instanceof BadRequestException ? new BadRequestException(`${column.name}: the traced outline crosses itself. Use "Flatten to a rectangle" for it instead.`) : e;
    }
    await tx.execute(sql`
      insert into node_shapes (tenant_id, project_id, node_id, source, footprint, base_elevation_m, height_m)
      values (${ctx.tenantId}, ${projectId}, ${block.columnNodeId}, 'generated', ST_SetSRID(ST_GeomFromGeoJSON(${footprint}), 4326), null, null)
      on conflict (node_id) do update set source = 'generated', placement_id = null, footprint = excluded.footprint, base_elevation_m = null, height_m = null, updated_at = now()
    `);
    const stack = stackLevels(
      levels.map((l) => ({ id: l.id, kept: l.source && l.source !== "generated" ? { baseElevationM: numOrNull(l.base), heightM: numOrNull(l.height) } : null })),
      groundIndex,
      input,
    );
    for (const [id, l] of stack) {
      await tx.execute(sql`
        insert into node_shapes (tenant_id, project_id, node_id, source, footprint, base_elevation_m, height_m)
        values (${ctx.tenantId}, ${projectId}, ${id}, 'generated', null, ${l.baseElevationM}, ${l.heightM})
        on conflict (node_id) do update set footprint = null, base_elevation_m = excluded.base_elevation_m, height_m = excluded.height_m, updated_at = now()
        where node_shapes.source = 'generated'
      `);
    }
    return column.name;
  }

  /** Moves the reference points and placements of the buildings not traced now into the new origin's metres. */
  private async reframe(ctx: RequestContext, tx: Tx, projectId: string, before: Origin, after: Origin, skip: string[]) {
    const move = (e: number, n: number) => toLocal(after, toLonLat(before, [e, n])) as Pt;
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
}
