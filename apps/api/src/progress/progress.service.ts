import { percentOf } from "../common/percent";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { type CostCurve, formatChainage, getPack, inSentence, type ProgressInput, type ProgressSource, type RangeAction, type Side, stagesFor } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { progressEntries } from "../db/schema";
import { GapsService } from "../gaps/gaps.service";
import { MediaService } from "../media/media.service";
import { latestAiEstimates } from "../observations/ai-estimate";
import { ProjectAccessService } from "../projects/project-access.service";
import { projectLabels } from "../common/labels";
import { projectAlignment } from "../spatial/project-alignment";
import { plannedFractionAt, plannedValueByMonth } from "../schedule/cost-loading";
import { allocationCoverage, chainageClashes, type ChainageRange, coverageOf, coveredLength, type PlacedWork, type RangeEntry, sharesSide } from "./chainage";
import { toRangeEntry, workDoneBy } from "./as-of";
import { loadActiveBaselinePlan, plannedValueByAllocation, rollUpProgress } from "./node-progress";

const EPS = 1e-6;
const FUTURE_WORK_DATE = "Work date cannot be in the future";
const q4 = (n: number) => (Math.round(n * 10_000) / 10_000).toFixed(4);
const pct = percentOf;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** The per-allocation part of a new entry; date, source and author are shared by the whole update. */
type EntryPart = Pick<typeof progressEntries.$inferInsert, "allocationId" | "quantity" | "stage" | "fromChainage" | "toChainage" | "side" | "removesRange">;
type EntryRow = typeof progressEntries.$inferSelect;

/** An allocation locked for a progress update, with what is done on it so far. */
interface LockedAllocation {
  id: string;
  quantity: number;
  fromChainage: number | null;
  toChainage: number | null;
  side: Side | null;
  itemCode: string;
  category: string | null;
  unit: string | null;
  locationName: string;
  done: number;
}

/**
 * Linear work reported or corrected over a chainage range for one BOQ item and layer (domain model 8.2).
 * "add" covers the stretch, "remove" takes it out of the covered work again (a range correction, needs a note).
 */
export interface RangeChange {
  action: RangeAction;
  boqItemId: string;
  layer: string | null;
  fromChainage: number;
  toChainage: number;
  side: Side;
  workDate: string;
  source: ProgressSource;
  note: string | null;
  /** The accepted AI observation behind the change, for source ai_accepted. */
  observationId?: string | null;
  /** Limits the change to the work at this location and below it. */
  locationNodeId?: string;
  /** Limits the change to this allocation of the item, for an observation of one allocation. */
  allocationId?: string;
}

/** "add" or "remove" for a range entry, null for an entry without a range. */
const rangeAction = (e: { fromChainage: string | null; removesRange: boolean }): RangeAction | null => (e.fromChainage === null ? null : e.removesRange ? "remove" : "add");
const entryOut = (c: EntryRow) => ({ id: c.id, allocationId: c.allocationId, quantity: c.quantity, stage: c.stage, fromChainage: c.fromChainage, toChainage: c.toChainage, side: c.side, action: rangeAction(c) });

/** The chainage range of a location row; no side means both. */
const rangeOf = (r: Record<string, unknown>): ChainageRange => ({ from: Number(r.from_chainage), to: Number(r.to_chainage), side: (r.side as Side | null) ?? "both" });

/**
 * Progress (domain model 12): append-only entries, roll-up up the location tree, and the physical S-curve.
 * Current progress is always the sum of entries; nothing here updates an entry.
 */
