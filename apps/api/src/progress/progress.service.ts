import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { getPack, type ProgressInput, type ProgressSource, stagesFor } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { today } from "../common/dates";
import type { RequestContext } from "../common/request-context";
import { media, progressEntries } from "../db/schema";
import { latestAiEstimates } from "../observations/ai-estimate";
import { ProjectAccessService } from "../projects/project-access.service";
import { plannedFractionAt, plannedValueByMonth } from "../schedule/cost-loading";
import { StorageService } from "../storage/storage.service";
import { type ChainageRange, coveredLength, coveredRanges, lanesOf } from "./chainage";
import { rollUp } from "./rollup";

const EPS = 1e-6;
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const q4 = (n: number) => (Math.round(n * 10_000) / 10_000).toFixed(4);
const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 10_000) / 100 : null);

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
/** The per-allocation part of a new entry; date, source and author are shared by the whole update. */
type EntryPart = Pick<typeof progressEntries.$inferInsert, "allocationId" | "quantity" | "stage" | "fromChainage" | "toChainage" | "side">;

/** Image types accepted as progress photos, recognised by their first bytes (the browser's type is not trusted). */
const IMAGE_SIGNATURES: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/png", ext: "png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/webp", ext: "webp", test: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
];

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
    private readonly storage: StorageService,
  ) {}

  async record(ctx: RequestContext, projectId: string, input: ProgressInput) {
    const project = await this.access.get(ctx, projectId);
    if (input.workDate > addDays(today(), 1)) throw new BadRequestException("Work date cannot be in the future");
    const source: ProgressSource = ctx.source === "adapter" ? "import" : "manual";
    const base = { tenantId: ctx.tenantId, projectId, workDate: input.workDate, source, note: input.note || null, createdBy: ctx.identityId };

    return this.db.transaction(async (tx) => {
      const rows = input.mode === "range" ? await this.rangeEntries(tx, ctx, projectId, input) : await this.allocationEntries(tx, ctx, projectId, project.vertical, input);
      const created = rows.length ? await tx.insert(progressEntries).values(rows.map((r) => ({ ...base, ...r }))).returning() : [];
      await this.audit.record(ctx, { action: "record_progress", entityType: "progress_entry", entityId: projectId, after: { mode: input.mode, workDate: input.workDate, entries: created.map((c) => c.id) } }, tx);
      return {
        entries: created.map((c) => ({ id: c.id, allocationId: c.allocationId, quantity: c.quantity, stage: c.stage, fromChainage: c.fromChainage, toChainage: c.toChainage, side: c.side })),
      };
    });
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
      out.push({ allocationId: a.id, quantity: q4(delta), stage, fromChainage: null, toChainage: null, side: null });
    }
    return out;
  }

  /**
   * Linear work over a chainage range: the range is clipped to each allocation of the item (and layer) it crosses.
   * Each allocation gets the share of its quantity that the newly covered length represents; stretches already
   * reported are not counted again (domain model 8.2).
   */
  private async rangeEntries(tx: Tx, ctx: RequestContext, projectId: string, input: Extract<ProgressInput, { mode: "range" }>) {
    const layer = input.layer ?? null;
    const allocs = await this.lockAllocations(
      tx,
      ctx,
      projectId,
      sql`a.boq_item_id = ${input.boqItemId} and a.layer is not distinct from ${layer}
          and a.to_chainage > a.from_chainage and a.from_chainage < ${input.toChainage} and a.to_chainage > ${input.fromChainage}`,
    );
    if (!allocs.length) throw new BadRequestException("Nothing of this item is assigned over that chainage range");
    const existing = await tx.execute(sql`
      select allocation_id, from_chainage, to_chainage, side from progress_entries
      where tenant_id = ${ctx.tenantId} and allocation_id in (${idList(allocs.map((a) => a.id))}) and from_chainage is not null and quantity > 0
    `);
    const done = new Map<string, ChainageRange[]>();
    for (const r of existing.rows as Record<string, unknown>[]) {
      const k = String(r.allocation_id);
      done.set(k, [...(done.get(k) ?? []), { from: Number(r.from_chainage), to: Number(r.to_chainage), side: (r.side as ChainageRange["side"]) ?? "both" }]);
    }
    const out: EntryPart[] = [];
    for (const a of allocs) {
      const from = Math.max(input.fromChainage, a.fromChainage!);
      const to = Math.min(input.toChainage, a.toChainage!);
      const ranges = done.get(a.id) ?? [];
      const added: ChainageRange = { from, to, side: input.side };
      const gained = coveredLength([...ranges, added], a.side as ChainageRange["side"]) - coveredLength(ranges, a.side as ChainageRange["side"]);
      const delta = Math.min((gained / (a.toChainage! - a.fromChainage!)) * a.quantity, a.quantity - a.done);
      if (delta <= EPS) continue;
      out.push({ allocationId: a.id, quantity: q4(delta), stage: null, fromChainage: String(from), toChainage: String(to), side: input.side });
    }
    if (!out.length) throw new ConflictException("This range is already reported as done");
    return out;
  }

  /**
   * Accepting an AI observation (domain model 22.3): one entry with source ai_accepted that brings the allocation's
   * cumulative progress to the AI estimate. The estimate may be below what the site reported, so the entry can be
   * a correction. Returns null when progress already matches the estimate.
   */
  async recordAiAccepted(tx: Tx, ctx: RequestContext, projectId: string, input: { allocationId: string; percent: number; workDate: string; observationId: string; note: string }) {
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

  private async lockAllocations(tx: Tx, ctx: RequestContext, projectId: string, where: ReturnType<typeof sql>) {
    const res = await tx.execute(sql`
      select a.id, a.quantity, a.from_chainage, a.to_chainage, a.side, b.code as item_code, b.category, b.unit, n.name as location_name,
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
      side: (r.side as string) ?? null,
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
      select pe.id, pe.allocation_id, pe.quantity, pe.stage, pe.from_chainage, pe.to_chainage, pe.side, pe.work_date, pe.source, pe.note, pe.created_at,
             i.name as author, b.code as item_code, b.name as item_name, b.unit, n.id as location_id, n.name as location_name, n.code as location_code, a.layer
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
    const photos = rows.length
      ? await this.db
          .select({ id: media.id, entityId: media.entityId, fileName: media.fileName })
          .from(media)
          .where(and(eq(media.tenantId, ctx.tenantId), eq(media.entityType, "progress_entry"), inArray(media.entityId, rows.map((r) => String(r.id)))))
      : [];
    return rows.map((r) => ({
      id: String(r.id),
      allocationId: String(r.allocation_id),
      quantity: String(r.quantity),
      stage: (r.stage as string) ?? null,
      fromChainage: (r.from_chainage as string) ?? null,
      toChainage: (r.to_chainage as string) ?? null,
      side: (r.side as string) ?? null,
      layer: (r.layer as string) ?? null,
      workDate: String(r.work_date),
      source: String(r.source),
      note: (r.note as string) ?? null,
      createdAt: new Date(r.created_at as string).toISOString(),
      author: (r.author as string) ?? null,
      itemCode: String(r.item_code),
      itemName: String(r.item_name),
      unit: (r.unit as string) ?? null,
      locationId: String(r.location_id),
      locationName: String(r.location_name),
      locationCode: String(r.location_code),
      photos: photos.filter((p) => p.entityId === r.id).map((p) => ({ id: p.id, fileName: p.fileName })),
    }));
  }

  /** Every location with value-weighted planned and achieved percent (domain model 8.4). */
  async locations(ctx: RequestContext, projectId: string, asOf = today()) {
    await this.access.get(ctx, projectId);
    const [nodes, allocs, plan, ai] = await Promise.all([
      this.db.execute(sql`
        select id, parent_id, node_type, code, name, nlevel(path) - 1 as depth, sort, from_chainage, to_chainage
        from location_nodes where project_id = ${projectId} and tenant_id = ${ctx.tenantId}
        order by from_chainage nulls first, sort, code
      `),
      this.db.execute(sql`
        select a.id, a.location_node_id, a.quantity * coalesce(b.rate, 0) as value,
               least(coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0), a.quantity) * coalesce(b.rate, 0) as achieved
        from allocations a join boq_items b on b.id = a.boq_item_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
      `),
      this.activeBaselinePlan(ctx, projectId),
      latestAiEstimates(this.db, ctx.tenantId, projectId),
    ]);
    const plannedByAlloc = new Map<string, number>();
    for (const p of plan) plannedByAlloc.set(p.allocationId, (plannedByAlloc.get(p.allocationId) ?? 0) + p.value * plannedFractionAt(p.start, p.finish, asOf));
    const nodeRows = nodes.rows as Record<string, unknown>[];
    const totals = rollUp(
      nodeRows.map((n) => ({ id: String(n.id), parentId: (n.parent_id as string) ?? null })),
      (allocs.rows as Record<string, unknown>[]).map((a) => {
        const estimate = ai.get(String(a.id));
        return {
          locationNodeId: String(a.location_node_id),
          value: Number(a.value),
          achieved: Number(a.achieved),
          planned: plannedByAlloc.get(String(a.id)) ?? 0,
          ai: estimate ? { estimated: (estimate.percent / 100) * Number(a.value) } : undefined,
        };
      }),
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
   */
  async curve(ctx: RequestContext, projectId: string, asOf = today()) {
    await this.access.get(ctx, projectId);
    const [baseline, acts, achievedRows, totals] = await Promise.all([
      this.db.execute(sql`select id, name, frozen_at from baselines where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and active limit 1`),
      this.db.execute(sql`
        select ba.planned_start, ba.planned_finish, ba.planned_value
        from baseline_activities ba join baselines b on b.id = ba.baseline_id
        where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and b.active and ba.planned_value > 0
          and ba.planned_start is not null and ba.planned_finish is not null
      `),
      this.db.execute(sql`
        select to_char(pe.work_date, 'YYYY-MM') as month, sum(pe.quantity * coalesce(b.rate, 0)) as value
        from progress_entries pe join allocations a on a.id = pe.allocation_id join boq_items b on b.id = a.boq_item_id
        where pe.project_id = ${projectId} and pe.tenant_id = ${ctx.tenantId} and pe.work_date <= ${asOf}
        group by 1
      `),
      this.db.execute(sql`select coalesce(sum(a.quantity * coalesce(b.rate, 0)), 0) as allocated from allocations a join boq_items b on b.id = a.boq_item_id where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}`),
    ]);
    const planned = plannedValueByMonth(
      (acts.rows as Record<string, unknown>[]).map((r) => ({ start: String(r.planned_start), finish: String(r.planned_finish), value: Number(r.planned_value) })),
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
      (s, r) => s + Number(r.planned_value) * plannedFractionAt(String(r.planned_start), String(r.planned_finish), asOf),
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
   */
  async linear(ctx: RequestContext, projectId: string) {
    const project = await this.access.get(ctx, projectId);
    const layers = getPack(project.vertical).layers.map((l) => l.key);
    const empty = { type: "FeatureCollection" as const, features: [] as LinearFeature[] };
    const al = (
      await this.db.execute(sql`
        select id, name, start_chainage, end_chainage, ST_AsGeoJSON(geom) as geometry
        from alignments where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and geom is not null
        order by name limit 1
      `)
    ).rows[0] as Record<string, unknown> | undefined;
    if (!al) return { alignment: null, layers, features: empty };
    const alignment = { id: String(al.id), name: String(al.name), startChainage: Number(al.start_chainage), endChainage: Number(al.end_chainage), geometry: JSON.parse(String(al.geometry)) };

    const [allocs, ranges, ai] = await Promise.all([
      this.db.execute(sql`
        select a.id, a.layer, a.from_chainage, a.to_chainage, a.side, a.quantity, b.code as item_code, b.name as item_name, n.name as location_name,
               least(coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0), a.quantity) as done
        from allocations a join boq_items b on b.id = a.boq_item_id join location_nodes n on n.id = a.location_node_id
        where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId} and a.from_chainage is not null and a.to_chainage is not null
        order by a.from_chainage
      `),
      this.db.execute(sql`
        select allocation_id, from_chainage, to_chainage, side from progress_entries
        where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and from_chainage is not null and quantity > 0
      `),
      latestAiEstimates(this.db, ctx.tenantId, projectId),
    ]);
    const doneByAlloc = new Map<string, ChainageRange[]>();
    for (const r of ranges.rows as Record<string, unknown>[]) {
      const k = String(r.allocation_id);
      doneByAlloc.set(k, [...(doneByAlloc.get(k) ?? []), { from: Number(r.from_chainage), to: Number(r.to_chainage), side: (r.side as ChainageRange["side"]) ?? "both" }]);
    }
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
      if (!(to > from)) continue;
      for (const lane of lanesOf(a.side as ChainageRange["side"])) {
        coveredRanges(doneByAlloc.get(id) ?? [], lane).forEach((r, i) => {
          const f = Math.max(from, r.from);
          const t = Math.min(to, r.to);
          if (!(t > f)) return;
          const k = `d:${id}:${lane}:${i}`;
          cuts.push({ k, f, t });
          props.set(k, { kind: "done", allocationId: id, layer, lane, from: f, to: t });
        });
      }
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

  /** Stores photos once and attaches them to every entry of one progress update. */
  async addPhotos(ctx: RequestContext, projectId: string, entryIds: string[], files: Express.Multer.File[]) {
    await this.access.get(ctx, projectId);
    if (!files.length) throw new BadRequestException("Attach at least one photo");
    const ids = [...new Set(entryIds)];
    const entries = await this.db
      .select({ id: progressEntries.id })
      .from(progressEntries)
      .where(and(eq(progressEntries.projectId, projectId), eq(progressEntries.tenantId, ctx.tenantId), inArray(progressEntries.id, ids)));
    if (entries.length !== ids.length) throw new NotFoundException("Progress entry not found");
    const stored: (typeof media.$inferInsert)[] = [];
    for (const f of files) {
      if (f.size > MAX_PHOTO_BYTES) throw new BadRequestException(`${f.originalname} is larger than 10 MB`);
      const kind = IMAGE_SIGNATURES.find((s) => s.test(f.buffer));
      if (!kind) throw new BadRequestException(`${f.originalname} is not a JPEG, PNG or WebP photo`);
      const key = await this.storage.put(ctx.tenantId, f.buffer, kind.ext);
      for (const id of ids) {
        stored.push({ tenantId: ctx.tenantId, projectId, entityType: "progress_entry", entityId: id, storageKey: key, fileName: f.originalname.slice(0, 200), mimeType: kind.mime, sizeBytes: f.size, createdBy: ctx.identityId });
      }
    }
    const rows = await this.db.insert(media).values(stored).returning({ id: media.id });
    await this.audit.record(ctx, { action: "add_photos", entityType: "progress_entry", entityId: ids[0], after: { entryIds: ids, files: files.map((f) => f.originalname) } });
    return { photos: rows.length };
  }

  async photo(ctx: RequestContext, projectId: string, mediaId: string) {
    await this.access.get(ctx, projectId);
    if (!/^[0-9a-f-]{36}$/i.test(mediaId)) throw new NotFoundException("Photo not found");
    const m = await this.db.query.media.findFirst({ where: and(eq(media.id, mediaId), eq(media.projectId, projectId), eq(media.tenantId, ctx.tenantId)) });
    if (!m) throw new NotFoundException("Photo not found");
    return { bytes: await this.storage.get(m.storageKey), mimeType: m.mimeType, fileName: m.fileName };
  }

  /** Planned value per allocation and activity in the active baseline, with the activity's baseline dates. */
  private async activeBaselinePlan(ctx: RequestContext, projectId: string) {
    const res = await this.db.execute(sql`
      select bal.allocation_id, bal.planned_value, ba.planned_start, ba.planned_finish
      from baseline_allocations bal
      join baselines b on b.id = bal.baseline_id
      join baseline_activities ba on ba.baseline_id = bal.baseline_id and ba.activity_id = bal.activity_id
      where b.project_id = ${projectId} and b.tenant_id = ${ctx.tenantId} and b.active
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      allocationId: String(r.allocation_id),
      value: Number(r.planned_value),
      start: String(r.planned_start),
      finish: String(r.planned_finish),
    }));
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

function nextMonth(m: string): string {
  const [y, mo] = m.split("-").map(Number) as [number, number];
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
}
