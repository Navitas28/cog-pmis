import { ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import { type ApprovalStepDef, decimal, measurementCode } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { type ApprovableRecordType, type ApprovalRequestRef, ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { AuditService } from "../common/audit.service";
import type { Db } from "../common/db.module";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { measurements } from "../db/schema";
import { makersOf } from "./makers";
import { approvedTotal, checkReported, findMeasurement, MEASUREMENT_RECORD } from "./measurements.service";

/** Maker-checker: one step by a project manager, never the person who measured (ADR 0011). */
const DEFAULT_STEPS: ApprovalStepDef[] = [{ name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: null }];

/**
 * Measurement book entries through the approval engine (domain model 13, ADR 0013). Submitting locks the entry;
 * approval makes it count as measured; rejection keeps it as a record that never counts; a request for changes
 * returns it to draft. The amount (quantity at the item's current rate) lets tenants add a step for large entries.
 */
@Injectable()
export class MeasurementApproval implements ApprovableRecordType, OnModuleInit {
  readonly recordType = MEASUREMENT_RECORD;
  readonly labelKey = "measurement";
  readonly module = "measurements" as const;
  readonly defaultSteps = DEFAULT_STEPS;
  /** Whoever measured, or changed the quantity or the place, never checks it, also when a colleague submits it for them. */
  readonly maker = {
    refusal: "You recorded this measurement or changed its quantity, so someone else must check it.",
    of: (db: Db | Tx, tenantId: string, recordIds: string[]) =>
      makersOf(db, tenantId, recordIds, {
        table: measurements,
        entityType: "measurement",
        edit: sql`action = 'update' and ((before->>'quantity')::numeric <> (after->>'quantity')::numeric or before->>'allocationId' <> after->>'allocationId')`,
      }),
  };

  constructor(
    private readonly registry: ApprovalRegistry,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async prepareSubmission(ctx: RequestContext, tx: Tx, ref: { projectId: string; recordId: string }) {
    const m = await findMeasurement(tx, ctx.tenantId, ref.projectId, ref.recordId, true);
    if (m.status !== "draft") throw new ConflictException("Only a draft measurement can be submitted");
    // Checked when it was saved too, but the progress may have been corrected since.
    await checkReported(tx, ctx.tenantId, m.allocationId, m.quantity, { except: m.id });
    const item = (
      await tx.execute(sql`
        select b.code, b.unit, b.rate::text as rate, n.name as location from allocations a
        join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
        join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
        where a.id = ${m.allocationId} and a.tenant_id = ${ctx.tenantId}
      `)
    ).rows[0] as { code: string; unit: string | null; rate: string | null; location: string };
    await tx.update(measurements).set({ status: "submitted", submittedAt: new Date(), decidedAt: null }).where(and(eq(measurements.id, m.id), eq(measurements.tenantId, ctx.tenantId)));
    const L = await projectLabels(tx, ctx.tenantId, ref.projectId);
    const qty = decimal.norm(m.quantity);
    return {
      title: `${L.label("measurement")} ${measurementCode(m.number)}: ${item.code} at ${item.location}, ${qty}${item.unit ? ` ${item.unit}` : ""}`,
      amount: item.rate === null ? null : decimal.round(decimal.abs(decimal.mul(qty, item.rate)), 2),
    };
  }

  async onApproved(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    const m = await findMeasurement(tx, ctx.tenantId, request.projectId, request.recordId, true);
    // Serialise approvals per allocation so two corrections cannot both pass the check below.
    await tx.execute(sql`select id from allocations where id = ${m.allocationId} and tenant_id = ${ctx.tenantId} for update`);
    if (decimal.cmp(await approvedTotal(tx, ctx.tenantId, m.allocationId, m.quantity), "0") < 0) {
      throw new ConflictException("This correction takes more off than has been measured here, so it cannot be approved. Ask for changes instead.");
    }
    await checkReported(tx, ctx.tenantId, m.allocationId, m.quantity, { except: m.id, approvedOnly: true });
    await tx.update(measurements).set({ status: "approved", decidedAt: new Date() }).where(and(eq(measurements.id, m.id), eq(measurements.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: "measurement_approved", entityType: "measurement", entityId: m.id, after: { approvalRequestId: request.id } }, tx);
  }

  async onRejected(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    await tx.update(measurements).set({ status: "rejected", decidedAt: new Date() }).where(and(eq(measurements.id, request.recordId), eq(measurements.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: "measurement_rejected", entityType: "measurement", entityId: request.recordId, after: { approvalRequestId: request.id } }, tx);
  }

  async onChangesRequested(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    await tx.update(measurements).set({ status: "draft", submittedAt: null }).where(and(eq(measurements.id, request.recordId), eq(measurements.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: "measurement_changes_requested", entityType: "measurement", entityId: request.recordId, after: { approvalRequestId: request.id } }, tx);
  }
}
