import { ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import { type ApprovalStepDef, decimal } from "@pmis/shared";
import { and, eq, inArray } from "drizzle-orm";
import { type ApprovableRecordType, type ApprovalRequestRef, ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { AuditService } from "../common/audit.service";
import type { Db } from "../common/db.module";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { runningBills } from "../db/schema";
import { VariationsService } from "../variations/variations.service";
import { checkItemCaps, findBill, linesOf, RUNNING_BILL_RECORD } from "./bills.service";

/** One step by a project manager other than the one who prepared the bill (same default as BOQ confirmation, backlog C1). */
const DEFAULT_STEPS: ApprovalStepDef[] = [{ name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: null }];

/**
 * Running bills through the approval engine (ADR 0013): the claim is checked inside the company before it goes to the
 * customer. Submitting locks the claims; approval marks the bill claimed (sent); rejection or a request for changes
 * returns it to draft, because nothing has left the company yet. The customer's certification is recorded afterwards.
 */
@Injectable()
export class BillApproval implements ApprovableRecordType, OnModuleInit {
  readonly recordType = RUNNING_BILL_RECORD;
  readonly labelKey = "running_bill";
  readonly module = "bills" as const;
  readonly defaultSteps = DEFAULT_STEPS;
  /** The person who prepared the bill never approves it, also when a colleague submits it for them. */
  readonly maker = {
    refusal: "You prepared this bill, so someone else must approve it.",
    of: async (db: Db | Tx, tenantId: string, recordIds: string[]) => {
      const rows = await db.select({ id: runningBills.id, by: runningBills.createdBy }).from(runningBills).where(and(inArray(runningBills.id, recordIds), eq(runningBills.tenantId, tenantId)));
      return new Map(rows.flatMap((r) => (r.by ? [[r.id, r.by] as const] : [])));
    },
  };

  constructor(
    private readonly registry: ApprovalRegistry,
    private readonly audit: AuditService,
    private readonly variations: VariationsService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async prepareSubmission(ctx: RequestContext, tx: Tx, ref: { projectId: string; recordId: string }) {
    const bill = await findBill(tx, ctx.tenantId, ref.projectId, ref.recordId, true);
    if (bill.status !== "draft") throw new ConflictException("Only a draft bill can be submitted");
    // Approved quantities may have changed since the bill was made (a variation decided meanwhile).
    const terms = new Map((await this.variations.itemTerms(ctx, ref.projectId)).map((t) => [t.boqItemId, t]));
    const lines = await linesOf(tx, ctx.tenantId, bill.id);
    await checkItemCaps(tx, ctx.tenantId, lines, new Map(lines.map((l) => [l.id, l.claimedQuantity])), terms);
    await tx.update(runningBills).set({ status: "submitted", submittedAt: new Date() }).where(and(eq(runningBills.id, bill.id), eq(runningBills.tenantId, ctx.tenantId)));
    const L = await projectLabels(tx, ctx.tenantId, ref.projectId);
    const amount = decimal.sub(bill.claimedAmount, bill.previousAmount);
    // The title stays free of money: it is shown in task lists to people whose role may not see amounts (ADR 0019).
    return { title: `${L.label("running_bill")} ${bill.number}`, amount: decimal.abs(amount) };
  }

  async onApproved(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    await tx.update(runningBills).set({ status: "claimed", claimedAt: new Date() }).where(and(eq(runningBills.id, request.recordId), eq(runningBills.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: "bill_claimed", entityType: "running_bill", entityId: request.recordId, after: { approvalRequestId: request.id } }, tx);
  }

  async onRejected(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    await this.backToDraft(ctx, tx, request, "bill_rejected");
  }

  async onChangesRequested(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    await this.backToDraft(ctx, tx, request, "bill_changes_requested");
  }

  private async backToDraft(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef, action: string) {
    await tx.update(runningBills).set({ status: "draft", submittedAt: null }).where(and(eq(runningBills.id, request.recordId), eq(runningBills.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action, entityType: "running_bill", entityId: request.recordId, after: { approvalRequestId: request.id } }, tx);
  }
}
