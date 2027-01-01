import { percentOfShare, roundPercent } from "../common/percent";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { formatChainageRange, getPack, type ObservationInput, observationInput, type Side, stagesFor } from "@pmis/shared";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import type { RequestContext } from "../common/request-context";
import { observations } from "../db/schema";
import { GapsService } from "../gaps/gaps.service";
import { coveredShareWithin } from "../progress/chainage";
import { ProgressService } from "../progress/progress.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { SettingsService } from "../settings/settings.service";
import { outdatedByNewer, outdatedByProgress } from "./ai-estimate";
import { sampleObservations } from "./sample";

/** An observation row with its position read back as numbers. */
const placedColumns = {
  ...getTableColumns(observations),
  lat: sql<number | null>`ST_Y(${observations.position})`,
  lng: sql<number | null>`ST_X(${observations.position})`,
};
type Observation = typeof observations.$inferSelect & { lat: number | null; lng: number | null };
export type ObservationListStatus = "open" | "reviewed" | "all";

const OPEN = ["pending_review", "shown"];
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Two location paths on one branch: the same node, or one inside the other. */
const sameBranch = (a: string, b: string) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

/** Evidence in a fixed key order (jsonb does not keep the order it was given). */
const evidenceKey = (e: { kind: string; url: string }[]) => e.map((x) => [x.kind, x.url]);
/** Everything Photon sends must match when it resends an observation with the same idempotency key (ADR 0006). */
const fingerprintOfInput = (o: ObservationInput) =>
  JSON.stringify([
    o.projectId,
    o.locationNodeId,
    o.allocationId ?? null,
    o.stage ?? null,
    o.estimatedPercent,
    o.fromChainage ?? null,
    o.toChainage ?? null,
    o.layer ?? null,
    o.confidence,
    o.modelName,
    o.modelVersion,
    o.captureDeviceId ?? null,
    new Date(o.capturedAt).toISOString(),
    o.processedAt ? new Date(o.processedAt).toISOString() : null,
    evidenceKey(o.evidence),
    o.note ?? null,
    o.activityId ?? null,
    o.position ? [o.position.lat, o.position.lng, o.position.accuracyM ?? null] : null,
    o.percentOfRange ?? false,
  ]);
const fingerprintOfStored = (o: Observation) =>
  JSON.stringify([
    o.projectId,
    o.locationNodeId,
    o.allocationId,
    o.stage,
    Number(o.estimatedPercent),
    o.fromChainage === null ? null : Number(o.fromChainage),
    o.toChainage === null ? null : Number(o.toChainage),
    o.layer,
    Number(o.confidence),
    o.modelName,
    o.modelVersion,
    o.captureDeviceId,
    o.capturedAt.toISOString(),
    o.processedAt?.toISOString() ?? null,
    evidenceKey(o.evidence),
    o.note,
    o.activityId,
    positionOf(o) && [o.lat, o.lng, o.positionAccuracyM],
    o.percentOfRange,
  ]);

const positionOf = (o: Pick<Observation, "lat" | "lng" | "positionAccuracyM">) => (o.lat === null || o.lng === null ? null : { lat: o.lat, lng: o.lng, accuracyM: o.positionAccuracyM });

const publicView = (o: Observation) => ({
  id: o.id,
  idempotencyKey: o.idempotencyKey,
  projectId: o.projectId,
  locationNodeId: o.locationNodeId,
  allocationId: o.allocationId,
  activityId: o.activityId,
  stage: o.stage,
  estimatedPercent: Number(o.estimatedPercent),
  percentOfRange: o.percentOfRange,
  confidence: Number(o.confidence),
  status: o.status,
  rejectReason: o.rejectReason,
  position: positionOf(o),
  capturedAt: o.capturedAt.toISOString(),
  reviewedAt: o.reviewedAt?.toISOString() ?? null,
});

/**
 * Photon observations (domain model 22): received through the public API, shown as AI estimate or queued for review.
 * An observation never changes progress by itself; a person accepts (an ai_accepted progress entry) or rejects it.
 */
