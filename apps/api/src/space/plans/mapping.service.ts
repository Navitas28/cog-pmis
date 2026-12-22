import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import {
  applyPlacement,
  type CadDrawing,
  type CadRegion,
  DEFAULT_REGION_PATTERN,
  getPack,
  LAYER_ROLES,
  ringArea,
  type LayerRole,
  type ManualRegionInput,
  MAX_MANUAL_REGIONS,
  type MappingInput,
  type MappingLevel,
  type MappingRegion,
  type MappingResult,
  type MappingView,
  can,
  type PlanTransform,
  suggestMapping,
  toLonLat,
} from "@pmis/shared";
import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { AuditService } from "../../common/audit.service";
import { InjectDb, type Db } from "../../common/db.module";
import { isUuid } from "../../common/ids";
import type { RequestContext } from "../../common/request-context";
import { ProjectAccessService } from "../../projects/project-access.service";
import { designDerivedKey } from "../../storage/keys";
import { StorageService } from "../../storage/storage.service";
import { SpaceModelService } from "../model.service";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Regions listed to the person at most; the rest are matched by name only. */
const REGION_LIMIT = 500;

interface PlacementRow {
  id: string;
  fileId: string;
  versionId: string;
  transform: PlanTransform;
  clip: [number, number, number, number] | null;
  pattern: string;
}

function toPlacement(row: Record<string, unknown>): PlacementRow {
  return {
    id: String(row.id),
    fileId: String(row.file_id),
    versionId: String(row.version_id),
    transform: row.transform as PlanTransform,
    clip: (row.clip as PlacementRow["clip"]) ?? null,
    pattern: String(row.region_pattern ?? DEFAULT_REGION_PATTERN),
  };
}

/** Rounded to a hundredth of a unit, so picking the same room twice finds the same region. */
function manualKey(ring: number[]) {
  return `m${createHash("sha1").update(ring.map((v) => Math.round(v * 100)).join(",")).digest("hex").slice(0, 11)}`;
}

const offsetShift = (from: CadDrawing, to: CadDrawing): [number, number] => [from.offset[0] - to.offset[0], from.offset[1] - to.offset[1]];

/**
 * Model mapping of a placed plan (ADR 0039, plan slice 6): which layers hold rooms, which region becomes which location
 * node on each placed level, and the shapes that follow. Saving writes `dxf` node shapes with the placement as their
 * provenance: the footprint from the region through the placement and the shared frame, the base and height from the
 * level. Answering the building questions never touches them, and deleting the plan or its file deletes them.
 */
