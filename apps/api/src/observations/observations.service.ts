import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { getPack, type ObservationInput, observationInput, stagesFor } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { today } from "../common/dates";
import type { RequestContext } from "../common/request-context";
import { observations } from "../db/schema";
import { ProgressService } from "../progress/progress.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { SettingsService } from "../settings/settings.service";
import { outdatedByNewer, outdatedByProgress } from "./ai-estimate";
import { sampleObservations } from "./sample";

type Observation = typeof observations.$inferSelect;
export type ObservationListStatus = "open" | "reviewed" | "all";

const OPEN = ["pending_review", "shown"];

/** Evidence in a fixed key order (jsonb does not keep the order it was given). */
const evidenceKey = (e: { kind: string; url: string }[]) => e.map((x) => [x.kind, x.url]);
/** Everything Photon sends must match when it resends an observation with the same idempotency key (ADR 0006). */
const fingerprintOfInput = (o: ObservationInput) =>
  JSON.stringify([
    o.projectId,
    o.locationNodeId,
    o.allocationId,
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
  ]);

const publicView = (o: Observation) => ({
  id: o.id,
  idempotencyKey: o.idempotencyKey,
  projectId: o.projectId,
  locationNodeId: o.locationNodeId,
  allocationId: o.allocationId,
  stage: o.stage,
  estimatedPercent: Number(o.estimatedPercent),
  confidence: Number(o.confidence),
  status: o.status,
  rejectReason: o.rejectReason,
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
        allocationId: input.allocationId,
        stage: input.stage ?? null,
        estimatedPercent: String(input.estimatedPercent),
        fromChainage: input.fromChainage === undefined ? null : String(input.fromChainage),
        toChainage: input.toChainage === undefined ? null : String(input.toChainage),
        layer: input.layer ?? null,
        confidence: String(input.confidence),
        modelName: input.modelName,
        modelVersion: input.modelVersion,
        captureDeviceId: input.captureDeviceId ?? null,
        capturedAt: new Date(input.capturedAt),
        processedAt: input.processedAt ? new Date(input.processedAt) : null,
        evidence: input.evidence,
        note: input.note ?? null,
        status,
      })
      .onConflictDoNothing({ target: [observations.tenantId, observations.idempotencyKey] })
      .returning();
    // Lost a race with a concurrent resend: treat it as the resend it is.
    if (!row) return this.duplicate((await this.findByKey(ctx, input.idempotencyKey))!, input);
    await this.audit.record(ctx, { action: "receive", entityType: "observation", entityId: row.id, after: { status, allocationId: row.allocationId, estimatedPercent: input.estimatedPercent, confidence: input.confidence } });
    return { duplicate: false, observation: publicView(row) };
  }

  private async findByKey(ctx: RequestContext, key: string) {
    return this.db.query.observations.findFirst({ where: and(eq(observations.tenantId, ctx.tenantId), eq(observations.idempotencyKey, key)) });
  }

  private duplicate(existing: Observation, input: ObservationInput) {
    if (fingerprintOfStored(existing) !== fingerprintOfInput(input)) throw new ConflictException(`Idempotency key "${input.idempotencyKey}" was already used for a different observation`);
    return { duplicate: true, observation: publicView(existing) };
  }

  /** Unknown or inconsistent references are rejected with a clear error and nothing is stored (domain model 22.3). */
  private async validate(ctx: RequestContext, vertical: string, input: ObservationInput) {
    const res = await this.db.execute(sql`
      select a.id, a.from_chainage, a.to_chainage, a.layer, b.category, b.code as item_code,
             (select n.path from location_nodes n where n.id = ${input.locationNodeId} and n.project_id = ${input.projectId} and n.tenant_id = ${ctx.tenantId}) as seen_path,
             an.path as alloc_path
      from allocations a join boq_items b on b.id = a.boq_item_id join location_nodes an on an.id = a.location_node_id
      where a.id = ${input.allocationId} and a.project_id = ${input.projectId} and a.tenant_id = ${ctx.tenantId}
    `);
    const a = res.rows[0] as Record<string, unknown> | undefined;
    if (!a) throw new BadRequestException(`Allocation ${input.allocationId} is not in project ${input.projectId}`);
    if (!a.seen_path) throw new BadRequestException(`Location ${input.locationNodeId} is not in project ${input.projectId}`);
    const seen = String(a.seen_path);
    const placed = String(a.alloc_path);
    const sameBranch = seen === placed || seen.startsWith(`${placed}.`) || placed.startsWith(`${seen}.`);
    if (!sameBranch) throw new BadRequestException(`Allocation ${input.allocationId} is not at location ${input.locationNodeId} or above or below it`);

    const pack = getPack(vertical);
    if (input.stage) {
      const stages = stagesFor(pack, (a.category as string) ?? null);
      if (!stages.some((s) => s.key === input.stage)) {
        throw new BadRequestException(`Stage "${input.stage}" is not in the stage list of item ${a.item_code}. Use one of: ${stages.map((s) => s.key).join(", ")}`);
      }
    }
    if (input.layer) {
      if (!pack.layers.some((l) => l.key === input.layer)) throw new BadRequestException(`Layer "${input.layer}" is not a layer of this project`);
      if (a.layer && a.layer !== input.layer) throw new BadRequestException(`Allocation ${input.allocationId} is ${a.layer}, not ${input.layer}`);
    }
    if (input.fromChainage !== undefined && input.toChainage !== undefined) {
      if (a.from_chainage === null || a.to_chainage === null) throw new BadRequestException(`Allocation ${input.allocationId} has no chainage range, so the observation cannot have one`);
      if (input.fromChainage < Number(a.from_chainage) || input.toChainage > Number(a.to_chainage)) {
        throw new BadRequestException(`Chainage ${input.fromChainage} to ${input.toChainage} is outside allocation ${input.allocationId} (${Number(a.from_chainage)} to ${Number(a.to_chainage)})`);
      }
    }
  }

  /** Observations of a project, newest first, with the site's reported percent next to the AI's. */
  async list(ctx: RequestContext, projectId: string, status: ObservationListStatus) {
    await this.access.get(ctx, projectId);
    const filter = status === "open" ? sql`and o.status in ('pending_review', 'shown')` : status === "reviewed" ? sql`and o.status in ('accepted', 'rejected')` : sql``;
    const res = await this.db.execute(sql`
      select o.*, b.code as item_code, b.name as item_name, b.unit, a.quantity as allocated, a.layer as alloc_layer,
             n.name as location_name, n.code as location_code, an.name as allocation_location_name, i.name as reviewer,
             coalesce((select sum(pe.quantity) from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id), 0) as done,
             (o.status in ('pending_review', 'shown') and (${outdatedByProgress} or ${outdatedByNewer})) as stale
      from observations o
      join allocations a on a.id = o.allocation_id
      join boq_items b on b.id = a.boq_item_id
      join location_nodes n on n.id = o.location_node_id
      join location_nodes an on an.id = a.location_node_id
      left join identities i on i.id = o.reviewed_by
      where o.project_id = ${projectId} and o.tenant_id = ${ctx.tenantId} ${filter}
      order by o.captured_at desc, o.created_at desc
      limit 500
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const allocated = Number(r.allocated);
      const reportedPercent = allocated > 0 ? Math.round((Math.min(Number(r.done), allocated) / allocated) * 10_000) / 100 : 0;
      const estimatedPercent = Number(r.estimated_percent);
      return {
        id: String(r.id),
        status: String(r.status),
        /** Open but overtaken by later site progress or a newer observation: can only be rejected. */
        stale: Boolean(r.stale),
        allocationId: String(r.allocation_id),
        itemCode: String(r.item_code),
        itemName: String(r.item_name),
        unit: (r.unit as string) ?? null,
        locationId: String(r.location_node_id),
        locationName: String(r.location_name),
        locationCode: String(r.location_code),
        allocationLocationName: String(r.allocation_location_name),
        layer: (r.layer as string) ?? (r.alloc_layer as string) ?? null,
        stage: (r.stage as string) ?? null,
        fromChainage: (r.from_chainage as string) ?? null,
        toChainage: (r.to_chainage as string) ?? null,
        estimatedPercent,
        reportedPercent,
        /** Reported minus AI estimate, in percentage points, as of now. */
        variance: Math.round((reportedPercent - estimatedPercent) * 100) / 100,
        confidence: Number(r.confidence),
        modelName: String(r.model_name),
        modelVersion: String(r.model_version),
        captureDeviceId: (r.capture_device_id as string) ?? null,
        capturedAt: new Date(r.captured_at as string).toISOString(),
        evidence: (r.evidence as { kind: string; url: string }[]) ?? [],
        note: (r.note as string) ?? null,
        rejectReason: (r.reject_reason as string) ?? null,
        reviewer: (r.reviewer as string) ?? null,
        reviewedAt: r.reviewed_at ? new Date(r.reviewed_at as string).toISOString() : null,
      };
    });
  }

  /** Accepts an observation: progress moves to the AI estimate through an ai_accepted entry. */
  async accept(ctx: RequestContext, projectId: string, observationId: string) {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      const o = await this.lockOpen(tx, ctx, projectId, observationId);
      const outdated = await tx.execute(sql`select ${outdatedByProgress} as progress, ${outdatedByNewer} as newer from observations o where o.id = ${o.id} and o.tenant_id = ${ctx.tenantId}`);
      const why = outdated.rows[0] as { progress: boolean; newer: boolean };
      if (why.progress) throw new ConflictException("Site progress was recorded after this observation was captured, so accepting it would undo that work. Reject it as out of date.");
      if (why.newer) throw new ConflictException("A newer observation of this work exists. Review that one instead.");
      const project = await this.access.get(ctx, projectId);
      const entry = await this.progress.recordAiAccepted(tx, ctx, projectId, {
        allocationId: o.allocationId!,
        percent: Number(o.estimatedPercent),
        // The work was seen on the capture day at the site; never later than today.
        workDate: [o.capturedAt.toLocaleDateString("en-CA", { timeZone: project.timezone }), today()].sort()[0]!,
        observationId: o.id,
        note: `AI observation accepted: ${Number(o.estimatedPercent)}% seen by ${o.modelName} ${o.modelVersion} (confidence ${Number(o.confidence).toFixed(2)})`,
      });
      const [row] = await tx
        .update(observations)
        .set({ status: "accepted", reviewedBy: ctx.identityId, reviewedAt: new Date() })
        .where(and(eq(observations.id, o.id), eq(observations.tenantId, ctx.tenantId)))
        .returning();
      await this.audit.record(ctx, { action: "accept", entityType: "observation", entityId: o.id, before: { status: o.status }, after: { status: "accepted", progressEntryId: entry?.id ?? null } }, tx);
      return { observation: publicView(row!), progressEntry: entry ? { id: entry.id, quantity: entry.quantity } : null };
    });
  }

  async reject(ctx: RequestContext, projectId: string, observationId: string, reason: string) {
    await this.access.get(ctx, projectId);
    return this.db.transaction(async (tx) => {
      const o = await this.lockOpen(tx, ctx, projectId, observationId);
      const [row] = await tx
        .update(observations)
        .set({ status: "rejected", rejectReason: reason, reviewedBy: ctx.identityId, reviewedAt: new Date() })
        .where(and(eq(observations.id, o.id), eq(observations.tenantId, ctx.tenantId)))
        .returning();
      await this.audit.record(ctx, { action: "reject", entityType: "observation", entityId: o.id, before: { status: o.status }, after: { status: "rejected", reason } }, tx);
      return { observation: publicView(row!) };
    });
  }

  private async lockOpen(tx: Parameters<Parameters<Db["transaction"]>[0]>[0], ctx: RequestContext, projectId: string, observationId: string) {
    if (!/^[0-9a-f-]{36}$/i.test(observationId)) throw new NotFoundException("Observation not found");
    const [o] = await tx
      .select()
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
      select id, idempotency_key, project_id, allocation_id, status, reject_reason, estimated_percent, model_name, model_version, reviewed_at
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
      status: String(r.status),
      reason: (r.reject_reason as string) ?? null,
      estimatedPercent: Number(r.estimated_percent),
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
