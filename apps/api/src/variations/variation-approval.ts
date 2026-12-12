import { ConflictException, Injectable, type OnModuleInit } from "@nestjs/common";
import { type ApprovalStepDef, variationCode } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { type ApprovableRecordType, type ApprovalRequestRef, ApprovalRegistry, type Tx } from "../approvals/approval-registry";
import { AuditService } from "../common/audit.service";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { childPath, newId } from "../common/tree";
import { boqItems, variationLines, variations } from "../db/schema";
import { allocatedOn, findVariation, lineChange, type LineRow, linesOf, type VariationRow } from "./variation-store";
import { applyLine, decimal, type ItemState, VariationRuleError } from "./variation-values";

/** Record type key of a variation in the approval engine. The record id is the variation id. */
export const VARIATION_RECORD = "variation";

/** Same default as BOQ confirmation (product owner, backlog C1): one step by a project manager. */
const DEFAULT_STEPS: ApprovalStepDef[] = [{ name: "Project manager", approver: { kind: "role", role: "project_manager" }, minAmount: null }];

interface ItemRow {
  id: string;
  code: string;
  contractId: string;
  isLeaf: boolean;
  quantity: string | null;
  rate: string | null;
  status: string;
}

/**
 * Variations through the approval engine (domain model 10.7, ADR 0012).
 * Submitting values every line against the items as they stand, creates the new items as Proposed (so work may run
 * ahead of approval, flagged), and locks the variation. Approval applies the approved values in line order: only
 * then do current quantity and rate change. Rejection changes nothing on the contract.
 */
@Injectable()
export class VariationApproval implements ApprovableRecordType, OnModuleInit {
  readonly recordType = VARIATION_RECORD;
  readonly labelKey = "variation";
  readonly module = "variations" as const;
  readonly defaultSteps = DEFAULT_STEPS;

  constructor(
    private readonly registry: ApprovalRegistry,
    private readonly audit: AuditService,
  ) {}

  onModuleInit() {
    this.registry.register(this);
  }

  async prepareSubmission(ctx: RequestContext, tx: Tx, ref: { projectId: string; recordId: string }) {
    const v = await findVariation(tx, ctx.tenantId, ref.projectId, ref.recordId, true);
    if (v.status !== "draft") throw new ConflictException("Only a draft variation can be submitted");
    const lines = await linesOf(tx, ctx.tenantId, v.id);
    if (!lines.length) throw new ConflictException("Add at least one line before submitting");
    const values = await this.walk(ctx, tx, v, lines, false);
    await this.createProposedItems(ctx, tx, v, lines);
    await tx.update(variations).set({ status: "submitted", submittedAt: new Date(), decidedAt: null }).where(and(eq(variations.id, v.id), eq(variations.tenantId, ctx.tenantId)));
    const L = await projectLabels(tx, ctx.tenantId, ref.projectId);
    // Steps with a minimum amount look at the size of the change either way, so a large reduction also goes up.
    return { title: `${L.label("variation")} ${variationCode(v.number)}: ${v.title}`, amount: decimal.sum(values.map(decimal.abs)) };
  }

