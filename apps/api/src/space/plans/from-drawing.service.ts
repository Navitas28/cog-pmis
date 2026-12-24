import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { applyPlacement, can, drawingToLonLat, fitPlacement, type FromDrawingBlockInput, type FromDrawingInput, type FromDrawingResponse, getPack, type PlanTransform, toLocal, unapplyPlacement } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../../common/audit.service";
import { InjectDb, type Db } from "../../common/db.module";
import { projectLabels } from "../../common/labels";
import type { RequestContext } from "../../common/request-context";
import { numOrNull } from "../../common/row-values";
import { ProjectAccessService } from "../../projects/project-access.service";
import { stackLevels } from "../model-stack";
import { SpaceModelService } from "../model.service";
import { isCadFile } from "../../design/cad/design-derive";
import { SpaceMappingService } from "./mapping.service";
import { findDrawing, setPlacementLevels, upsertPlacement } from "./placement-store";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Pt = [number, number];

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
    const outlinesRemoved: string[] = [];

    await this.db.transaction(async (tx) => {
      const { label } = await projectLabels(tx, ctx.tenantId, projectId);
      const columnWord = label(space.column).toLowerCase();
      const sheetFiles = new Set(input.sheets.map((x) => x.fileId));
      if (sheetFiles.has(input.fileId) || sheetFiles.size !== input.sheets.length) throw new BadRequestException("Each drawing once");
      for (const d of [input, ...input.sheets]) await this.assertReady(ctx, tx, projectId, d);

      // Levels with an outline of their own now, to say which lose it.
      const outlined = (await tx.execute(sql`
        select s.node_id, c.id as column_id from node_shapes s
        join location_nodes n on n.id = s.node_id and n.tenant_id = s.tenant_id
        join location_nodes c on c.id = n.parent_id and c.tenant_id = n.tenant_id
        where s.tenant_id = ${ctx.tenantId} and s.project_id = ${projectId} and s.source = 'generated' and s.footprint is not null and n.node_type = ${space.level}
      `)).rows as { node_id: string; column_id: string }[];
      const before = await this.models.originIn(tx, ctx.tenantId, projectId);
      const names = new Map<string, string>();
      for (const block of input.blocks) names.set(block.columnNodeId, await this.shape(ctx, tx, projectId, space, columnWord, input, block));
      const after = (await this.models.originIn(tx, ctx.tenantId, projectId))!;

      // A new origin moves the local metres of everything already placed on the other buildings.
      if (before && (before.lon !== after.lon || before.lat !== after.lat)) await this.models.reframe(ctx, tx, projectId, before, after, [...names.keys()]);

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
            // A plan that no longer fits (its unit differs from the corrected one) is removed and named, not left behind.
            else if (!input.sheets.some((x) => x.fileId === p.file_id && x.levels.some((l) => l.columnNodeId === block.columnNodeId))) {
              await tx.execute(sql`delete from model_placements where id = ${p.id} and tenant_id = ${ctx.tenantId}`);
              removed.push({ columnName: name, fileName: p.file_name });
            }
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
        const saved = await upsertPlacement(tx, ctx, projectId, { fileId: input.fileId, versionId: input.versionId, columnNodeId: block.columnNodeId, metresPerUnit: input.metresPerUnit, clip: block.box, references: refs, transform: fit.transform });
        if (block.levelNodeIds) {
          await this.putOnLevels(ctx, tx, projectId, space, saved, block.columnNodeId, block.levelNodeIds);
        } else {
          // A sheet already on some levels stays on them; a new one goes on the ground level.
          const levels = (await tx.execute(sql`select 1 from model_placement_levels where placement_id = ${saved} and tenant_id = ${ctx.tenantId}`)).rows;
          if (!levels.length) await this.putOnLevels(ctx, tx, projectId, space, saved, block.columnNodeId, [block.groundLevelNodeId]);
        }

        // Levels this build shows a sheet on, and those a sheet gave an outline of their own.
        const covered = new Set(block.levelNodeIds ?? [block.groundLevelNodeId]);
        const ringed = new Set<string>();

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
          const other = await upsertPlacement(tx, ctx, projectId, { fileId: sheet.fileId, versionId: sheet.versionId, columnNodeId: block.columnNodeId, metresPerUnit: input.metresPerUnit, clip, references: spots, transform: fitted.transform });
          await this.putOnLevels(ctx, tx, projectId, space, other, block.columnNodeId, on.levelNodeIds);
          // A level with a drawing of its own takes that outline. The traced sheet's levels keep the building's.
          const own = on.levelNodeIds.filter((id) => !(block.levelNodeIds ?? [block.groundLevelNodeId]).includes(id));
          for (const id of on.levelNodeIds) covered.add(id);
          if (on.ring && own.length && (await this.outlineLevels(ctx, tx, projectId, input, own, on.ring.map(([x, y]) => [x - dx, y - dy] as Pt)))) for (const id of own) ringed.add(id);
          // Rooms picked by hand on this sheet follow it to a newer version too. Without `mine` the old placement, rooms
          // and all, was removed above.
          const was = mine && old.find((p) => p.file_id === sheet.fileId);
          if (was) await this.mapping.shiftRegions(tx, ctx.tenantId, other, await this.mapping.versionShift(ctx.tenantId, projectId, was.version_id, sheet.versionId));
        }

        // A sheet that sends no outline puts its levels back on the building's.
        for (const id of covered) {
          if (ringed.has(id)) continue;
          await tx.execute(sql`
            update node_shapes set footprint = null, updated_at = now()
            where node_id = ${id} and source = 'generated' and project_id = ${projectId} and tenant_id = ${ctx.tenantId} and footprint is not null
          `);
        }

        const rooms = await tx.execute(sql`
          delete from node_shapes s using location_nodes n, location_nodes c
          where s.node_id = n.id and s.tenant_id = ${ctx.tenantId} and s.project_id = ${projectId} and s.source = 'dxf'
            and n.tenant_id = s.tenant_id and c.id = ${block.columnNodeId} and c.tenant_id = s.tenant_id and n.path <@ c.path and n.id <> c.id
            and n.node_type <> ${space.level}
          returning s.node_id
        `);
        if (rooms.rows.length) roomsCleared.push(name);
        // A plan with no room shapes left no longer gives its levels their rooms, so another plan can.
        await tx.execute(sql`
          update model_placement_levels l set provides_regions = false
          from model_placements p
          where p.id = l.placement_id and p.tenant_id = l.tenant_id and l.tenant_id = ${ctx.tenantId} and p.project_id = ${projectId}
            and p.column_node_id = ${block.columnNodeId} and l.provides_regions
            and not exists (select 1 from node_shapes s where s.placement_id = p.id and s.tenant_id = p.tenant_id and s.source = 'dxf')
        `);
      }
      for (const [columnId, name] of names) {
        for (const level of outlined.filter((o) => o.column_id === columnId)) {
          const gone = (await tx.execute(sql`select 1 from node_shapes where node_id = ${level.node_id} and tenant_id = ${ctx.tenantId} and footprint is null`)).rows.length > 0;
          if (gone && !outlinesRemoved.includes(name)) outlinesRemoved.push(name);
        }
      }
      await this.audit.record(ctx, { action: "build_from_drawing", entityType: "design_file", entityId: input.fileId, after: { version: input.versionId, columns: input.blocks.map((b) => b.columnNodeId), removed: removed.length } }, tx);
    });
    return { model: await this.models.get(ctx, projectId), removed, roomsCleared, outlinesRemoved };
  }

  private async assertReady(ctx: RequestContext, tx: Tx, projectId: string, d: { fileId: string; versionId: string }) {
    const version = await findDrawing(tx, ctx.tenantId, projectId, d);
    if (!version) throw new NotFoundException("Drawing not found");
    if (!isCadFile(version.file_name)) throw new BadRequestException("Only a DWG or DXF drawing can be traced");
    if (version.derivation !== "ready") throw new ConflictException("The drawing is not ready yet: wait until it is shown, or try preparing it again");
  }

  private async putOnLevels(ctx: RequestContext, tx: Tx, projectId: string, space: { level: string }, placementId: string, columnNodeId: string, levelNodeIds: string[]) {
    if (!(await setPlacementLevels(tx, ctx.tenantId, projectId, space.level, placementId, columnNodeId, levelNodeIds))) throw new BadRequestException("Every level must belong to its own building");
  }

  /** `ring` is in the traced sheet's units. An outline that crosses itself is left out: the levels keep the building's. */
  private async outlineLevels(ctx: RequestContext, tx: Tx, projectId: string, input: FromDrawingInput, levelNodeIds: string[], ring: Pt[]): Promise<boolean> {
    const points = ring.map((p) => drawingToLonLat(input, p));
    const footprint = JSON.stringify({ type: "Polygon", coordinates: [[...points, points[0]]] });
    try {
      await this.models.assertValid(tx, footprint);
    } catch (e) {
      if (e instanceof BadRequestException) return false;
      throw e;
    }
    for (const id of levelNodeIds) {
      await tx.execute(sql`
        update node_shapes set footprint = ST_SetSRID(ST_GeomFromGeoJSON(${footprint}), 4326), updated_at = now()
        where node_id = ${id} and source = 'generated' and project_id = ${projectId} and tenant_id = ${ctx.tenantId}
      `);
    }
    return true;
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
      select n.node_type, n.name, s.source, ST_AsGeoJSON(s.footprint, 7) as footprint
      from location_nodes n
      left join node_shapes s on s.node_id = n.id and s.tenant_id = n.tenant_id and s.project_id = n.project_id
      where n.id = ${block.columnNodeId} and n.project_id = ${projectId} and n.tenant_id = ${ctx.tenantId}
      for update of n
    `)).rows[0] as { node_type: string; name: string; source: string | null; footprint: string | null } | undefined;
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
    // A level's own outline stays while the building's does; a building that moved or changed takes its levels along.
    const drawn = (await tx.execute(sql`select ST_AsGeoJSON(ST_SetSRID(ST_GeomFromGeoJSON(${footprint}), 4326), 7) as g`)).rows[0] as { g: string };
    const sameOutline = drawn.g === column.footprint;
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
        on conflict (node_id) do update set footprint = case when ${sameOutline}::boolean then node_shapes.footprint end, base_elevation_m = excluded.base_elevation_m, height_m = excluded.height_m, updated_at = now()
        where node_shapes.source = 'generated'
      `);
    }
    return column.name;
  }
}