@Injectable()
export class ObservationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly progress: ProgressService,
    private readonly settings: SettingsService,
    private readonly gaps: GapsService,
  ) {}

  /** Stores one observation. A resend with the same idempotency key returns the stored one; nothing changes. */
  async ingest(ctx: RequestContext, input: ObservationInput) {
    // The key is checked first, so a key reused for another project is reported as the conflict it is.
    const existing = await this.findByKey(ctx, input.idempotencyKey);
    if (existing) return this.duplicate(existing, input);
    const project = await this.access.get(ctx, input.projectId);
    await this.validate(ctx, project.vertical, input);

    const { aiConfidenceThreshold } = await this.settings.forProject(ctx, project);
    const status = input.confidence >= aiConfidenceThreshold - 1e-9 ? "shown" : "pending_review";
    const [row] = await this.db
      .insert(observations)
      .values({
        tenantId: ctx.tenantId,
        projectId: input.projectId,
        idempotencyKey: input.idempotencyKey,
        locationNodeId: input.locationNodeId,
        allocationId: input.allocationId ?? null,
        activityId: input.activityId ?? null,
        stage: input.stage ?? null,
        estimatedPercent: String(input.estimatedPercent),
        fromChainage: input.fromChainage === undefined ? null : String(input.fromChainage),
        toChainage: input.toChainage === undefined ? null : String(input.toChainage),
        percentOfRange: input.percentOfRange ?? false,
        layer: input.layer ?? null,
        confidence: String(input.confidence),
        modelName: input.modelName,
        modelVersion: input.modelVersion,
        captureDeviceId: input.captureDeviceId ?? null,
        position: input.position ? (sql`ST_SetSRID(ST_MakePoint(${input.position.lng}, ${input.position.lat}), 4326)` as unknown as string) : null,
        positionAccuracyM: input.position?.accuracyM ?? null,
        capturedAt: new Date(input.capturedAt),
        processedAt: input.processedAt ? new Date(input.processedAt) : null,
        evidence: input.evidence,
        note: input.note ?? null,
        status,
      })
      .onConflictDoNothing({ target: [observations.tenantId, observations.idempotencyKey] })
      .returning(placedColumns);
    // Lost a race with a concurrent resend: treat it as the resend it is.
    if (!row) return this.duplicate((await this.findByKey(ctx, input.idempotencyKey))!, input);
    await this.audit.record(ctx, { action: "receive", entityType: "observation", entityId: row.id, after: { status, allocationId: row.allocationId, activityId: row.activityId, estimatedPercent: input.estimatedPercent, confidence: input.confidence } });
    return { duplicate: false, observation: publicView(row) };
  }

  private async findByKey(ctx: RequestContext, key: string): Promise<Observation | undefined> {
    const [row] = await this.db
      .select(placedColumns)
      .from(observations)
      .where(and(eq(observations.tenantId, ctx.tenantId), eq(observations.idempotencyKey, key)));
    return row;
  }

  private duplicate(existing: Observation, input: ObservationInput) {
    if (fingerprintOfStored(existing) !== fingerprintOfInput(input)) throw new ConflictException(`Idempotency key "${input.idempotencyKey}" was already used for a different observation`);
    return { duplicate: true, observation: publicView(existing) };
  }

  /** Unknown or inconsistent references are rejected with a clear error and nothing is stored (domain model 22.3). */
  private async validate(ctx: RequestContext, vertical: string, input: ObservationInput) {
    const node = await this.db.execute(sql`
      select path from location_nodes where id = ${input.locationNodeId} and project_id = ${input.projectId} and tenant_id = ${ctx.tenantId}
    `);
    const pack = getPack(vertical);
    if (input.layer && !pack.layers.some((l) => l.key === input.layer)) throw new BadRequestException(`Layer "${input.layer}" is not a layer of this project`);
    if (input.allocationId) await this.validateAllocation(ctx, input, pack, node.rows[0] as { path: string } | undefined);
    if (input.activityId) await this.validateActivity(ctx, input, node.rows[0] as { path: string } | undefined);
  }

  private async validateAllocation(ctx: RequestContext, input: ObservationInput, pack: ReturnType<typeof getPack>, node: { path: string } | undefined) {
    const res = await this.db.execute(sql`
      select a.id, a.from_chainage, a.to_chainage, a.layer, b.category, b.code as item_code, an.path as alloc_path
      from allocations a join boq_items b on b.id = a.boq_item_id join location_nodes an on an.id = a.location_node_id
      where a.id = ${input.allocationId!} and a.project_id = ${input.projectId} and a.tenant_id = ${ctx.tenantId}
    `);
    const a = res.rows[0] as Record<string, unknown> | undefined;
    if (!a) throw new BadRequestException(`Allocation ${input.allocationId} is not in project ${input.projectId}`);
    if (!node) throw new BadRequestException(`Location ${input.locationNodeId} is not in project ${input.projectId}`);
    if (!sameBranch(String(node.path), String(a.alloc_path))) throw new BadRequestException(`Allocation ${input.allocationId} is not at location ${input.locationNodeId} or above or below it`);

    if (input.stage) {
      const stages = stagesFor(pack, (a.category as string) ?? null);
      if (!stages.some((s) => s.key === input.stage)) {
        throw new BadRequestException(`Stage "${input.stage}" is not in the stage list of item ${a.item_code}. Use one of: ${stages.map((s) => s.key).join(", ")}`);
      }
    }
    if (input.layer && a.layer && a.layer !== input.layer) throw new BadRequestException(`Allocation ${input.allocationId} is ${a.layer}, not ${input.layer}`);
    if (input.fromChainage !== undefined && input.toChainage !== undefined) {
      if (a.from_chainage === null || a.to_chainage === null) throw new BadRequestException(`Allocation ${input.allocationId} has no chainage range, so the observation cannot have one`);
      if (input.fromChainage < Number(a.from_chainage) || input.toChainage > Number(a.to_chainage)) {
        throw new BadRequestException(`Chainage ${input.fromChainage} to ${input.toChainage} is outside allocation ${input.allocationId} (${Number(a.from_chainage)} to ${Number(a.to_chainage)})`);
      }
    }
  }

  /**
   * An activity must be of the project. With an allocation, the allocation must be work linked to the activity. Alone,
   * the location and chainage range must agree with the activity's linked work, as they would with an allocation.
   */
  private async validateActivity(ctx: RequestContext, input: ObservationInput, node: { path: string } | undefined) {
    const res = await this.db.execute(sql`
      select ac.id,
             (select json_agg(json_build_object('id', a.id, 'path', an.path, 'from', a.from_chainage, 'to', a.to_chainage))
              from activity_allocations aa join allocations a on a.id = aa.allocation_id and a.tenant_id = aa.tenant_id
              join location_nodes an on an.id = a.location_node_id
              where aa.activity_id = ac.id and aa.tenant_id = ac.tenant_id) as linked
      from activities ac
      where ac.id = ${input.activityId!} and ac.project_id = ${input.projectId} and ac.tenant_id = ${ctx.tenantId}
    `);
    const act = res.rows[0] as { linked: { id: string; path: string; from: number | null; to: number | null }[] | null } | undefined;
    if (!act) throw new BadRequestException(`Activity ${input.activityId} is not in project ${input.projectId}`);
    const linked = act.linked ?? [];
    if (input.allocationId) {
      if (!linked.some((l) => l.id === input.allocationId)) throw new BadRequestException(`Allocation ${input.allocationId} is not linked to activity ${input.activityId}`);
      return;
    }
    if (!node) throw new BadRequestException(`Location ${input.locationNodeId} is not in project ${input.projectId}`);
    if (input.stage) throw new BadRequestException("A stage comes from the stage list of an allocation's item, so an observation of an activity alone cannot have one. Give allocationId as well.");
    if (linked.length && !linked.some((l) => sameBranch(node.path, l.path))) {
      throw new BadRequestException(`Activity ${input.activityId} has no linked work at location ${input.locationNodeId} or above or below it`);
    }
    if (input.fromChainage !== undefined && input.toChainage !== undefined) {
      const ranges = linked.filter((l) => l.from !== null && l.to !== null).map((l) => [Number(l.from), Number(l.to)] as const);
      if (!ranges.length) throw new BadRequestException(`Activity ${input.activityId} has no linked work with a chainage range, so the observation cannot have one`);
      const from = Math.min(...ranges.map((r) => r[0]));
      const to = Math.max(...ranges.map((r) => r[1]));
      if (input.fromChainage < from || input.toChainage > to) throw new BadRequestException(`Chainage ${input.fromChainage} to ${input.toChainage} is outside the linked work of activity ${input.activityId} (${from} to ${to})`);
    }
  }

  /** Observations of a project, newest first, with the site's reported percent next to the AI's. */
  async list(ctx: RequestContext, projectId: string, status: ObservationListStatus) {
    await this.access.get(ctx, projectId);
    const filter = status === "open" ? sql`and o.status in ('pending_review', 'shown')` : status === "reviewed" ? sql`and o.status in ('accepted', 'rejected')` : sql``;
    const res = await this.db.execute(sql`
      select o.*, ST_Y(o.position) as lat, ST_X(o.position) as lng,
             b.code as item_code, b.name as item_name, b.unit, a.quantity as allocated, a.layer as alloc_layer, a.side as alloc_side,
             coalesce(nullif(ac.source_fields->>'wbsCode', ''), ac.wbs) as activity_wbs, ac.name as activity_name,
             concat_ws(' · ', (select pn.name from location_nodes pn where pn.id = n.parent_id and pn.tenant_id = n.tenant_id), n.name) as location_name, n.code as location_code,
             case when an.id is not null then concat_ws(' · ', (select pn.name from location_nodes pn where pn.id = an.parent_id and pn.tenant_id = an.tenant_id), an.name) end as allocation_location_name, i.name as reviewer,
             coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done,
             (o.status in ('pending_review', 'shown') and (${outdatedByProgress} or ${outdatedByNewer})) as stale
      from observations o
      left join allocations a on a.id = o.allocation_id and a.tenant_id = o.tenant_id
      left join boq_items b on b.id = a.boq_item_id
      left join location_nodes an on an.id = a.location_node_id
      left join activities ac on ac.id = o.activity_id and ac.tenant_id = o.tenant_id
      join location_nodes n on n.id = o.location_node_id
      left join identities i on i.id = o.reviewed_by
      where o.project_id = ${projectId} and o.tenant_id = ${ctx.tenantId} ${filter}
      order by o.captured_at desc, o.created_at desc
      limit 500
    `);
    const rows = res.rows as Record<string, unknown>[];
    const coverage = await this.progress.coverageByAllocation(ctx, rows.filter((r) => r.percent_of_range).map((r) => String(r.allocation_id)));
    return rows.map((r) => {
      const allocated = Number(r.allocated);
      const percentOfRange = Boolean(r.percent_of_range);
      // Over a range the site's figure is its coverage of that range; an observation of an activity alone has no site
      // figure to compare, since activity progress comes from its linked work.
      const rangeShare = percentOfRange ? coveredShareWithin(coverage.get(String(r.allocation_id)) ?? [], (r.alloc_side as Side | null) ?? null, Number(r.from_chainage), Number(r.to_chainage)) : null;
      const reportedPercent = rangeShare !== null
        ? percentOfShare(rangeShare)
        : r.allocation_id === null
          ? null
          : allocated > 0
            ? percentOfShare(Math.min(Number(r.done), allocated) / allocated)
            : 0;
      const estimatedPercent = Number(r.estimated_percent);
      return {
        id: String(r.id),
        status: String(r.status),
        /** Open but overtaken by later site progress or a newer observation: can only be rejected. */
        stale: Boolean(r.stale),
        allocationId: (r.allocation_id as string) ?? null,
        activityId: (r.activity_id as string) ?? null,
        activityWbs: (r.activity_wbs as string) ?? null,
        activityName: (r.activity_name as string) ?? null,
        itemCode: (r.item_code as string) ?? null,
        itemName: (r.item_name as string) ?? null,
        unit: (r.unit as string) ?? null,
        locationId: String(r.location_node_id),
        locationName: String(r.location_name),
        locationCode: String(r.location_code),
        allocationLocationName: (r.allocation_location_name as string) ?? null,
        layer: (r.layer as string) ?? (r.alloc_layer as string) ?? null,
        /** Side of the observed allocation, for linear work. */
        side: (r.alloc_side as Side | null) ?? null,
        stage: (r.stage as string) ?? null,
        fromChainage: (r.from_chainage as string) ?? null,
        toChainage: (r.to_chainage as string) ?? null,
        /** Estimated and reported percent are of the chainage range (100 done, 0 not done), not of the work. */
        percentOfRange,
        /** For a range observation: the site's coverage of the range already matches it, so accepting records nothing. */
        rangeAgrees: rangeShare === null ? null : Math.abs(rangeShare * 100 - estimatedPercent) < 1e-6,
        estimatedPercent,
        reportedPercent,
        /** Reported minus AI estimate, in percentage points, as of now. */
        variance: reportedPercent === null ? null : roundPercent(reportedPercent - estimatedPercent),
        confidence: Number(r.confidence),
        modelName: String(r.model_name),
        modelVersion: String(r.model_version),
        captureDeviceId: (r.capture_device_id as string) ?? null,
        /** Where the frame was taken (WGS84), when Photon sent it. */
        position: positionOf({ lat: r.lat as number | null, lng: r.lng as number | null, positionAccuracyM: r.position_accuracy_m as number | null }),
        capturedAt: new Date(r.captured_at as string).toISOString(),
        evidence: (r.evidence as { kind: string; url: string }[]) ?? [],
        note: (r.note as string) ?? null,
        rejectReason: (r.reject_reason as string) ?? null,
        reviewer: (r.reviewer as string) ?? null,
        reviewedAt: r.reviewed_at ? new Date(r.reviewed_at as string).toISOString() : null,
      };
    });
  }

  /**
   * Accepts an observation: progress moves to the AI estimate through an ai_accepted entry. Progress is recorded on
   * allocations, so an observation of an activity alone cannot be accepted (shortcut 67); it can be rejected.
   * Accepting records progress, so it is the same hard stop as a site update (ADR 0026): refused while the observed
   * work's BOQ item lacks a quantity or a unit.
   */
  async accept(ctx: RequestContext, projectId: string, observationId: string) {
    await this.access.get(ctx, projectId);
    const [observed] = await this.db
      .select({ allocationId: observations.allocationId })
      .from(observations)
      .where(and(eq(observations.id, observationId), eq(observations.projectId, projectId), eq(observations.tenantId, ctx.tenantId)));
    const boqItemIds = observed?.allocationId ? await this.progress.boqItemsOf(ctx, projectId, [observed.allocationId]) : [];
    await this.gaps.require(ctx, projectId, "progress_record", { boqItemIds });
    return this.db.transaction(async (tx) => {
      const o = await this.lockOpen(tx, ctx, projectId, observationId);
      if (!o.allocationId) {
        throw new ConflictException("This observation is of an activity, not of its work. Progress is recorded on work, so record it there, or reject the observation.");
      }
      const outdated = await tx.execute(sql`select ${outdatedByProgress} as progress, ${outdatedByNewer} as newer from observations o where o.id = ${o.id} and o.tenant_id = ${ctx.tenantId}`);
      const why = outdated.rows[0] as { progress: boolean; newer: boolean };
      if (why.progress) throw new ConflictException("Site progress was recorded after this observation was captured, so accepting it would undo that work. Reject it as out of date.");
      if (why.newer) throw new ConflictException("A newer observation of this work exists. Review that one instead.");
      const project = await this.access.get(ctx, projectId);
      // The work was seen on the capture day at the site; never later than today.
      const workDate = [o.capturedAt.toLocaleDateString("en-CA", { timeZone: project.timezone }), todayIn(project.timezone)].sort()[0]!;
      const seenBy = `seen by ${o.modelName} ${o.modelVersion} (confidence ${Number(o.confidence).toFixed(2)})`;
      const entry = o.percentOfRange
        ? await this.acceptOverRange(tx, ctx, projectId, o, workDate, seenBy)
        : await this.progress.recordAiAccepted(tx, ctx, projectId, {
            allocationId: o.allocationId,
            percent: Number(o.estimatedPercent),
            workDate,
            observationId: o.id,
            note: `AI observation accepted: ${Number(o.estimatedPercent)}% ${seenBy}`,
          });
      const [row] = await tx
        .update(observations)
        .set({ status: "accepted", reviewedBy: ctx.identityId, reviewedAt: new Date() })
        .where(and(eq(observations.id, o.id), eq(observations.tenantId, ctx.tenantId)))
        .returning(placedColumns);
      await this.audit.record(ctx, { action: "accept", entityType: "observation", entityId: o.id, before: { status: o.status }, after: { status: "accepted", progressEntryId: entry?.id ?? null } }, tx);
      return { observation: publicView(row!), progressEntry: entry ? { id: entry.id, quantity: entry.quantity } : null };
    });
  }

  /**
   * An observation that gives a percent of its range (ADR 0006 revision 2): 100 adds coverage over the range, 0 removes
   * it (a range correction whose note names the observation), on the observed allocation's layer and side. Returns
   * null when the site's coverage already agrees.
   */
  private async acceptOverRange(tx: Tx, ctx: RequestContext, projectId: string, o: Observation, workDate: string, seenBy: string) {
    const res = await tx.execute(sql`select boq_item_id, layer, side from allocations where id = ${o.allocationId} and project_id = ${projectId} and tenant_id = ${ctx.tenantId}`);
    const a = res.rows[0] as { boq_item_id: string; layer: string | null; side: Side | null } | undefined;
    if (!a) throw new NotFoundException("The observed work is no longer in this project");
    const done = Number(o.estimatedPercent) === 100;
    const from = Number(o.fromChainage);
    const to = Number(o.toChainage);
    const range = formatChainageRange(from, to, a.side);
    const [entry] = await this.progress.applyRangeChange(tx, ctx, projectId, {
      action: done ? "add" : "remove",
      boqItemId: a.boq_item_id,
      allocationId: o.allocationId!,
      layer: a.layer,
      fromChainage: from,
      toChainage: to,
      side: a.side ?? "both",
      workDate,
      source: "ai_accepted",
      observationId: o.id,
      note: `AI observation accepted: ${range} ${done ? "done" : "not done"}, ${seenBy}`,
    });
    return entry ?? null;
  }

  async reject(ctx: RequestContext, projectId: string, observationId: string, reason: string) {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      const o = await this.lockOpen(tx, ctx, projectId, observationId);
      const [row] = await tx
        .update(observations)
        .set({ status: "rejected", rejectReason: reason, reviewedBy: ctx.identityId, reviewedAt: new Date() })
        .where(and(eq(observations.id, o.id), eq(observations.tenantId, ctx.tenantId)))
        .returning(placedColumns);
      await this.audit.record(ctx, { action: "reject", entityType: "observation", entityId: o.id, before: { status: o.status }, after: { status: "rejected", reason } }, tx);
      return { observation: publicView(row!) };
    });
  }

  private async lockOpen(tx: Tx, ctx: RequestContext, projectId: string, observationId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(observationId)) throw new NotFoundException("Observation not found");
    const [o] = await tx
      .select(placedColumns)
      .from(observations)
      .where(and(eq(observations.id, observationId), eq(observations.projectId, projectId), eq(observations.tenantId, ctx.tenantId)))
      .for("update");
    if (!o) throw new NotFoundException("Observation not found");
    if (!OPEN.includes(o.status)) throw new ConflictException(`This observation was already ${o.status}`);
    return o;
  }

  /** Reviewed observations for Photon, oldest first, so rejections can feed model improvement (domain model 22.3). */
  async feedback(ctx: RequestContext, since?: string) {
    const res = await this.db.execute(sql`
      select id, idempotency_key, project_id, allocation_id, activity_id, status, reject_reason, estimated_percent, percent_of_range, model_name, model_version, reviewed_at
      from observations
      where tenant_id = ${ctx.tenantId} and status in ('accepted', 'rejected') ${since ? sql`and reviewed_at > ${since}` : sql``}
      order by reviewed_at
      limit 1000
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      idempotencyKey: String(r.idempotency_key),
      projectId: String(r.project_id),
      allocationId: (r.allocation_id as string) ?? null,
      activityId: (r.activity_id as string) ?? null,
      status: String(r.status),
      reason: (r.reject_reason as string) ?? null,
      estimatedPercent: Number(r.estimated_percent),
      percentOfRange: Boolean(r.percent_of_range),
      modelName: String(r.model_name),
      modelVersion: String(r.model_version),
      reviewedAt: new Date(r.reviewed_at as string).toISOString(),
    }));
  }

  /** Demo stand-in for Photon: generates observations and sends each through the same ingest path. Demo tenants only (@DemoOnly). */
  async sample(ctx: RequestContext, projectId: string, count: number) {
    const project = await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select a.id, a.location_node_id, a.quantity, a.layer, a.from_chainage, a.to_chainage, b.category,
             coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done
      from allocations a join boq_items b on b.id = a.boq_item_id
      where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
    `);
    const pack = getPack(project.vertical);
    const inputs = sampleObservations({
      projectId,
      count,
      now: new Date(),
      timeZone: project.timezone,
      seed: Math.floor(Math.random() * 1_000_000),
      allocations: (res.rows as Record<string, unknown>[]).map((r) => ({
        id: String(r.id),
        locationNodeId: String(r.location_node_id),
        quantity: Number(r.quantity),
        reported: Math.min(Number(r.done), Number(r.quantity)),
        stages: stagesFor(pack, (r.category as string) ?? null),
        layer: (r.layer as string) ?? null,
        fromChainage: r.from_chainage === null ? null : Number(r.from_chainage),
        toChainage: r.to_chainage === null ? null : Number(r.to_chainage),
      })),
    });
    if (!inputs.length) throw new BadRequestException("Assign BOQ items to locations first; the AI observes allocated work");
    const sampleCtx: RequestContext = { ...ctx, source: "adapter" };
    for (const input of inputs) await this.ingest(sampleCtx, observationInput.parse(input));
    return { received: inputs.length };
  }
}
