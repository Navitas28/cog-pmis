import { ConflictException, Injectable, NotFoundException, type OnModuleInit } from "@nestjs/common";
import type { ApprovalStepDef } from "@pmis/shared";
import { and, eq, sql } from "drizzle-orm";
import { type ApprovableRecordType, type ApprovalRequestRef, ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { projectLabels } from "../common/labels";
import { AuditService } from "../common/audit.service";
import type { RequestContext } from "../common/request-context";
import { contracts } from "../db/schema";

/** Record type key of a BOQ submitted for confirmation. The record id is the contract the BOQ belongs to. */
export const BOQ_RECORD = "boq";

/** Product owner default (backlog C1): one step, approved by a project manager of the project. */
const DEFAULT_STEPS: ApprovalStepDef[] = [{ name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: null }];

/**
 * BOQ confirmation through the approval engine (domain model 10.2, ADR 0011). Submitting moves every draft item of
 * the contract to Requested, which locks it; approval confirms them, rejection or a request for changes returns them
 * to Draft.
 */
@Injectable()
export class BoqApproval implements ApprovableRecordType, OnModuleInit {
  readonly recordType = BOQ_RECORD;
  readonly labelKey = "boq";
  readonly module = "boq" as const;
  readonly defaultSteps = DEFAULT_STEPS;

  constructor(
    private readonly registry: ApprovalRegistry,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async prepareSubmission(ctx: RequestContext, tx: Tx, ref: { projectId: string; recordId: string }) {
    const [contract] = await tx
      .select({ id: contracts.id })
      .from(contracts)
      .where(and(eq(contracts.id, ref.recordId), eq(contracts.projectId, ref.projectId), eq(contracts.tenantId, ctx.tenantId)));
    if (!contract) throw new NotFoundException("Contract not found");

    const missing = await tx.execute(sql`
      select code from boq_items
      where contract_id = ${contract.id} and tenant_id = ${ctx.tenantId} and status = 'draft' and is_leaf and (quantity is null or rate is null)
      order by sort limit 6
    `);
    if (missing.rows.length) {
      const codes = (missing.rows as { code: string }[]).map((r) => r.code);
      throw new ConflictException(`Give every item a quantity and rate before submitting. Missing on ${codes.slice(0, 5).join(", ")}${codes.length > 5 ? " and more" : ""}.`);
    }
    const moved = await tx.execute(sql`
      update boq_items set status = 'requested'
      where contract_id = ${contract.id} and tenant_id = ${ctx.tenantId} and status = 'draft'
      returning is_leaf
    `);
    const rows = moved.rows as { is_leaf: boolean }[];
    if (!rows.length) throw new ConflictException("Nothing to submit: every item is confirmed or already waiting for approval.");
    const amount = await tx.execute(sql`
      select coalesce(sum(quantity * rate), 0)::numeric(20, 2)::text as amount from boq_items
      where contract_id = ${contract.id} and tenant_id = ${ctx.tenantId} and status = 'requested' and is_leaf
    `);
    const leaves = rows.filter((r) => r.is_leaf).length;

    const L = await projectLabels(tx, ctx.tenantId, ref.projectId);
    return { title: `${L.label("boq")} of ${L.projectName}, ${leaves} ${leaves === 1 ? "item" : "items"}`, amount: String((amount.rows[0] as { amount: string }).amount) };
  }

  async onApproved(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    await this.settleRequested(ctx, tx, request, "confirmed");
  }

  async onRejected(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    await this.settleRequested(ctx, tx, request, "draft");
  }

  async onChangesRequested(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    await this.settleRequested(ctx, tx, request, "draft");
  }

  /** Moves the items waiting for this request to their outcome status. */
  private async settleRequested(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef, status: "confirmed" | "draft") {
    // Confirmed values become the original values, which never change afterwards (ADR 0012).
    const res = await tx.execute(sql`
      update boq_items set status = ${status},
        original_quantity = case when ${status} = 'confirmed' and is_leaf then quantity end,
        original_rate = case when ${status} = 'confirmed' and is_leaf then rate end
      where contract_id = ${request.recordId} and tenant_id = ${ctx.tenantId} and status = 'requested'
    `);
    await this.audit.record(ctx, { action: `status_${status}`, entityType: "boq", entityId: request.projectId, after: { approvalRequestId: request.id, changed: res.rowCount ?? 0 } }, tx);
  }
}
