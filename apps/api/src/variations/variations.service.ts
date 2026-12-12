import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { type VariationCreateInput, type VariationHeaderInput, type VariationLineDecisionInput, type VariationLineInput, variationCode } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { boqItems, identities, variationLines, variations } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { type RateHistory, rateOn } from "./item-terms";
import { VARIATION_RECORD } from "./variation-approval";
import {
  beforeState,
  type DbOrTx,
  findVariation,
  isContractConfirmed,
  lineChange,
  type LineRow,
  linesOf,
  nextNumber,
  pendingQuantities,
  upstreamContract,
  type VariationRow,
} from "./variation-store";
import { applyLine, type ContractValues, contractValues, decimal, type ItemState, VariationRuleError } from "./variation-values";

export interface VariationLineView {
  id: string;
  sort: number;
  kind: string;
  status: string;
  boqItemId: string | null;
  itemCode: string | null;
  itemName: string | null;
  unit: string | null;
  parentItemId: string | null;
  effectiveDate: string | null;
  note: string | null;
  proposedQuantity: string | null;
  proposedRate: string | null;
  approvedQuantity: string | null;
  approvedRate: string | null;
  /** The item's quantity and rate before this line, and after it with the proposed values. */
  beforeQuantity: string | null;
  beforeRate: string | null;
  afterQuantity: string | null;
  afterRate: string | null;
  /** Value of the proposed change; null when the line cannot apply any more (see problem). */
  value: string | null;
  /** Value of the approved change, once approved values exist. */
  approvedValue: string | null;
  problem: string | null;
}

export interface VariationView {
  id: string;
  projectId: string;
  number: number;
  code: string;
  title: string;
  reason: string;
  customerReference: string | null;
  description: string | null;
  status: string;
  source: string;
  createdBy: { id: string; name: string } | null;
  createdAt: string;
  submittedAt: string | null;
  decidedAt: string | null;
  value: string;
  approvedValue: string | null;
  lineCount: number;
  lines: VariationLineView[];
}

/** Approved terms of one leaf BOQ item: what billing (C3) may use. Pending lines never count here. */
export interface ItemTerms extends RateHistory {
  boqItemId: string;
  code: string;
  status: string;
  nonTendered: boolean;
  originalQuantity: string | null;
  originalRate: string | null;
  /** Current approved quantity: original plus approved variation lines. Zero for an item still proposed. */
  approvedQuantity: string | null;
  /** Current approved rate; null while the item has none. */
  rate: string | null;
  /** Net quantity waiting on submitted variations. Not billable until approved. */
  pendingQuantity: string;
  /** Only confirmed items can be billed or certified. */
  billable: boolean;
}

const iso = (v: Date | null) => (v ? v.toISOString() : null);

/**
 * Variations (domain model 10.7, ADR 0012): the only way to change a confirmed upstream contract. Drafts are edited
 * here; submission and decisions go through the approval engine (VariationApproval).
 */