@Injectable()
export class ProgressService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly media: MediaService,
    private readonly gaps: GapsService,
  ) {}

  /**
   * Records a site update. A hard stop (ADR 0026): refused while a BOQ item the update touches lacks a quantity or a
   * unit; gaps on other items never stop it.
   */
  async record(ctx: RequestContext, projectId: string, input: ProgressInput) {
    const project = await this.access.get(ctx, projectId);
    if (input.workDate > todayIn(project.timezone)) throw new BadRequestException(FUTURE_WORK_DATE);
    await this.gaps.require(ctx, projectId, "progress_record", { boqItemIds: await this.itemsTouched(ctx, projectId, input) });
    const source: ProgressSource = ctx.source === "adapter" ? "import" : "manual";
    const base = { tenantId: ctx.tenantId, projectId, workDate: input.workDate, source, note: input.note || null, createdBy: ctx.identityId };

    return this.db.transaction(async (tx) => {
      let created: EntryRow[];
      if (input.mode === "range") {
        if (input.locationNodeId) await this.refusePastLocation(tx, ctx, projectId, input.locationNodeId, input.fromChainage, input.toChainage);
        created = await this.applyRangeChange(tx, ctx, projectId, { ...input, layer: input.layer ?? null, source, note: base.note });
        if (!created.length) throw new ConflictException(input.action === "remove" ? "Nothing is reported as done over this range" : "This range is already reported as done");
      } else {
        const rows = await this.allocationEntries(tx, ctx, projectId, project.vertical, input);
        created = rows.length ? await tx.insert(progressEntries).values(rows.map((r) => ({ ...base, ...r }))).returning() : [];
      }
      const action = input.mode === "range" ? { action: input.action } : {};
      await this.audit.record(ctx, { action: "record_progress", entityType: "progress_entry", entityId: projectId, after: { mode: input.mode, ...action, workDate: input.workDate, entries: created.map((c) => c.id) } }, tx);
      return { entries: created.map(entryOut) };
    });
  }

  /**
   * A range entered by hand against a chosen location stays inside its chainage: what goes past it would be left out
   * without a word. A location without chainage of its own takes any range.
   */
  private async refusePastLocation(tx: Tx, ctx: RequestContext, projectId: string, nodeId: string, from: number, to: number) {
    if (!isUuid(nodeId)) return;
    const res = await tx.execute(sql`select name, from_chainage, to_chainage from location_nodes where id = ${nodeId} and project_id = ${projectId} and tenant_id = ${ctx.tenantId}`);
    const n = res.rows[0] as { name: string; from_chainage: string | null; to_chainage: string | null } | undefined;
    if (!n || n.from_chainage === null || n.to_chainage === null || Number(n.to_chainage) <= Number(n.from_chainage)) return;
    if (from < Number(n.from_chainage) - EPS || to > Number(n.to_chainage) + EPS) {
      throw new BadRequestException(`The range goes past ${n.name} (${formatChainage(Number(n.from_chainage))} to ${formatChainage(Number(n.to_chainage))}). Change the range or choose another location.`);
    }
  }

  /** The BOQ items a site update touches: the items of its allocations, or the item of its range. */
  private async itemsTouched(ctx: RequestContext, projectId: string, input: ProgressInput): Promise<string[]> {
    if (input.mode === "range") return [input.boqItemId];
    return this.boqItemsOf(ctx, projectId, input.entries.map((e) => e.allocationId));
  }

  /** The BOQ items of these allocations of the project (unknown ids are left out). */
  async boqItemsOf(ctx: RequestContext, projectId: string, allocationIds: string[]): Promise<string[]> {
    if (!allocationIds.length) return [];
    const res = await this.db.execute(sql`
      select distinct boq_item_id from allocations
      where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and id in (${idList([...new Set(allocationIds)])})
    `);
    return (res.rows as { boq_item_id: string }[]).map((r) => r.boq_item_id);
  }

  /** Quantity done or stage reached per allocation. Cumulative progress must stay between zero and the allocated quantity. */
  private async allocationEntries(tx: Tx, ctx: RequestContext, projectId: string, vertical: string, input: Extract<ProgressInput, { mode: "allocations" }>) {
    const ids = [...new Set(input.entries.map((e) => e.allocationId))];
    if (ids.length !== input.entries.length) throw new BadRequestException("Each allocation can appear only once per update");
    const allocs = await this.lockAllocations(tx, ctx, projectId, sql`a.id in (${idList(ids)})`);
    if (allocs.length !== ids.length) throw new NotFoundException("Some allocations were not found in this project");
    const byId = new Map(allocs.map((a) => [a.id, a]));
    const pack = getPack(vertical);
    const out: EntryPart[] = [];
    for (const e of input.entries) {
      const a = byId.get(e.allocationId)!;
      const what = `${a.itemCode} at ${a.locationName}`;
      let delta: number;
      let stage: string | null = null;
      if ("stage" in e) {
        const stages = stagesFor(pack, a.category);
        const idx = stages.findIndex((s) => s.key === e.stage);
        if (idx < 0) throw new BadRequestException(`Stage "${e.stage}" is not in the stage list of ${what}`);
        const reached = stages.slice(0, idx + 1).reduce((s, x) => s + x.weight, 0);
        delta = Math.min(1, reached) * a.quantity - a.done;
        if (delta <= EPS) throw new ConflictException(`${what} is already at or past this stage`);
        stage = e.stage;
      } else {
        delta = e.quantity;
        if (delta < 0 && !input.note) throw new BadRequestException("A correction (negative quantity) needs a note with the reason");
        if (a.done + delta > a.quantity + EPS) throw new ConflictException(`${what}: only ${q4(Math.max(0, a.quantity - a.done)).replace(/\.?0+$/, "")} ${a.unit ?? ""} is left to report`.trim());
        if (a.done + delta < -EPS) throw new ConflictException(`${what}: a correction cannot take progress below zero`);
      }
      out.push({ allocationId: a.id, quantity: q4(delta), stage, fromChainage: null, toChainage: null, side: null, removesRange: false });
    }
    return out;
  }

  /**
   * Adds or removes coverage over a chainage range (domain model 8.2) and records one entry per allocation whose
   * coverage changes. The range is clipped to each allocation of the item (and layer) it crosses; coverage is the
   * additions minus the removals recorded so far, so a stretch already covered is not counted again and a stretch
   * not covered cannot be removed. Each entry's quantity is the share of the allocation that the change in covered
   * length represents, kept between zero and the allocated quantity.
   * Chainage may start again in another part of the project, so a change that reaches two places with the same
   * chainage is refused until its location says which one is meant.
   * Returns the new entries; empty when coverage does not change. Runs in the caller's transaction, so manual
   * updates and accepted AI observations (source ai_accepted with observationId) share one path.
   */
  async applyRangeChange(tx: Tx, ctx: RequestContext, projectId: string, change: RangeChange): Promise<EntryRow[]> {
    if (!(change.toChainage > change.fromChainage)) throw new BadRequestException("End chainage must be greater than start chainage");
    if (change.action === "remove" && !change.note) throw new BadRequestException("A range correction needs a note with the reason");
    await this.refuseFutureWorkDate(tx, ctx, projectId, change.workDate);
    const within = change.locationNodeId ? await this.locationPath(tx, ctx, projectId, change.locationNodeId) : null;
    const allocs = await this.lockAllocations(
      tx,
      ctx,
      projectId,
      sql`a.boq_item_id = ${change.boqItemId} and a.layer is not distinct from ${change.layer}
          and a.to_chainage > a.from_chainage and a.from_chainage < ${change.toChainage} and a.to_chainage > ${change.fromChainage}
          ${within ? sql`and n.path <@ ${within}::ltree` : sql``}
          ${change.allocationId ? sql`and a.id = ${change.allocationId}` : sql``}`,
    );
    if (!allocs.length) throw new BadRequestException("Nothing of this item is assigned over that chainage range");
    // Work on the other side only is not changed, so it cannot make the range mean two places.
    await this.refuseSharedChainage(tx, ctx, projectId, allocs.filter((a) => sharesSide(a.side, change.side)));
    const recorded = await rangeEntriesByAllocation(tx, ctx.tenantId, sql`allocation_id in (${idList(allocs.map((a) => a.id))})`);
    const removes = change.action === "remove";
    const out: EntryPart[] = [];
    for (const a of allocs) {
      const from = Math.max(change.fromChainage, a.fromChainage!);
      const to = Math.min(change.toChainage, a.toChainage!);
      const side = a.side;
      const before = recorded.get(a.id) ?? [];
      /** Covered length gained (positive) or lost (negative) by this change. */
      const coveredDelta = coveredLength(coverageOf([...before, { from, to, side: change.side, removes }]), side) - coveredLength(coverageOf(before), side);
      if (removes ? coveredDelta >= -EPS : coveredDelta <= EPS) continue;
      const shareOfQuantity = (Math.abs(coveredDelta) / (a.toChainage! - a.fromChainage!)) * a.quantity;
      // Coverage changes even when the quantity is already at zero or at the allocated quantity, so the entry can be zero.
      const delta = removes ? -Math.min(shareOfQuantity, Math.max(0, a.done)) : Math.min(shareOfQuantity, Math.max(0, a.quantity - a.done));
      out.push({ allocationId: a.id, quantity: q4(delta), stage: null, fromChainage: String(from), toChainage: String(to), side: change.side, removesRange: removes });
    }
    if (!out.length) return [];
    const base = { tenantId: ctx.tenantId, projectId, workDate: change.workDate, source: change.source, note: change.note, observationId: change.observationId ?? null, createdBy: ctx.identityId };
    return tx
      .insert(progressEntries)
      .values(out.map((r) => ({ ...base, ...r })))
      .returning();
  }

  /**
   * Accepting an AI observation (domain model 22.3): one entry with source ai_accepted that brings the allocation's
   * cumulative progress to the AI estimate. The estimate may be below what the site reported, so the entry can be
   * a correction. Returns null when progress already matches the estimate.
   */
  async recordAiAccepted(tx: Tx, ctx: RequestContext, projectId: string, input: { allocationId: string; percent: number; workDate: string; observationId: string; note: string }) {
    await this.refuseFutureWorkDate(tx, ctx, projectId, input.workDate);
    const [a] = await this.lockAllocations(tx, ctx, projectId, sql`a.id = ${input.allocationId}`);
    if (!a) throw new NotFoundException("The observed work is no longer in this project");
    const delta = (Math.min(100, Math.max(0, input.percent)) / 100) * a.quantity - a.done;
    if (Math.abs(delta) <= EPS) return null;
    const [entry] = await tx
      .insert(progressEntries)
      .values({
        tenantId: ctx.tenantId,
        projectId,
        allocationId: a.id,
        quantity: q4(delta),
        workDate: input.workDate,
        source: "ai_accepted",
        observationId: input.observationId,
        note: input.note,
        createdBy: ctx.identityId,
      })
      .returning();
    return entry!;
  }

  /**
   * Work is recorded on a day that has started at the site: every path that writes progress entries refuses a date of
   * work after today in the project's timezone, so progress as of today always equals progress without a date.
   */
  private async refuseFutureWorkDate(tx: Tx, ctx: RequestContext, projectId: string, workDate: string) {
    const res = await tx.execute(sql`select timezone from projects where id = ${projectId} and tenant_id = ${ctx.tenantId}`);
    const project = res.rows[0] as { timezone: string } | undefined;
    if (!project) throw new NotFoundException("Project not found");
    if (workDate > todayIn(project.timezone)) throw new BadRequestException(FUTURE_WORK_DATE);
  }

  /** The tree path of a location of the project. */
  private async locationPath(tx: Tx, ctx: RequestContext, projectId: string, id: string): Promise<string> {
    const res = await tx.execute(sql`select path::text as path from location_nodes where id = ${id} and project_id = ${projectId} and tenant_id = ${ctx.tenantId}`);
    const node = res.rows[0] as { path: string } | undefined;
    if (!node) throw new NotFoundException("Location not found");
    return node.path;
  }

  /** Refuses a range that lies at two places with the same chainage: recording it would count the work at both. */
  private async refuseSharedChainage(tx: Tx, ctx: RequestContext, projectId: string, allocs: LockedAllocation[]) {
    if (allocs.length < 2) return;
    const res = await tx.execute(sql`
      select a.id as allocation_id, p.id, p.name, p.from_chainage, p.to_chainage, p.side
      from allocations a
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      join location_nodes p on p.project_id = n.project_id and p.tenant_id = n.tenant_id and p.path @> n.path
      where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and a.id in (${idList(allocs.map((a) => a.id))})
      order by a.id, nlevel(p.path)
    `);
    const rows = res.rows as Record<string, unknown>[];
    const hasRange = (r: Record<string, unknown>) => r.from_chainage !== null && r.to_chainage !== null;
    const below = await this.chainageBelow(tx, ctx, projectId, [...new Set(rows.filter((r) => !hasRange(r)).map((r) => String(r.id)))]);
    const branches = new Map<string, PlacedWork["branch"]>();
    for (const r of rows) {
      const key = String(r.allocation_id);
      const id = String(r.id);
      const node = { id, name: String(r.name), ground: hasRange(r) ? [rangeOf(r)] : (below.get(id) ?? []) };
      branches.set(key, [...(branches.get(key) ?? []), node]);
    }
    const places = chainageClashes(allocs.map((a) => ({ from: a.fromChainage!, to: a.toChainage!, side: a.side ?? "both", branch: branches.get(a.id) ?? [] })));
    if (!places.length) return;
    const { label } = await projectLabels(tx, ctx.tenantId, projectId);
    throw new ConflictException(`This ${inSentence(label("chainage", "one"))} range is at more than one ${inSentence(label("location", "one"))}: ${places.join(", ")}. Choose the ${inSentence(label("location", "one"))} it was done at.`);
  }

  /** The chainage used by all locations below each of these, merged, for locations without a chainage of their own. */
  private async chainageBelow(tx: Tx, ctx: RequestContext, projectId: string, ids: string[]): Promise<Map<string, ChainageRange[]>> {
    if (!ids.length) return new Map();
    const res = await tx.execute(sql`
      select p.id, d.from_chainage, d.to_chainage, d.side
      from location_nodes p
      join location_nodes d on d.project_id = p.project_id and d.tenant_id = p.tenant_id and d.path <@ p.path and d.to_chainage > d.from_chainage
      where p.project_id = ${projectId} and p.tenant_id = ${ctx.tenantId} and p.id in (${idList(ids)})
    `);
    const ranges = new Map<string, RangeEntry[]>();
    for (const r of res.rows as Record<string, unknown>[]) {
      const id = String(r.id);
      const list = ranges.get(id) ?? [];
      list.push({ ...rangeOf(r), removes: false });
      ranges.set(id, list);
    }
    return new Map([...ranges].map(([id, list]) => [id, coverageOf(list)]));
  }

  /** Coverage per allocation (domain model 8.2): its range entries applied in the order they were recorded. */
  async coverageByAllocation(ctx: RequestContext, allocationIds: string[]): Promise<Map<string, ChainageRange[]>> {
    if (!allocationIds.length) return new Map();
    const entries = await rangeEntriesByAllocation(this.db, ctx.tenantId, sql`allocation_id in (${idList([...new Set(allocationIds)])})`);
    return new Map([...entries].map(([id, e]) => [id, coverageOf(e)]));
  }

  private async lockAllocations(tx: Tx, ctx: RequestContext, projectId: string, where: ReturnType<typeof sql>): Promise<LockedAllocation[]> {
    const res = await tx.execute(sql`
      select a.id, a.quantity, a.from_chainage, a.to_chainage, a.side, b.code as item_code, b.category, b.unit,
             concat_ws(' · ', (select pn.name from location_nodes pn where pn.id = n.parent_id and pn.tenant_id = n.tenant_id), n.name) as location_name,
             coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done
      from allocations a join boq_items b on b.id = a.boq_item_id join location_nodes n on n.id = a.location_node_id
      where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and ${where}
      order by a.from_chainage nulls first, a.id
      for update of a
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      quantity: Number(r.quantity),
      fromChainage: r.from_chainage === null ? null : Number(r.from_chainage),
      toChainage: r.to_chainage === null ? null : Number(r.to_chainage),
      side: (r.side as Side) ?? null,
      itemCode: String(r.item_code),
      category: (r.category as string) ?? null,
      unit: (r.unit as string) ?? null,
      locationName: String(r.location_name),
      done: Number(r.done),
    }));
  }

  /** Latest entries, newest first, optionally for one location subtree or allocation. */
  async list(ctx: RequestContext, projectId: string, filter: { locationNodeId?: string; allocationId?: string; limit?: number }) {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select pe.id, pe.allocation_id, pe.quantity, pe.stage, pe.from_chainage, pe.to_chainage, pe.side, pe.removes_range, pe.work_date, pe.source, pe.note, pe.observation_id, pe.created_at,
             i.name as author, b.code as item_code, b.name as item_name, b.unit, n.id as location_id, n.name as location_name, n.code as location_code, a.layer,
             (select pn.name from location_nodes pn where pn.id = n.parent_id and pn.tenant_id = n.tenant_id) as location_parent
      from progress_entries pe
      join allocations a on a.id = pe.allocation_id
      join boq_items b on b.id = a.boq_item_id
      join location_nodes n on n.id = a.location_node_id
      left join identities i on i.id = pe.created_by
      where pe.project_id = ${projectId} and pe.tenant_id = ${ctx.tenantId}
        ${filter.allocationId ? sql`and pe.allocation_id = ${filter.allocationId}` : sql``}
        ${filter.locationNodeId ? sql`and n.path <@ (select path from location_nodes where id = ${filter.locationNodeId} and project_id = ${projectId} and tenant_id = ${ctx.tenantId})` : sql``}
      order by pe.work_date desc, pe.created_at desc
      limit ${Math.min(Math.max(filter.limit ?? 50, 1), 500)}
    `);
    const rows = res.rows as Record<string, unknown>[];
    const photos = await this.media.forEntities(ctx, "progress_entry", rows.map((r) => String(r.id)));
    return rows.map((r) => ({
      id: String(r.id),
      allocationId: String(r.allocation_id),
      quantity: String(r.quantity),
      stage: (r.stage as string) ?? null,
      fromChainage: (r.from_chainage as string) ?? null,
      toChainage: (r.to_chainage as string) ?? null,
      side: (r.side as string) ?? null,
      action: rangeAction({ fromChainage: (r.from_chainage as string) ?? null, removesRange: Boolean(r.removes_range) }),
      layer: (r.layer as string) ?? null,
      workDate: String(r.work_date),
      source: String(r.source),
      note: (r.note as string) ?? null,
      /** The accepted AI observation behind an entry with source ai_accepted. */
      observationId: (r.observation_id as string) ?? null,
      createdAt: new Date(r.created_at as string).toISOString(),
      author: (r.author as string) ?? null,
      locationParent: (r.location_parent as string) ?? null,
      itemCode: String(r.item_code),
      itemName: String(r.item_name),
      unit: (r.unit as string) ?? null,
      locationId: String(r.location_id),
      locationName: String(r.location_name),
      locationCode: String(r.location_code),
      photos: photos.get(String(r.id)) ?? [],
    }));
  }

  /**
   * Every location with value-weighted planned and achieved percent (domain model 8.4). With a date, both are as of
   * that date (achieved counts entries with a date of work on or before it); AI figures are always the latest.
   */
  async locations(ctx: RequestContext, projectId: string, asOfDate?: string) {
    const project = await this.access.get(ctx, projectId);
    const asOf = asOfDate ?? todayIn(project.timezone);
    const [nodes, allocs, plan, ai] = await Promise.all([
      this.db.execute(sql`
        select id, parent_id, node_type, code, name, nlevel(path) - 1 as depth, sort, from_chainage, to_chainage
        from location_nodes where project_id = ${projectId} and tenant_id = ${ctx.tenantId}
        order by from_chainage nulls first, sort, code
      `),
      this.db.execute(sql`
        select a.id, a.location_node_id, a.quantity * coalesce(b.rate, 0) as value,
               least(coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id ${workDoneBy(asOfDate)}), 0), a.quantity) * coalesce(b.rate, 0) as achieved
        from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
      `),
      loadActiveBaselinePlan(this.db, ctx.tenantId, projectId),
      latestAiEstimates(this.db, ctx.tenantId, projectId),
    ]);
    const nodeRows = nodes.rows as Record<string, unknown>[];
    const totals = rollUpProgress(
      nodeRows.map((n) => ({ id: String(n.id), parentId: (n.parent_id as string) ?? null })),
      (allocs.rows as Record<string, unknown>[]).map((a) => ({ id: String(a.id), locationNodeId: String(a.location_node_id), value: Number(a.value), achieved: Number(a.achieved) })),
      plannedValueByAllocation(plan, asOf),
      ai,
    );
    return {
      asOf,
      basis: "value" as const,
      /** False until a baseline with linked value exists; planned percents are null then. */
      hasPlan: plan.length > 0,
      locations: nodeRows.map((n) => {
        const t = totals.get(String(n.id))!;
        return {
          id: String(n.id),
          parentId: (n.parent_id as string) ?? null,
          nodeType: String(n.node_type),
          code: String(n.code),
          name: String(n.name),
          depth: Number(n.depth),
          sort: Number(n.sort),
          fromChainage: (n.from_chainage as string) ?? null,
          toChainage: (n.to_chainage as string) ?? null,
          value: t.value.toFixed(2),
          achievedValue: t.achieved.toFixed(2),
          plannedValue: t.planned.toFixed(2),
          percent: t.percent,
          plannedPercent: plan.length ? t.plannedPercent : null,
          /** Reported vs AI estimate over the work with an AI estimate; null when the AI has seen nothing here. */
          ai: t.ai ? { value: t.ai.value.toFixed(2), percent: t.ai.percent, reportedPercent: t.ai.reportedPercent, variance: t.ai.variance } : null,
        };
      }),
    };
  }

  /**
   * Physical S-curve by month: planned value from the cost-loaded active baseline, achieved value from progress entries.
   * Both percents use one basis, the allocated value, so the lines compare honestly. Work not linked to the baseline
   * is unplanned, so the planned line then ends below 100% (reported as unplannedValue).
   * An earlier baseline can be read instead of the active one, to compare plans; each keeps the curves it was frozen with.
   */
  async curve(ctx: RequestContext, projectId: string, asOfDate?: string, baselineId?: string) {
    const project = await this.access.get(ctx, projectId);
    const asOf = asOfDate ?? todayIn(project.timezone);
    const which = baselineId ? sql`b.id = ${baselineId}` : sql`b.active`;
    const [baseline, acts, achievedRows, totals] = await Promise.all([
      this.db.execute(sql`select b.id, b.name, b.frozen_at from baselines b where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and ${which} limit 1`),
      this.db.execute(sql`
        select ba.planned_start, ba.planned_finish, bal.cost_curve, sum(bal.planned_value) as planned_value
        from baseline_allocations bal
        join baselines b on b.id = bal.baseline_id
        join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id
        where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and ${which} and bal.planned_value > 0
          and ba.planned_start is not null and ba.planned_finish is not null
        group by ba.activity_id, ba.planned_start, ba.planned_finish, bal.cost_curve
      `),
      this.db.execute(sql`
        select to_char(pe.work_date, 'YYYY-MM') as month, sum(pe.quantity * coalesce(b.rate, 0)) as value
        from progress_entries pe join allocations a on a.id = pe.allocation_id join boq_items b on b.id = a.boq_item_id
        where pe.project_id = ${projectId} and pe.tenant_id = ${ctx.tenantId} ${workDoneBy(asOf)}
        group by 1
      `),
      this.db.execute(sql`select coalesce(sum(a.quantity * coalesce(b.rate, 0)), 0) as allocated from allocations a join boq_items b on b.id = a.boq_item_id where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}`),
    ]);
    if (baselineId && !baseline.rows.length) throw new NotFoundException("Baseline not found");
    const planned = plannedValueByMonth(
      (acts.rows as Record<string, unknown>[]).map((r) => ({ start: String(r.planned_start), finish: String(r.planned_finish), value: Number(r.planned_value), curve: r.cost_curve as CostCurve })),
    );
    const achieved = new Map((achievedRows.rows as Record<string, unknown>[]).map((r) => [String(r.month), Number(r.value)]));
    const totalPlanned = [...planned.values()].reduce((a, b) => a + b, 0);
    const totalAllocated = Number(totals.rows[0]?.allocated ?? 0);
    const current = asOf.slice(0, 7);
    const keys = [...planned.keys(), ...achieved.keys()].sort();
    const months: { month: string; planned: string; plannedCum: string; plannedPercent: number | null; achieved: string | null; achievedCum: string | null; achievedPercent: number | null }[] = [];
    if (keys.length) {
      const last = [keys.at(-1)!, current].sort().at(-1)!;
      let pCum = 0;
      let aCum = 0;
      for (let m = keys[0]!; m <= last; m = nextMonth(m)) {
        const p = planned.get(m) ?? 0;
        const a = achieved.get(m) ?? 0;
        pCum += p;
        aCum += a;
        const past = m <= current;
        months.push({
          month: m,
          planned: p.toFixed(2),
          plannedCum: pCum.toFixed(2),
          plannedPercent: pct(pCum, totalAllocated),
          achieved: past ? a.toFixed(2) : null,
          achievedCum: past ? aCum.toFixed(2) : null,
          achievedPercent: past ? pct(aCum, totalAllocated) : null,
        });
      }
    }
    const b = baseline.rows[0] as Record<string, unknown> | undefined;
    const now = months.find((m) => m.month === current);
    const plannedToDate = [...(acts.rows as Record<string, unknown>[])].reduce(
      (s, r) => s + Number(r.planned_value) * plannedFractionAt(String(r.planned_start), String(r.planned_finish), asOf, r.cost_curve as CostCurve),
      0,
    );
    const achievedToDate = [...achieved.values()].reduce((x, y) => x + y, 0);
    return {
      asOf,
      basis: "value" as const,
      baseline: b ? { id: String(b.id), name: String(b.name), frozenAt: new Date(b.frozen_at as string).toISOString() } : null,
      totalPlanned: totalPlanned.toFixed(2),
      totalAllocated: totalAllocated.toFixed(2),
      /** Allocated value no baseline activity plans. */
      unplannedValue: b ? Math.max(0, totalAllocated - totalPlanned).toFixed(2) : null,
      plannedPercentToDate: b ? pct(plannedToDate, totalAllocated) : null,
      achievedPercentToDate: pct(achievedToDate, totalAllocated),
      currentMonth: now?.month ?? null,
      months,
    };
  }

  /**
   * Linear work on the map (domain model 18, roads): the alignment, each allocation's stretch coloured by its
   * progress, and the done stretches per layer and carriageway side (lane), merged so overlaps draw once.
   * Geometry is cut from the alignment by chainage with PostGIS.
   * With a date, progress and coverage are as of that date: only entries with a date of work on or before it,
   * range entries still applied in the order they were recorded. AI figures are always the latest.
   */
  async linear(ctx: RequestContext, projectId: string, asOf?: string) {
    const project = await this.access.get(ctx, projectId);
    const layers = getPack(project.vertical).layers.map((l) => l.key);
    const empty = { type: "FeatureCollection" as const, features: [] as LinearFeature[] };
    const al = (
      await this.db.execute(sql`
        select id, name, start_chainage, end_chainage, ST_AsGeoJSON(geom) as geometry
        from ${projectAlignment(projectId, ctx.tenantId)} a where geom is not null
      `)
    ).rows[0] as Record<string, unknown> | undefined;
    if (!al) return { alignment: null, layers, features: empty };
    const alignment = { id: String(al.id), name: String(al.name), startChainage: Number(al.start_chainage), endChainage: Number(al.end_chainage), geometry: JSON.parse(String(al.geometry)) };

    const [allocs, doneByAlloc, ai] = await Promise.all([
      this.db.execute(sql`
        select a.id, a.layer, a.from_chainage, a.to_chainage, a.side, a.quantity, b.code as item_code, b.name as item_name, n.name as location_name,
               least(coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id ${workDoneBy(asOf)}), 0), a.quantity) as done
        from allocations a join boq_items b on b.id = a.boq_item_id join location_nodes n on n.id = a.location_node_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and a.from_chainage is not null and a.to_chainage is not null
        order by a.from_chainage
      `),
      rangeEntriesByAllocation(this.db, ctx.tenantId, sql`project_id = ${projectId} ${workDoneBy(asOf, sql`work_date`)}`),
      latestAiEstimates(this.db, ctx.tenantId, projectId),
    ]);
    const cuts: { k: string; f: number; t: number }[] = [];
    const props = new Map<string, LinearFeature["properties"]>();
    for (const a of allocs.rows as Record<string, unknown>[]) {
      const id = String(a.id);
      const from = Number(a.from_chainage);
      const to = Number(a.to_chainage);
      const quantity = Number(a.quantity);
      const layer = (a.layer as string) ?? null;
      cuts.push({ k: `w:${id}`, f: from, t: to });
      props.set(`w:${id}`, {
        kind: "work",
        allocationId: id,
        layer,
        from,
        to,
        side: (a.side as string) ?? null,
        itemCode: String(a.item_code),
        itemName: String(a.item_name),
        locationName: String(a.location_name),
        percent: quantity > 0 ? Math.round((Number(a.done) / quantity) * 1000) / 10 : 0,
        aiPercent: ai.get(id)?.percent ?? null,
      });
      allocationCoverage(doneByAlloc.get(id) ?? [], a.side as ChainageRange["side"], from, to).forEach((r, i) => {
        const k = `d:${id}:${i}`;
        cuts.push({ k, f: r.from, t: r.to });
        props.set(k, { kind: "done", allocationId: id, layer, lane: r.lane, from: r.from, to: r.to });
      });
    }
    if (!cuts.length) return { alignment, layers, features: empty };
    const geo = await this.db.execute(sql`
      with r as (select * from jsonb_to_recordset(${JSON.stringify(cuts)}::jsonb) as r(k text, f float8, t float8)),
           al as (select geom, start_chainage::float8 as s, greatest(end_chainage::float8 - start_chainage::float8, 1) as len from alignments where id = ${alignment.id} and tenant_id = ${ctx.tenantId})
      select r.k, ST_AsGeoJSON(
               case when r.t > r.f
                 then ST_LineSubstring(al.geom, greatest(0, least(1, (r.f - al.s) / al.len)), greatest(0, least(1, (r.t - al.s) / al.len)))
                 else ST_LineInterpolatePoint(al.geom, greatest(0, least(1, (r.f - al.s) / al.len)))
               end, 6) as geometry
      from r, al
    `);
    const features: LinearFeature[] = (geo.rows as Record<string, unknown>[]).map((g) => ({ type: "Feature", geometry: JSON.parse(String(g.geometry)), properties: props.get(String(g.k))! }));
    // Work first, then done stretches, so done draws on top.
    features.sort((x, y) => (x.properties.kind === y.properties.kind ? 0 : x.properties.kind === "work" ? -1 : 1));
    return { alignment, layers, features: { type: "FeatureCollection" as const, features } };
  }
}