  async onApproved(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    const v = await findVariation(tx, ctx.tenantId, request.projectId, request.recordId, true);
    const lines = await linesOf(tx, ctx.tenantId, v.id);
    const live = lines.filter((l) => l.status !== "rejected");
    await this.walk(ctx, tx, v, live, true);
    for (const l of lines.filter((x) => x.status === "rejected" && x.kind === "new_item" && x.boqItemId)) await this.dispose(ctx, tx, l.boqItemId!, "cancel");
    const status = live.length === 0 ? "rejected" : live.length < lines.length ? "partly_approved" : "approved";
    await tx.update(variations).set({ status, decidedAt: new Date() }).where(and(eq(variations.id, v.id), eq(variations.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: `variation_${status}`, entityType: "variation", entityId: v.id, after: { approvalRequestId: request.id, lines: live.length } }, tx);
  }

  async onRejected(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    const v = await findVariation(tx, ctx.tenantId, request.projectId, request.recordId, true);
    const lines = await linesOf(tx, ctx.tenantId, v.id);
    for (const l of lines.filter((x) => x.kind === "new_item" && x.boqItemId)) await this.dispose(ctx, tx, l.boqItemId!, "cancel");
    await tx.update(variationLines).set({ status: "rejected" }).where(and(eq(variationLines.variationId, v.id), eq(variationLines.tenantId, ctx.tenantId)));
    await tx.update(variations).set({ status: "rejected", decidedAt: new Date() }).where(and(eq(variations.id, v.id), eq(variations.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: "variation_rejected", entityType: "variation", entityId: v.id, after: { approvalRequestId: request.id } }, tx);
  }

  async onChangesRequested(ctx: RequestContext, tx: Tx, request: ApprovalRequestRef) {
    const v = await findVariation(tx, ctx.tenantId, request.projectId, request.recordId, true);
    const lines = await linesOf(tx, ctx.tenantId, v.id);
    for (const l of lines.filter((x) => x.kind === "new_item" && x.boqItemId)) await this.dispose(ctx, tx, l.boqItemId!, "keep");
    await tx
      .update(variationLines)
      .set({ status: "proposed", approvedQuantity: null, approvedRate: null })
      .where(and(eq(variationLines.variationId, v.id), eq(variationLines.tenantId, ctx.tenantId)));
    await tx.update(variations).set({ status: "draft", submittedAt: null }).where(and(eq(variations.id, v.id), eq(variations.tenantId, ctx.tenantId)));
    await this.audit.record(ctx, { action: "variation_changes_requested", entityType: "variation", entityId: v.id, after: { approvalRequestId: request.id } }, tx);
  }

  /**
   * Applies lines in order against the items as they stand now, checking every rule, and records each line's
   * before values. With `apply`, the approved values are written to the items and the lines are marked approved.
   * Returns each line's value.
   */
  private async walk(ctx: RequestContext, tx: Tx, v: VariationRow, lines: LineRow[], apply: boolean): Promise<string[]> {
    const ids = [...new Set(lines.flatMap((l) => (l.boqItemId ? [l.boqItemId] : [])))];
    const rows: ItemRow[] = ids.length
      ? await tx
          .select({ id: boqItems.id, code: boqItems.code, contractId: boqItems.contractId, isLeaf: boqItems.isLeaf, quantity: boqItems.quantity, rate: boqItems.rate, status: boqItems.status })
          .from(boqItems)
          .where(and(inArray(boqItems.id, ids), eq(boqItems.tenantId, ctx.tenantId)))
          .for("update")
      : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const state = new Map<string, ItemState>(rows.map((r) => [r.id, { quantity: r.quantity ?? "0", rate: r.rate, status: r.status }]));
    const values: string[] = [];
    for (const l of lines) {
      const label = l.kind === "new_item" ? `New item ${l.code ?? l.name}` : `Item ${byId.get(l.boqItemId ?? "")?.code ?? ""}`.trim();
      const refuse = (msg: string): never => {
        throw new ConflictException(`${label}: ${msg}`);
      };
      let before: ItemState | null = null;
      if (l.kind !== "new_item") {
        const item = l.boqItemId ? byId.get(l.boqItemId) : undefined;
        if (!item || item.contractId !== v.contractId) refuse("the item is no longer on this contract");
        if (!item!.isLeaf) refuse("only items without sub-items change through a variation");
        before = state.get(item!.id)!;
        if (before.status === "cancelled") refuse("this item is cancelled, so it cannot change any more");
        if (before.status !== "confirmed") refuse("only confirmed items change through a variation");
        if (l.kind === "rate") await this.checkEffectiveDate(ctx, tx, item!.id, l.effectiveDate ?? "", refuse);
      }
      let result: { item: ItemState; value: string };
      try {
        result = applyLine(before, lineChange(l, apply));
      } catch (e) {
        if (e instanceof VariationRuleError) refuse(e.message);
        throw e;
      }
      // Quantity never drops below what is placed at locations, so allocations always fit the item.
      if (l.kind === "cancel") {
        const allocated = await allocatedOn(tx, ctx.tenantId, l.boqItemId!);
        if (decimal.cmp(allocated, "0") > 0) refuse(`${allocated} is assigned to locations. Remove those allocations first, or reduce the quantity instead of cancelling.`);
      } else if ((l.kind === "quantity" && decimal.cmp(result.item.quantity, before!.quantity) < 0) || (l.kind === "new_item" && apply && l.boqItemId)) {
        const allocated = await allocatedOn(tx, ctx.tenantId, (l.boqItemId ?? "")!);
        if (decimal.cmp(allocated, result.item.quantity) > 0) refuse(`${allocated} is assigned to locations, more than the new quantity ${result.item.quantity}. Reduce the allocations first.`);
      }
      if (l.kind !== "new_item") state.set(l.boqItemId!, result.item);
      values.push(result.value);

      const change = lineChange(l, apply);
      await tx
        .update(variationLines)
        .set({
          beforeQuantity: before?.quantity ?? null,
          beforeRate: before?.rate ?? null,
          ...(apply
            ? {
                status: "approved",
                approvedQuantity: l.kind === "quantity" || l.kind === "new_item" ? change.quantityChange : null,
                approvedRate: l.kind === "rate" || l.kind === "new_item" ? change.rate : null,
              }
            : {}),
        })
        .where(and(eq(variationLines.id, l.id), eq(variationLines.tenantId, ctx.tenantId)));
      if (apply && l.kind === "new_item") {
        if (!l.boqItemId) refuse("the proposed item no longer exists");
        await tx
          .update(boqItems)
          .set({ quantity: result.item.quantity, rate: result.item.rate, status: "confirmed", nonTendered: true, budgetQuantity: result.item.quantity })
          .where(and(eq(boqItems.id, l.boqItemId!), eq(boqItems.tenantId, ctx.tenantId)));
      }
    }
    if (apply) {
      for (const [id, s] of state) {
        const orig = byId.get(id)!;
        if (s.quantity === (orig.quantity ?? "0") && s.rate === orig.rate && s.status === orig.status) continue;
        await tx.update(boqItems).set({ quantity: s.quantity, rate: s.rate, status: s.status }).where(and(eq(boqItems.id, id), eq(boqItems.tenantId, ctx.tenantId)));
      }
    }
    return values;
  }

  /** Rate changes on an item go forward in time, so the latest approved rate is also the one in force today. */
  private async checkEffectiveDate(ctx: RequestContext, tx: Tx, itemId: string, date: string, refuse: (m: string) => never) {
    if (!date) refuse("a rate change needs an effective date");
    const res = await tx.execute(sql`
      select max(l.effective_date)::text as d from variation_lines l
      where l.boq_item_id = ${itemId} and l.tenant_id = ${ctx.tenantId} and l.kind = 'rate' and l.status = 'approved'
    `);
    const latest = (res.rows[0] as { d: string | null }).d;
    if (latest && date < latest) refuse(`the effective date cannot be before ${latest}, when the last approved rate change took effect`);
  }

  /** New-item lines become Proposed items at submission, so allocations and progress may run ahead of approval. */
  private async createProposedItems(ctx: RequestContext, tx: Tx, v: VariationRow, lines: LineRow[]) {
    for (const l of lines.filter((x) => x.kind === "new_item")) {
      const taken = await tx.execute(sql`
        select 1 from boq_items where contract_id = ${v.contractId} and tenant_id = ${ctx.tenantId} and code = ${l.code}
          ${l.boqItemId ? sql`and id <> ${l.boqItemId}` : sql``}
      `);
      if (taken.rows.length) throw new ConflictException(`Code ${l.code} is already used in the BOQ. Change the code of the new item.`);
      if (l.boqItemId) {
        await tx.update(boqItems).set({ code: l.code!, name: l.name!, unit: l.unit, status: "proposed" }).where(and(eq(boqItems.id, l.boqItemId), eq(boqItems.tenantId, ctx.tenantId)));
        continue;
      }
      const parent = l.parentItemId
        ? (
            await tx
              .select({ id: boqItems.id, path: boqItems.path, isLeaf: boqItems.isLeaf, category: boqItems.category, contractId: boqItems.contractId })
              .from(boqItems)
              .where(and(eq(boqItems.id, l.parentItemId), eq(boqItems.tenantId, ctx.tenantId)))
          )[0]
        : null;
      if (l.parentItemId && (!parent || parent.contractId !== v.contractId)) throw new ConflictException(`New item ${l.code}: its group is no longer in the BOQ`);
      if (parent?.isLeaf) throw new ConflictException(`New item ${l.code}: place it under a group, not under an item with its own quantity`);
      const id = newId();
      const path = childPath(parent?.path, id);
      const sort = await tx.execute(sql`select coalesce(max(sort), 0) + 1 as s from boq_items where contract_id = ${v.contractId} and tenant_id = ${ctx.tenantId}`);
      await tx.insert(boqItems).values({
        id,
        tenantId: ctx.tenantId,
        projectId: v.projectId,
        contractId: v.contractId,
        parentId: parent?.id ?? null,
        path,
        depth: path.split(".").length - 1,
        sort: Number((sort.rows[0] as { s: number }).s),
        code: l.code!,
        name: l.name!,
        unit: l.unit,
        category: parent?.category ?? null,
        quantity: "0",
        rate: null,
        isLeaf: true,
        status: "proposed",
        nonTendered: true,
      });
      await tx.update(variationLines).set({ boqItemId: id }).where(and(eq(variationLines.id, l.id), eq(variationLines.tenantId, ctx.tenantId)));
      l.boqItemId = id;
    }
  }

  /**
   * A proposed item whose line did not go through. Without allocations it is removed; work placed on it ahead of
   * approval keeps it: Cancelled after a rejection, still Proposed while the variation is back in draft.
   */
  async dispose(ctx: RequestContext, tx: Tx, itemId: string, used: "cancel" | "keep") {
    const [item] = await tx.select({ status: boqItems.status }).from(boqItems).where(and(eq(boqItems.id, itemId), eq(boqItems.tenantId, ctx.tenantId)));
    if (!item || item.status !== "proposed") return;
    const hasAllocations = await tx.execute(sql`select 1 from allocations where boq_item_id = ${itemId} and tenant_id = ${ctx.tenantId} limit 1`);
    if (!hasAllocations.rows.length) {
      await tx.delete(boqItems).where(and(eq(boqItems.id, itemId), eq(boqItems.tenantId, ctx.tenantId)));
    } else if (used === "cancel") {
      await tx.update(boqItems).set({ status: "cancelled" }).where(and(eq(boqItems.id, itemId), eq(boqItems.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "cancel_proposed", entityType: "boq_item", entityId: itemId, after: { reason: "variation line not approved, work placed ahead of approval" } }, tx);
    }
  }
}