@Injectable()
export class SpaceMappingService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly model: SpaceModelService,
  ) {}

  /** The mapping screen's data: layers with their roles, the regions on room layers, and per level the nodes and the matches. */
  async view(ctx: RequestContext, projectId: string, placementId: string, roles?: Record<string, LayerRole>): Promise<MappingView> {
    const { placement, drawing, space } = await this.load(ctx, projectId, placementId);
    return this.build(ctx.tenantId, projectId, placement, drawing, space.regionTypes, roles);
  }

  /** Saves the roles and the region matches, and writes the shapes. */
  async save(ctx: RequestContext, projectId: string, placementId: string, input: MappingInput): Promise<MappingResult> {
    const { placement, drawing, space } = await this.load(ctx, projectId, placementId);
    const origin = await this.model.origin(ctx, projectId);
    if (!origin) throw new BadRequestException("This project has no place on the map yet: draw a footprint first");
    const manual = await this.manual(this.db, ctx.tenantId, placement.id);
    const known = new Set([...drawing.regions.map((r) => r.key), ...manual.map((m) => m.key)]);
    for (const r of input.regions) if (!known.has(r.regionKey)) throw new BadRequestException("A region is not in the drawing any more: open the mapping again");

    let result!: { written: number; skipped: MappingResult["skipped"] };
    await this.db.transaction(async (tx) => {
      const levels = await this.placedLevels(tx, ctx.tenantId, placementId);
      const levelIds = new Set(levels.map((l) => l.id));
      const candidates = await this.candidates(tx, ctx.tenantId, projectId, [...levelIds], space.regionTypes);
      for (const r of input.regions) {
        if (!levelIds.has(r.levelNodeId)) throw new BadRequestException("A region is mapped on a level that this plan is not placed on");
        if (r.nodeId && !candidates.get(r.levelNodeId)?.some((c) => c.id === r.nodeId)) throw new BadRequestException("A region is mapped to a location that is not on its level");
      }
      const nodes = input.regions.filter((r) => r.nodeId).map((r) => r.nodeId);
      if (new Set(nodes).size !== nodes.length) throw new BadRequestException("A location can take only one region");

      await tx.execute(sql`update model_placements set region_pattern = ${input.pattern}, updated_at = now() where id = ${placementId} and tenant_id = ${ctx.tenantId}`);
      await tx.execute(sql`delete from model_mappings where placement_id = ${placementId} and tenant_id = ${ctx.tenantId}`);
      for (const [layer, role] of Object.entries(input.layerRoles)) {
        await tx.execute(sql`insert into model_mappings (tenant_id, placement_id, kind, source_key, role) values (${ctx.tenantId}, ${placementId}, 'layer', ${layer}, ${role})`);
      }
      for (const r of input.regions) {
        await tx.execute(sql`insert into model_mappings (tenant_id, placement_id, kind, source_key, level_node_id, node_id) values (${ctx.tenantId}, ${placementId}, 'region', ${r.regionKey}, ${r.levelNodeId}, ${r.nodeId})`);
      }
      result = await this.apply(tx, ctx.tenantId, projectId, { ...placement, pattern: input.pattern }, drawing, origin);
      await this.audit.record(ctx, { action: "map_plan_regions", entityType: "design_file", entityId: placement.fileId, after: { placement: placementId, regions: nodes.length, written: result.written } }, tx);
    });
    return { ...(await this.build(ctx.tenantId, projectId, { ...placement, pattern: input.pattern }, drawing, space.regionTypes)), ...result };
  }

  /**
   * "Update to the newest version": moves the placement to the file's latest ready version whose drawing is prepared,
   * keeps it where it is on the ground, and applies the saved mapping again by region key. Rooms that are not in the new drawing are
   * listed in `removed`, and their shapes go; new rooms are listed unmatched by the mapping screen.
   */
  async update(ctx: RequestContext, projectId: string, placementId: string): Promise<MappingResult> {
    const { placement, drawing: old, space } = await this.load(ctx, projectId, placementId);
    const origin = await this.model.origin(ctx, projectId);
    if (!origin) throw new BadRequestException("This project has no place on the map yet");
    const next = (await this.db.execute(sql`
      select v.id from design_versions v join design_derivations d on d.version_id = v.id and d.tenant_id = v.tenant_id and d.status = 'ready'
      where v.file_id = ${placement.fileId} and v.tenant_id = ${ctx.tenantId} and v.ready and v.version > (select version from design_versions where id = ${placement.versionId} and tenant_id = ${ctx.tenantId})
      order by v.version desc limit 1
    `)).rows[0] as { id: string } | undefined;
    if (!next) throw new ConflictException("There is no newer version with a prepared drawing");
    const drawing = await this.drawing(ctx.tenantId, projectId, next.id);
    const shift = offsetShift(old, drawing);
    let result!: { written: number; skipped: MappingResult["skipped"] };
    let moved!: PlacementRow;
    await this.db.transaction(async (tx) => {
      // Locked and read again: `shift` holds only for the version it was worked out from, so a second update that waited
      // here must not move everything once more.
      const row = (await tx.execute(sql`
        select id, file_id, version_id, transform, clip, region_pattern from model_placements where id = ${placementId} and tenant_id = ${ctx.tenantId} for update
      `)).rows[0] as Record<string, unknown> | undefined;
      if (!row || String(row.version_id) !== placement.versionId) throw new ConflictException("This plan was changed by someone else just now: open it again");
      // Every version has its own drawing offset, so everything kept in drawing units moves by the difference.
      moved = await this.rebase(tx, ctx.tenantId, { ...toPlacement(row), versionId: next.id }, shift);
      result = await this.apply(tx, ctx.tenantId, projectId, moved, drawing, origin);
      await this.audit.record(ctx, { action: "update_plan_version", entityType: "design_file", entityId: placement.fileId, after: { placement: placementId, version: next.id } }, tx);
    });
    return { ...(await this.build(ctx.tenantId, projectId, moved, drawing, space.regionTypes)), ...result };
  }

  /** A room picked inside by hand: keeps its outline with the placement and returns the mapping screen's data. */
  async addRegion(ctx: RequestContext, projectId: string, placementId: string, input: ManualRegionInput): Promise<MappingView> {
    const { placement, drawing, space } = await this.load(ctx, projectId, placementId);
    const area = Math.abs(ringArea(input.ring));
    if (!(area > 0)) throw new BadRequestException("That outline has no area");
    const count = ((await this.db.execute(sql`select count(*)::int as n from plan_regions where placement_id = ${placementId} and tenant_id = ${ctx.tenantId}`)).rows[0] as { n: number }).n;
    const key = manualKey(input.ring);
    const have = (await this.db.execute(sql`select 1 from plan_regions where placement_id = ${placementId} and tenant_id = ${ctx.tenantId} and key = ${key}`)).rows.length > 0;
    if (!have && count >= MAX_MANUAL_REGIONS) throw new BadRequestException(`A plan can hold ${MAX_MANUAL_REGIONS} rooms picked by hand`);
    await this.db.execute(sql`
      insert into plan_regions (tenant_id, project_id, placement_id, key, ring, label, created_by)
      values (${ctx.tenantId}, ${projectId}, ${placementId}, ${key}, ${JSON.stringify(input.ring)}::jsonb, ${input.label?.trim() || null}, ${ctx.identityId})
      on conflict (placement_id, key) do update set label = excluded.label
    `);
    await this.audit.record(ctx, { action: "add_plan_region", entityType: "design_file", entityId: placement.fileId, after: { placement: placementId, region: key, label: input.label?.trim() || null } });
    return this.build(ctx.tenantId, projectId, placement, drawing, space.regionTypes);
  }

  /** Takes a picked room away, with its mapping and the shape it gave. */
  async removeRegion(ctx: RequestContext, projectId: string, placementId: string, key: string): Promise<MappingView> {
    const { placement, drawing, space } = await this.load(ctx, projectId, placementId);
    const origin = await this.model.origin(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const gone = await tx.execute(sql`delete from plan_regions where placement_id = ${placementId} and tenant_id = ${ctx.tenantId} and key = ${key} returning id`);
      if (!gone.rows.length) throw new NotFoundException("Region not found");
      await tx.execute(sql`delete from model_mappings where placement_id = ${placementId} and tenant_id = ${ctx.tenantId} and kind = 'region' and source_key = ${key}`);
      if (origin) await this.apply(tx, ctx.tenantId, projectId, placement, drawing, origin);
      await this.audit.record(ctx, { action: "remove_plan_region", entityType: "design_file", entityId: placement.fileId, before: { placement: placementId, region: key } }, tx);
    });
    return this.build(ctx.tenantId, projectId, placement, drawing, space.regionTypes);
  }

  // ---------- For the other ways a placement changes ----------

  /** How far a drawing coordinate of one version lies from the same spot in another, to add to what was kept from the first. */
  async versionShift(tenantId: string, projectId: string, fromVersionId: string, toVersionId: string): Promise<[number, number]> {
    if (fromVersionId === toVersionId) return [0, 0];
    return offsetShift(await this.drawing(tenantId, projectId, fromVersionId), await this.drawing(tenantId, projectId, toVersionId));
  }

  /** Moves the rooms picked by hand by `shift`. Their key comes from the outline, so it and the saved match move with it. */
  async shiftRegions(tx: Tx, tenantId: string, placementId: string, [dx, dy]: [number, number]) {
    if (!dx && !dy) return;
    for (const m of await this.manual(tx, tenantId, placementId)) {
      const ring = m.ring.map((v, i) => Math.round((v + (i % 2 ? dy : dx)) * 1000) / 1000);
      const key = manualKey(ring);
      await tx.execute(sql`update plan_regions set ring = ${JSON.stringify(ring)}::jsonb, key = ${key} where placement_id = ${placementId} and tenant_id = ${tenantId} and key = ${m.key}`);
      await tx.execute(sql`update model_mappings set source_key = ${key} where placement_id = ${placementId} and tenant_id = ${tenantId} and kind = 'region' and source_key = ${m.key}`);
    }
  }

  /** Writes the room shapes again after a placement changed, from the matches already saved. */
  async reapply(tx: Tx, ctx: RequestContext, projectId: string, placementId: string) {
    const row = (await tx.execute(sql`
      select id, file_id, version_id, transform, clip, region_pattern from model_placements where id = ${placementId} and tenant_id = ${ctx.tenantId} and project_id = ${projectId}
    `)).rows[0] as Record<string, unknown>;
    const mapped = await tx.execute(sql`select 1 from model_mappings where placement_id = ${placementId} and tenant_id = ${ctx.tenantId} and kind = 'region' limit 1`);
    const origin = await this.model.originIn(tx, ctx.tenantId, projectId);
    if (!mapped.rows.length || !origin) return;
    const placement = toPlacement(row);
    await this.apply(tx, ctx.tenantId, projectId, placement, await this.drawing(ctx.tenantId, projectId, placement.versionId), origin);
  }

  // ---------- Inside ----------

  /** Moves what the placement keeps in drawing units by `shift`, so it stays where it is on the ground. */
  private async rebase(tx: Tx, tenantId: string, placement: PlacementRow, shift: [number, number]): Promise<PlacementRow> {
    const [dx, dy] = shift;
    // The new drawing's (0, 0) is the old drawing's (-dx, -dy).
    const [east, north] = applyPlacement(placement.transform, -dx, -dy);
    const transform = { ...placement.transform, east, north };
    const c = placement.clip;
    const clip: PlacementRow["clip"] = c ? [c[0] + dx, c[1] + dy, c[2] + dx, c[3] + dy] : null;
    const refs = ((await tx.execute(sql`select "references" as refs from model_placements where id = ${placement.id} and tenant_id = ${tenantId}`)).rows[0] as { refs: { name: string; drawing: [number, number] }[] }).refs;
    const movedRefs = refs.map((r) => ({ ...r, drawing: [r.drawing[0] + dx, r.drawing[1] + dy] }));
    await tx.execute(sql`
      update model_placements set version_id = ${placement.versionId}, transform = ${JSON.stringify(transform)}::jsonb, clip = ${clip ? JSON.stringify(clip) : null}::jsonb,
        "references" = ${JSON.stringify(movedRefs)}::jsonb, updated_at = now()
      where id = ${placement.id} and tenant_id = ${tenantId}
    `);
    await this.shiftRegions(tx, tenantId, placement.id, shift);
    return { ...placement, transform, clip };
  }

  private async manual(db: Db | Tx, tenantId: string, placementId: string) {
    const r = await db.execute(sql`select key, ring, label from plan_regions where placement_id = ${placementId} and tenant_id = ${tenantId} order by created_at`);
    return (r.rows as { key: string; ring: number[]; label: string | null }[]).map((m) => ({ key: m.key, ring: m.ring, label: m.label }));
  }

  private async load(ctx: RequestContext, projectId: string, placementId: string) {
    const project = await this.access.get(ctx, projectId);
    if (!can(ctx.access, "design", "view")) throw new ForbiddenException("You cannot see design files");
    const space = getPack(project.vertical).space;
    if (space.kind !== "stack") throw new BadRequestException("Plans are placed on the levels of a building");
    if (!isUuid(placementId)) throw new NotFoundException("Placement not found");
    const row = (await this.db.execute(sql`
      select id, file_id, version_id, transform, clip, region_pattern from model_placements where id = ${placementId} and tenant_id = ${ctx.tenantId} and project_id = ${projectId}
    `)).rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new NotFoundException("Placement not found");
    const placement = toPlacement(row);
    return { placement, drawing: await this.drawing(ctx.tenantId, projectId, placement.versionId), space };
  }

  private async drawing(tenantId: string, projectId: string, versionId: string): Promise<CadDrawing> {
    const buf = await this.storage.get(designDerivedKey(tenantId, projectId, versionId, "drawing"));
    return JSON.parse(gunzipSync(buf).toString("utf8")) as CadDrawing;
  }

  private async placedLevels(db: Db | Tx, tenantId: string, placementId: string) {
    const r = await db.execute(sql`
      select l.id, l.name, l.code from model_placement_levels pl join location_nodes l on l.id = pl.level_node_id and l.tenant_id = pl.tenant_id
      where pl.placement_id = ${placementId} and pl.tenant_id = ${tenantId} order by l.sort, l.code
    `);
    return r.rows as { id: string; name: string; code: string }[];
  }

  /** The nodes of a region type at or under each level. */
  private async candidates(db: Db | Tx, tenantId: string, projectId: string, levelIds: string[], types: string[]) {
    const out = new Map<string, { id: string; name: string; code: string; nodeType: string }[]>();
    if (!levelIds.length || !types.length) return out;
    const r = await db.execute(sql`
      select l.id as level_id, n.id, n.name, n.code, n.node_type from location_nodes l
      join location_nodes n on n.tenant_id = l.tenant_id and n.project_id = l.project_id and n.path <@ l.path and n.id <> l.id
      where l.tenant_id = ${tenantId} and l.project_id = ${projectId} and l.id in (${sql.join(levelIds.map((i) => sql`${i}`), sql`, `)})
        and n.node_type in (${sql.join(types.map((t) => sql`${t}`), sql`, `)})
      order by n.sort, n.code
    `);
    for (const row of r.rows as { level_id: string; id: string; name: string; code: string; node_type: string }[]) {
      out.set(row.level_id, [...(out.get(row.level_id) ?? []), { id: row.id, name: row.name, code: row.code, nodeType: row.node_type }]);
    }
    return out;
  }

  private inClip(r: CadRegion, clip: PlacementRow["clip"]) {
    return !clip || (r.ring[0]! >= clip[0] && r.ring[0]! <= clip[2] && r.ring[1]! >= clip[1] && r.ring[1]! <= clip[3]);
  }

  private async build(tenantId: string, projectId: string, placement: PlacementRow, drawing: CadDrawing, regionTypes: string[], rolesOverride?: Record<string, LayerRole>): Promise<MappingView> {
    const saved = (await this.db.execute(sql`select kind, source_key, level_node_id, node_id, role from model_mappings where placement_id = ${placement.id} and tenant_id = ${tenantId}`)).rows as {
      kind: string;
      source_key: string;
      level_node_id: string | null;
      node_id: string | null;
      role: string | null;
    }[];
    const savedRoles = new Map(saved.filter((s) => s.kind === "layer").map((s) => [s.source_key, s.role as LayerRole]));
    // Roles the screen is trying out, before they are saved.
    for (const [k, v] of Object.entries(rolesOverride ?? {})) if (LAYER_ROLES.includes(v)) savedRoles.set(k, v);
    const inside = drawing.regions.filter((r) => this.inClip(r, placement.clip));
    const counts = drawing.layers.map(() => ({ regions: 0, labelled: 0 }));
    for (const r of inside) {
      counts[r.l]!.regions++;
      if (r.label) counts[r.l]!.labelled++;
    }
    const layers = drawing.layers
      .map((l, i) => ({
        name: l.name,
        color: l.color,
        regions: counts[i]!.regions,
        labelled: counts[i]!.labelled,
        // Without a saved choice, a layer whose outlines mostly carry a name is where the rooms are.
        role: (savedRoles.get(l.name) && LAYER_ROLES.includes(savedRoles.get(l.name)!) ? savedRoles.get(l.name)! : counts[i]!.labelled >= 3 ? "regions" : "reference") as LayerRole,
      }))
      .filter((l) => l.regions > 0)
      .sort((a, b) => b.labelled - a.labelled || b.regions - a.regions);
    const roomLayers = new Set(layers.filter((l) => l.role === "regions").map((l) => l.name));
    const mpu2 = placement.transform.metresPerUnit ** 2;
    const rooms = inside.filter((r) => roomLayers.has(drawing.layers[r.l]!.name));
    const listed: MappingRegion[] = rooms
      .map((r) => ({ key: r.key, label: r.label, layer: drawing.layers[r.l]!.name, areaM2: Math.round(r.area * mpu2 * 100) / 100 }))
      .sort((a, b) => b.areaM2 - a.areaM2)
      .slice(0, REGION_LIMIT);

    // Rooms picked by hand come first, whatever the layer roles say.
    const manual = await this.manual(this.db, tenantId, placement.id);
    const picked: MappingRegion[] = manual.map((m) => ({ key: m.key, label: m.label, layer: "Picked by hand", manual: true, ring: m.ring, areaM2: Math.round(Math.abs(ringArea(m.ring)) * mpu2 * 100) / 100 }));
    listed.unshift(...picked);
    const levels = await this.placedLevels(this.db, tenantId, placement.id);
    const cands = await this.candidates(this.db, tenantId, projectId, levels.map((l) => l.id), regionTypes);
    const mappedOf = (levelId: string) => Object.fromEntries(saved.filter((s) => s.kind === "region" && s.level_node_id === levelId).map((s) => [s.source_key, s.node_id]));
    const view: MappingLevel[] = levels.map((l) => {
      const mapped = mappedOf(l.id);
      const open = listed.filter((r) => !(r.key in mapped));
      const taken = new Set(Object.values(mapped).filter(Boolean) as string[]);
      const suggested = suggestMapping(open, (cands.get(l.id) ?? []).filter((c) => !taken.has(c.id)), placement.pattern, l);
      return { id: l.id, name: l.name, code: l.code, candidates: cands.get(l.id) ?? [], mapped, suggested: Object.fromEntries(suggested) };
    });
    const known = new Set([...drawing.regions.map((r) => r.key), ...manual.map((m) => m.key)]);
    const names = new Map((await this.db.execute(sql`select id, name from location_nodes where tenant_id = ${tenantId} and project_id = ${projectId}`)).rows.map((r) => [String((r as Record<string, unknown>).id), String((r as Record<string, unknown>).name)]));
    const levelName = new Map(levels.map((l) => [l.id, l.name]));
    return {
      placementId: placement.id,
      pattern: placement.pattern,
      layers,
      regions: listed,
      regionTotal: rooms.length + picked.length,
      regionLimit: REGION_LIMIT,
      levels: view,
      removed: saved
        .filter((s) => s.kind === "region" && s.level_node_id && !known.has(s.source_key))
        .map((s) => ({ levelNodeId: s.level_node_id!, levelName: levelName.get(s.level_node_id!) ?? "", regionKey: s.source_key, nodeName: s.node_id ? (names.get(s.node_id) ?? null) : null })),
    };
  }

  /** Rewrites the `dxf` shapes of the placement from its saved region mappings. */
  private async apply(tx: Tx, tenantId: string, projectId: string, placement: PlacementRow, drawing: CadDrawing, origin: { lon: number; lat: number }) {
    const regions = new Map<string, { ring: number[] }>([...drawing.regions.map((r) => [r.key, r] as const), ...(await this.manual(tx, tenantId, placement.id)).map((m) => [m.key, m] as const)]);
    await tx.execute(sql`delete from node_shapes where placement_id = ${placement.id} and tenant_id = ${tenantId}`);
    // A match on a level the plan has since left is kept, but gives no shape.
    const rows = (await tx.execute(sql`
      select m.source_key, m.level_node_id, m.node_id from model_mappings m
      join model_placement_levels pl on pl.placement_id = m.placement_id and pl.level_node_id = m.level_node_id and pl.tenant_id = m.tenant_id
      where m.placement_id = ${placement.id} and m.tenant_id = ${tenantId} and m.kind = 'region' and m.node_id is not null
    `)).rows as {
      source_key: string;
      level_node_id: string;
      node_id: string;
    }[];
    const levelShapes = new Map(
      ((await tx.execute(sql`select node_id, base_elevation_m::float8 as base, height_m::float8 as height from node_shapes where tenant_id = ${tenantId} and project_id = ${projectId}`)).rows as { node_id: string; base: number | null; height: number | null }[]).map((r) => [r.node_id, r]),
    );
    const names = new Map((await tx.execute(sql`select id, name from location_nodes where tenant_id = ${tenantId} and project_id = ${projectId}`)).rows.map((r) => [String((r as Record<string, unknown>).id), String((r as Record<string, unknown>).name)]));
    const skipped: MappingResult["skipped"] = [];
    let written = 0;
    const withShapes = new Set<string>();
    for (const m of rows) {
      const region = regions.get(m.source_key);
      const level = levelShapes.get(m.level_node_id);
      const name = names.get(m.node_id) ?? "";
      if (!region) continue;
      if (level?.base == null || level.height == null) {
        skipped.push({ regionKey: m.source_key, nodeName: name, reason: "The level has no height yet" });
        continue;
      }
      const ring: [number, number][] = [];
      for (let i = 0; i + 1 < region.ring.length; i += 2) {
        const [e, n] = applyPlacement(placement.transform, region.ring[i]!, region.ring[i + 1]!);
        ring.push(toLonLat(origin, [e, n]));
      }
      if (ring.length < 3) continue;
      ring.push(ring[0]!);
      const geojson = JSON.stringify({ type: "Polygon", coordinates: [ring] });
      const done = await tx.execute(sql`
        insert into node_shapes (tenant_id, project_id, node_id, source, footprint, base_elevation_m, height_m, placement_id)
        select ${tenantId}, ${projectId}, ${m.node_id}, 'dxf', g, ${level.base}, ${level.height}, ${placement.id}
        from (select ST_SetSRID(ST_GeomFromGeoJSON(${geojson}), 4326) as g) x where ST_IsValid(g)
        on conflict (node_id) do nothing returning id
      `);
      if (done.rows.length) {
        written++;
        withShapes.add(m.level_node_id);
      } else {
        const exists = (await tx.execute(sql`select source from node_shapes where node_id = ${m.node_id} and tenant_id = ${tenantId}`)).rows[0] as { source: string } | undefined;
        skipped.push({ regionKey: m.source_key, nodeName: name, reason: exists ? "Another plan or the building questions already shape this location" : "The outline crosses itself" });
      }
    }
    await tx.execute(sql`update model_placement_levels set provides_regions = false where placement_id = ${placement.id} and tenant_id = ${tenantId}`);
    try {
      for (const level of withShapes) await tx.execute(sql`update model_placement_levels set provides_regions = true where placement_id = ${placement.id} and level_node_id = ${level} and tenant_id = ${tenantId}`);
    } catch (e) {
      const pg = (e as { code?: string; cause?: { code?: string } }).cause ?? (e as { code?: string });
      if (pg.code === "23505") throw new ConflictException("A level already gets its regions from another plan. Take that plan off the level first.");
      throw e;
    }
    return { written, skipped };
  }
}