interface LinearFeature {
  type: "Feature";
  geometry: { type: string; coordinates: unknown };
  properties: {
    kind: "work" | "done";
    allocationId: string;
    layer: string | null;
    from: number;
    to: number;
    lane?: "lhs" | "rhs";
    side?: string | null;
    itemCode?: string;
    itemName?: string;
    locationName?: string;
    percent?: number;
    aiPercent?: number | null;
  };
}

const idList = (ids: string[]) => sql.join(ids.map((id) => sql`${id}`), sql`, `);

/** Range entries (additions and removals) per allocation, in the order they were recorded, for coverageOf. */
async function rangeEntriesByAllocation(db: Db | Tx, tenantId: string, where: ReturnType<typeof sql>) {
  const res = await db.execute(sql`
    select allocation_id, from_chainage, to_chainage, side, removes_range from progress_entries
    where tenant_id = ${tenantId} and ${where} and from_chainage is not null and to_chainage is not null
    order by seq
  `);
  const out = new Map<string, RangeEntry[]>();
  for (const r of res.rows as Record<string, unknown>[]) {
    const k = String(r.allocation_id);
    // Never null: the query keeps only entries with a range.
    out.set(k, [...(out.get(k) ?? []), toRangeEntry(r)!]);
  }
  return out;
}

function nextMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
}