@Injectable()
export class VariationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
  ) {}

  /** Every variation of the project, newest first, with the contract value report. */
  async list(ctx: RequestContext, projectId: string): Promise<{ summary: ContractValues; variations: Omit<VariationView, "lines">[] }> {
    await this.access.get(ctx, projectId);
    const rows = await this.db
      .select()
      .from(variations)
      .where(and(eq(variations.projectId, projectId), eq(variations.tenantId, ctx.tenantId)))
      .orderBy(sql`${variations.number} desc`);
    const views = await Promise.all(rows.map((v) => this.view(this.db, ctx.tenantId, v)));
    const contract = await upstreamContract(this.db, ctx.tenantId, projectId);
    const original = contract
      ? String(
          (
            (
              await this.db.execute(sql`
                select coalesce(sum(original_quantity * original_rate), 0)::text as v from boq_items
                where contract_id = ${contract.id} and tenant_id = ${ctx.tenantId} and is_leaf and original_quantity is not null
              `)
            ).rows[0] as { v: string }
          ).v,
        )
      : "0";
    const summary = contractValues({
      original,
      lines: views
        .filter((v) => v.status !== "draft")
        .flatMap((v) => v.lines.map((l) => ({ variationStatus: v.status, lineStatus: l.status, value: (l.status === "approved" ? l.approvedValue : l.value) ?? "0" }))),
    });
    return { summary, variations: views.map(({ lines: _lines, ...v }) => v) };
  }

  async get(ctx: RequestContext, projectId: string, id: string): Promise<VariationView> {
    await this.access.get(ctx, projectId);
    return this.view(this.db, ctx.tenantId, await findVariation(this.db, ctx.tenantId, projectId, id));
  }

  async create(ctx: RequestContext, projectId: string, input: VariationCreateInput, source: "manual" | "import" = "manual"): Promise<VariationView> {
    await this.access.get(ctx, projectId);
    const id = await this.db.transaction((tx) => this.createTx(ctx, tx, projectId, input, source));
    return this.get(ctx, projectId, id);
  }

  /** Creates a draft variation inside a caller's transaction (BOQ re-import). Returns its id. */
  async createTx(ctx: RequestContext, tx: Tx, projectId: string, input: VariationCreateInput, source: "manual" | "import"): Promise<string> {
    const contract = await upstreamContract(tx, ctx.tenantId, projectId);
    if (!contract || !(await isContractConfirmed(tx, ctx.tenantId, contract.id))) {
      throw new ConflictException("Variations change a confirmed BOQ. Submit the BOQ for confirmation first; until then, edit it directly.");
    }
    // Serialise numbering per contract.
    await tx.execute(sql`select id from contracts where id = ${contract.id} and tenant_id = ${ctx.tenantId} for update`);
    const [v] = await tx
      .insert(variations)
      .values({
        tenantId: ctx.tenantId,
        projectId,
        contractId: contract.id,
        number: await nextNumber(tx, ctx.tenantId, contract.id),
        title: input.title,
        reason: input.reason,
        customerReference: input.customerReference || null,
        description: input.description || null,
        source,
        createdBy: ctx.identityId,
      })
      .returning();
    for (const line of input.lines ?? []) await this.addLineTx(ctx, tx, v!, line);
    await this.audit.record(ctx, { action: "create", entityType: "variation", entityId: v!.id, after: { number: v!.number, title: v!.title, lines: input.lines?.length ?? 0, source } }, tx);
    return v!.id;
  }

  async updateHeader(ctx: RequestContext, projectId: string, id: string, input: VariationHeaderInput): Promise<VariationView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const v = await this.draft(ctx, tx, projectId, id);
      const set = { title: input.title, reason: input.reason, customerReference: input.customerReference || null, description: input.description || null };
      await tx.update(variations).set(set).where(and(eq(variations.id, v.id), eq(variations.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "update", entityType: "variation", entityId: v.id, before: v, after: set }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  /** Deletes a draft variation. Submitted and decided variations are records and stay. */
  async remove(ctx: RequestContext, projectId: string, id: string) {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const v = await this.draft(ctx, tx, projectId, id);
      const lines = await linesOf(tx, ctx.tenantId, v.id);
      if (lines.some((l) => l.kind === "new_item" && l.boqItemId)) {
        throw new ConflictException("Work was placed on a new item of this variation ahead of approval, so it cannot be deleted. Submit it again instead.");
      }
      await tx.delete(variations).where(and(eq(variations.id, v.id), eq(variations.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete", entityType: "variation", entityId: v.id, before: { ...v, lines } }, tx);
    });
  }

  async addLine(ctx: RequestContext, projectId: string, id: string, line: VariationLineInput): Promise<VariationView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => this.addLineTx(ctx, tx, await this.draft(ctx, tx, projectId, id), line));
    return this.get(ctx, projectId, id);
  }

  async removeLine(ctx: RequestContext, projectId: string, id: string, lineId: string): Promise<VariationView> {
    await this.access.get(ctx, projectId);
    await this.db.transaction(async (tx) => {
      const v = await this.draft(ctx, tx, projectId, id);
      const line = (await linesOf(tx, ctx.tenantId, v.id)).find((l) => l.id === lineId);
      if (!line) throw new NotFoundException("Line not found");
      if (line.kind === "new_item" && line.boqItemId) throw new ConflictException("Work was placed on this new item ahead of approval, so its line stays. Change its quantity instead.");
      await tx.delete(variationLines).where(and(eq(variationLines.id, line.id), eq(variationLines.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "delete_line", entityType: "variation", entityId: v.id, before: line }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  /** Submits a draft variation to the approval engine (ADR 0011). */
  async submit(ctx: RequestContext, projectId: string, id: string, note?: string) {
    await this.access.get(ctx, projectId);
    const v = await findVariation(this.db, ctx.tenantId, projectId, id);
    return this.approvals.submit(ctx, { recordType: VARIATION_RECORD, projectId, recordId: v.id, note });
  }

  /**
   * An approver of the pending step records what the customer agreed for one line before approving: a different
   * quantity or rate, or the line rejected. The proposed values stay on the line.
   */
  async decideLine(ctx: RequestContext, projectId: string, id: string, lineId: string, input: VariationLineDecisionInput): Promise<VariationView> {
    await this.access.get(ctx, projectId);
    const v = await findVariation(this.db, ctx.tenantId, projectId, id);
    if (v.status !== "submitted") throw new ConflictException("Approved values are recorded while the variation waits for approval");
    const [request] = await this.approvals.list(ctx, projectId, { recordType: VARIATION_RECORD, recordId: v.id, status: "pending" });
    if (!request) throw new ConflictException("This variation has no approval waiting for a decision");
    if (!request.canDecide) throw new ForbiddenException(request.cannotDecideReason ?? "Only an approver of the current step can record approved values");
    if (!isUuid(lineId)) throw new NotFoundException("Line not found");
    await this.db.transaction(async (tx) => {
      const line = (await linesOf(tx, ctx.tenantId, v.id)).find((l) => l.id === lineId);
      if (!line) throw new NotFoundException("Line not found");
      const set: Partial<typeof variationLines.$inferInsert> = {};
      if (input.approvedQuantity !== undefined) {
        if (line.kind !== "quantity" && line.kind !== "new_item") throw new BadRequestException("Only quantity changes and new items have an approved quantity");
        set.approvedQuantity = input.approvedQuantity;
      }
      if (input.approvedRate !== undefined) {
        if (line.kind !== "rate" && line.kind !== "new_item") throw new BadRequestException("Only rate changes and new items have an approved rate");
        set.approvedRate = input.approvedRate;
      }
      if (input.rejected !== undefined) set.status = input.rejected ? "rejected" : "proposed";
      const next = { ...line, ...set } as LineRow;
      try {
        applyLine(beforeState(next), lineChange(next, true));
      } catch (e) {
        if (e instanceof VariationRuleError) throw new BadRequestException(e.message);
        throw e;
      }
      await tx.update(variationLines).set(set).where(and(eq(variationLines.id, line.id), eq(variationLines.tenantId, ctx.tenantId)));
      await this.audit.record(ctx, { action: "decide_line", entityType: "variation", entityId: v.id, before: line, after: set }, tx);
    });
    return this.get(ctx, projectId, id);
  }

  /**
   * Approved terms per leaf item of the project's customer contract, for billing (C3). Current quantity and rate
   * include approved variation lines only. Use rateOn for the rate in force on a date.
   */
  async itemTerms(ctx: RequestContext, projectId: string): Promise<ItemTerms[]> {
    await this.access.get(ctx, projectId);
    const contract = await upstreamContract(this.db, ctx.tenantId, projectId);
    if (!contract) return [];
    const [items, changes, newItemRates, pending] = await Promise.all([
      this.db
        .select({
          id: boqItems.id,
          code: boqItems.code,
          status: boqItems.status,
          nonTendered: boqItems.nonTendered,
          quantity: boqItems.quantity,
          rate: boqItems.rate,
          originalQuantity: boqItems.originalQuantity,
          originalRate: boqItems.originalRate,
        })
        .from(boqItems)
        .where(and(eq(boqItems.contractId, contract.id), eq(boqItems.tenantId, ctx.tenantId), eq(boqItems.isLeaf, true)))
        .orderBy(boqItems.sort),
      this.db.execute(sql`
        select l.boq_item_id, l.effective_date::text as effective_date, l.approved_rate::text as rate
        from variation_lines l join variations v on v.id = l.variation_id and v.tenant_id = l.tenant_id
        where l.tenant_id = ${ctx.tenantId} and v.contract_id = ${contract.id} and l.kind = 'rate' and l.status = 'approved'
        order by v.decided_at, l.sort
      `),
      this.db.execute(sql`
        select l.boq_item_id, l.approved_rate::text as rate
        from variation_lines l join variations v on v.id = l.variation_id and v.tenant_id = l.tenant_id
        where l.tenant_id = ${ctx.tenantId} and v.contract_id = ${contract.id} and l.kind = 'new_item' and l.status = 'approved'
      `),
      pendingQuantities(this.db, ctx.tenantId, projectId),
    ]);
    const rateChanges = new Map<string, { effectiveDate: string; rate: string }[]>();
    for (const r of changes.rows as { boq_item_id: string; effective_date: string; rate: string }[]) {
      rateChanges.set(r.boq_item_id, [...(rateChanges.get(r.boq_item_id) ?? []), { effectiveDate: r.effective_date, rate: decimal.norm(r.rate) }]);
    }
    const newRate = new Map((newItemRates.rows as { boq_item_id: string; rate: string }[]).map((r) => [r.boq_item_id, decimal.norm(r.rate)]));
    const norm = (v: string | null) => (v === null ? null : decimal.norm(v));
    return items.map((i) => {
      const onContract = i.status === "confirmed" || i.status === "cancelled";
      return {
        boqItemId: i.id,
        code: i.code,
        status: i.status,
        nonTendered: i.nonTendered,
        originalQuantity: norm(i.originalQuantity),
        originalRate: norm(i.originalRate),
        approvedQuantity: onContract ? norm(i.quantity) : i.status === "proposed" ? "0" : null,
        rate: onContract ? norm(i.rate) : null,
        baseRate: norm(i.originalRate) ?? newRate.get(i.id) ?? null,
        rateChanges: rateChanges.get(i.id) ?? [],
        pendingQuantity: pending.get(i.id)?.net ?? "0",
        billable: i.status === "confirmed",
      };
    });
  }

  /** The approved rate of an item in force on a date (YYYY-MM-DD). */
  rateOn(terms: RateHistory, date: string) {
    return rateOn(terms, date);
  }

  // ---------- internals ----------

  private async draft(ctx: RequestContext, tx: Tx, projectId: string, id: string) {
    const v = await findVariation(tx, ctx.tenantId, projectId, id, true);
    if (v.status !== "draft") throw new ConflictException("This variation is no longer a draft, so it cannot change. Its lines are kept as submitted.");
    return v;
  }

  /** Checks a line against the BOQ and the variation's other lines, and adds it. */
  private async addLineTx(ctx: RequestContext, tx: Tx, v: VariationRow, input: VariationLineInput) {
    const existing = await linesOf(tx, ctx.tenantId, v.id);
    const sort = existing.reduce((m, l) => Math.max(m, l.sort), -1) + 1;
    const base = { tenantId: ctx.tenantId, variationId: v.id, sort, kind: input.kind, note: input.note || null };
    if (input.kind === "new_item") {
      const parent = input.parentItemId ? await this.contractItem(tx, ctx, v, input.parentItemId) : null;
      if (parent?.isLeaf) throw new ConflictException(`Place the new item under a group, not under ${parent.code}, which has its own quantity`);
      const codes = new Set([
        ...((await tx.execute(sql`select code from boq_items where contract_id = ${v.contractId} and tenant_id = ${ctx.tenantId}`)).rows as { code: string }[]).map((r) => r.code),
        ...existing.flatMap((l) => (l.kind === "new_item" && l.code ? [l.code] : [])),
      ]);
      let code = input.code?.trim();
      if (!code) {
        const siblings = Number(
          ((await tx.execute(sql`select count(*)::int as n from boq_items where contract_id = ${v.contractId} and tenant_id = ${ctx.tenantId} and ${parent ? sql`parent_id = ${parent.id}` : sql`parent_id is null`}`)).rows[0] as { n: number }).n,
        );
        for (let n = siblings + 1; ; n++) {
          code = parent ? `${parent.code}.${n}` : String(n);
          if (!codes.has(code)) break;
        }
      } else if (codes.has(code)) throw new ConflictException(`Code ${code} is already used`);
      await tx.insert(variationLines).values({ ...base, parentItemId: parent?.id ?? null, code: code!, name: input.name, unit: input.unit, proposedQuantity: input.quantity, proposedRate: input.rate });
      return;
    }
    const item = await this.contractItem(tx, ctx, v, input.boqItemId);
    if (!item.isLeaf) throw new ConflictException(`${item.code} has sub-items; change the sub-items instead`);
    if (item.status === "cancelled") throw new ConflictException(`${item.code} is cancelled, so it cannot change any more`);
    if (item.status !== "confirmed") throw new ConflictException(`${item.code} is not confirmed yet: edit it in the BOQ instead`);
    const onItem = existing.filter((l) => l.boqItemId === item.id);
    if (input.kind === "cancel" && onItem.length) throw new ConflictException(`${item.code} already has a line on this variation; remove it before cancelling the item`);
    if (onItem.some((l) => l.kind === input.kind || l.kind === "cancel")) throw new ConflictException(`${item.code} already has this change on the variation; remove that line first`);
    if (input.kind === "quantity") {
      if (decimal.cmp(input.quantityChange, "0") === 0) throw new BadRequestException("The quantity change cannot be zero");
      await tx.insert(variationLines).values({ ...base, boqItemId: item.id, proposedQuantity: input.quantityChange });
    } else if (input.kind === "rate") {
      await tx.insert(variationLines).values({ ...base, boqItemId: item.id, proposedRate: input.rate, effectiveDate: input.effectiveDate });
    } else {
      await tx.insert(variationLines).values({ ...base, boqItemId: item.id });
    }
  }

  private async contractItem(tx: Tx, ctx: RequestContext, v: VariationRow, itemId: string) {
    if (!isUuid(itemId)) throw new NotFoundException("BOQ item not found");
    const [item] = await tx
      .select({ id: boqItems.id, code: boqItems.code, isLeaf: boqItems.isLeaf, status: boqItems.status })
      .from(boqItems)
      .where(and(eq(boqItems.id, itemId), eq(boqItems.contractId, v.contractId), eq(boqItems.tenantId, ctx.tenantId)));
    if (!item) throw new NotFoundException("BOQ item not found");
    return item;
  }

  /**
   * A variation with its lines valued. Drafts are valued against the items as they stand now, in line order;
   * submitted and decided lines against the values recorded on them.
   */
  private async view(db: DbOrTx, tenantId: string, v: VariationRow): Promise<VariationView> {
    const lines = await linesOf(db, tenantId, v.id);
    const ids = [...new Set(lines.flatMap((l) => (l.boqItemId ? [l.boqItemId] : [])))];
    const items = ids.length
      ? await db
          .select({ id: boqItems.id, code: boqItems.code, name: boqItems.name, unit: boqItems.unit, quantity: boqItems.quantity, rate: boqItems.rate, status: boqItems.status })
          .from(boqItems)
          .where(and(inArray(boqItems.id, ids), eq(boqItems.tenantId, tenantId)))
      : [];
    const byId = new Map(items.map((i) => [i.id, i]));
    const state = new Map<string, ItemState>(items.map((i) => [i.id, { quantity: i.quantity ?? "0", rate: i.rate, status: i.status }]));
    const [creator] = v.createdBy ? await db.select({ id: identities.id, name: identities.name }).from(identities).where(eq(identities.id, v.createdBy)) : [];

    const out: VariationLineView[] = lines.map((l) => {
      const item = l.boqItemId ? byId.get(l.boqItemId) : undefined;
      const before = v.status === "draft" ? (l.kind === "new_item" ? null : (state.get(l.boqItemId ?? "") ?? null)) : beforeState(l);
      let value: string | null = null;
      let after: ItemState | null = null;
      let problem: string | null = null;
      try {
        const r = applyLine(before, lineChange(l, false));
        value = r.value;
        after = r.item;
        if (v.status === "draft" && l.kind !== "new_item" && l.boqItemId) state.set(l.boqItemId, r.item);
      } catch (e) {
        if (!(e instanceof VariationRuleError)) throw e;
        problem = e.message;
      }
      let approvedValue: string | null = null;
      if (l.status === "approved" || l.approvedQuantity !== null || l.approvedRate !== null) {
        try {
          approvedValue = applyLine(before, lineChange(l, true)).value;
        } catch (e) {
          if (!(e instanceof VariationRuleError)) throw e;
        }
      }
      return {
        id: l.id,
        sort: l.sort,
        kind: l.kind,
        status: l.status,
        boqItemId: l.boqItemId,
        itemCode: l.kind === "new_item" ? l.code : (item?.code ?? null),
        itemName: l.kind === "new_item" ? l.name : (item?.name ?? null),
        unit: l.kind === "new_item" ? l.unit : (item?.unit ?? null),
        parentItemId: l.parentItemId,
        effectiveDate: l.effectiveDate,
        note: l.note,
        proposedQuantity: l.proposedQuantity,
        proposedRate: l.proposedRate,
        approvedQuantity: l.approvedQuantity,
        approvedRate: l.approvedRate,
        beforeQuantity: before?.quantity ?? null,
        beforeRate: before?.rate ?? null,
        afterQuantity: after?.quantity ?? null,
        afterRate: after?.rate ?? null,
        value,
        approvedValue,
        problem,
      };
    });
    const approvedLines = out.filter((l) => l.status === "approved");
    return {
      id: v.id,
      projectId: v.projectId,
      number: v.number,
      code: variationCode(v.number),
      title: v.title,
      reason: v.reason,
      customerReference: v.customerReference,
      description: v.description,
      status: v.status,
      source: v.source,
      createdBy: creator ?? null,
      createdAt: iso(v.createdAt)!,
      submittedAt: iso(v.submittedAt),
      decidedAt: iso(v.decidedAt),
      value: decimal.sum(out.map((l) => l.value ?? "0")),
      approvedValue: approvedLines.length ? decimal.sum(approvedLines.map((l) => l.approvedValue ?? "0")) : null,
      lineCount: out.length,
      lines: out,
    };
  }
}
