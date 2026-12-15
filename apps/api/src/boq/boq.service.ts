import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { getPack, type GapRuleKey, seesGap } from "@pmis/shared";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { childPath, newId } from "../common/tree";
import { boqItems, boqRevisions, contracts, identities, importBatches } from "../db/schema";
import { GapsService } from "../gaps/gaps.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { isContractConfirmed, pendingQuantities } from "../variations/variation-store";
import { decimal } from "../variations/variation-values";
import { BOQ_RECORD } from "./boq-approval";
import { BOQ_ITEM_GAP_RULES, BOQ_ITEM_GAPS } from "./item-gaps";
import { categoryInput, STAGED_CATEGORY_CHANGE, stagedChangeMessage, stagedProgress } from "./boq-category";

export interface BoqRow {
  id: string;
  parentId: string | null;
  code: string;
  name: string;
  description: string | null;
  category: string | null;
  unit: string | null;
  depth: number;
  isLeaf: boolean;
  status: string;
  /** Current quantity and rate: original plus approved variation lines (ADR 0012). */
  quantity: string | null;
  rate: string | null;
  /** What the item was confirmed at. Null on draft and non-tendered items. */
  originalQuantity: string | null;
  originalRate: string | null;
  nonTendered: boolean;
  /** Net quantity change waiting on submitted variations. */
  pendingQuantity: string;
  amount: string;
  budgetQuantity: string | null;
  budgetRate: string | null;
  budgetAmount: string;
  allocatedQuantity: string;
  doneQuantity: string;
  doneAmount: string;
  allocationCount: number;
  /** The gap rules about items that count this one (ADR 0026), those the caller sees: the BOQ page's fix-link filter. */
  gaps: GapRuleKey[];
}

/** Statuses of items on the confirmed contract. They change only through variations (ADR 0012). */
const ON_CONTRACT = new Set(["confirmed", "cancelled", "proposed"]);
const VARIATION_ONLY = "is on the confirmed contract, so its description, unit, quantity and rate change only through a variation. Raise a variation instead.";

/** Items submitted for confirmation are locked until the approval is decided (ADR 0011). */
const WAITING = "This BOQ is waiting for approval, so its submitted items cannot change until it is decided.";

const num = (v: number | null | undefined) => (v === null || v === undefined ? null : String(v));

@Injectable()
export class BoqService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly gaps: GapsService,
  ) {}

  /**
   * Items in tree order with roll-ups. Parent amounts are always the sum of their leaves (domain model 10.2).
   * One query over the project's rows, with allocations and progress summed per leaf in one grouped scan each; the
   * money of each leaf is then added up the tree in one pass from the last row to the first, in exact decimals. Linear
   * in the number of rows, so 10,000 rows answer well within a second (backlog F2). Rolling up in SQL by path prefix
   * was tried and was five times slower: hashing ltree values dominated.
   */
  async list(ctx: RequestContext, projectId: string): Promise<BoqRow[]> {
    await this.access.get(ctx, projectId);
    // The item rules the caller sees, one boolean column each, in this order.
    const rules = BOQ_ITEM_GAP_RULES.filter((rule) => seesGap(ctx.access, rule));
    const res = await this.db.execute(sql`
      with item as (
        select * from boq_items where project_id = ${projectId} and tenant_id = ${ctx.tenantId}
      ),
      alloc as (
        select a.boq_item_id, sum(a.quantity) as allocated, count(*)::int as allocation_count
        from allocations a where a.project_id = ${projectId} and a.tenant_id = ${ctx.tenantId}
        group by a.boq_item_id
      ),
      done as (
        select a.boq_item_id, sum(pe.quantity) as done
        from progress_entries pe join allocations a on a.id = pe.allocation_id and a.tenant_id = pe.tenant_id
        where pe.project_id = ${projectId} and pe.tenant_id = ${ctx.tenantId}
        group by a.boq_item_id
      )
      select i.id, i.parent_id, i.sort, i.code, i.name, i.description, i.category, i.unit, i.depth, i.is_leaf, i.status,
             i.quantity, i.rate, i.original_quantity, i.original_rate, i.non_tendered, i.budget_quantity, i.budget_rate,
             (case when i.is_leaf then coalesce(i.quantity * coalesce(i.rate, 0), 0) else 0 end)::text as amount,
             (case when i.is_leaf then coalesce(coalesce(i.budget_quantity, i.quantity) * coalesce(i.budget_rate, 0), 0) else 0 end)::text as budget_amount,
             (case when i.is_leaf then coalesce(al.allocated, 0) else 0 end)::text as allocated,
             (case when i.is_leaf then coalesce(d.done, 0) else 0 end)::text as done,
             (case when i.is_leaf then least(coalesce(d.done, 0), coalesce(al.allocated, 0)) * coalesce(i.rate, 0) else 0 end)::text as done_amount,
             coalesce(al.allocation_count, 0) as allocation_count
             ${sql.join(rules.map((rule) => sql`, ${BOQ_ITEM_GAPS[rule]("i")} as ${sql.raw(rule)}`))}
      from item i
      left join alloc al on al.boq_item_id = i.id
      left join done d on d.boq_item_id = i.id
    `);
    const rows = res.rows as Record<string, unknown>[];
    const pending = await pendingQuantities(this.db, ctx.tenantId, projectId);
    // Tree order: parents before their children, siblings by sort index to keep file order, then by id so equal
    // sort indexes always come back in the same order.
    const children = new Map<string | null, Record<string, unknown>[]>();
    for (const r of rows) {
      const k = (r.parent_id as string) ?? null;
      let list = children.get(k);
      if (!list) children.set(k, (list = []));
      list.push(r);
    }
    for (const list of children.values()) list.sort((a, b) => Number(a.sort) - Number(b.sort) || (String(a.id) < String(b.id) ? -1 : 1));
    const ordered: BoqRow[] = [];
    const walk = (parent: string | null) => {
      for (const r of children.get(parent) ?? []) {
        ordered.push({
          id: String(r.id),
          parentId: (r.parent_id as string) ?? null,
          code: String(r.code),
          name: String(r.name),
          description: (r.description as string) ?? null,
          category: (r.category as string) ?? null,
          unit: (r.unit as string) ?? null,
          depth: Number(r.depth),
          isLeaf: Boolean(r.is_leaf),
          status: String(r.status),
          quantity: (r.quantity as string) ?? null,
          rate: (r.rate as string) ?? null,
          originalQuantity: (r.original_quantity as string) ?? null,
          originalRate: (r.original_rate as string) ?? null,
          nonTendered: Boolean(r.non_tendered),
          pendingQuantity: pending.get(String(r.id))?.net ?? "0",
          amount: decimal.norm(String(r.amount)),
          budgetQuantity: (r.budget_quantity as string) ?? null,
          budgetRate: (r.budget_rate as string) ?? null,
          budgetAmount: decimal.norm(String(r.budget_amount)),
          allocatedQuantity: String(r.allocated),
          doneQuantity: String(r.done),
          doneAmount: decimal.norm(String(r.done_amount)),
          allocationCount: Number(r.allocation_count),
          gaps: rules.filter((rule) => r[rule] === true),
        });
        walk(String(r.id));
      }
    };
    walk(null);
    // Roll-ups: children come after their parent, so from the last row back every row is complete when it is added
    // to its parent.
    const byId = new Map(ordered.map((r) => [r.id, r]));
    for (let k = ordered.length - 1; k >= 0; k--) {
      const r = ordered[k]!;
      const parent = r.parentId ? byId.get(r.parentId) : undefined;
      if (!parent) continue;
      parent.amount = decimal.add(parent.amount, r.amount);
      parent.budgetAmount = decimal.add(parent.budgetAmount, r.budgetAmount);
      parent.doneAmount = decimal.add(parent.doneAmount, r.doneAmount);
    }
    return ordered;
  }

  /** Every BOQ import of the project, newest first: one revision per committed import batch (ADR 0012, ADR 0021). */
  async revisions(ctx: RequestContext, projectId: string) {
    await this.access.get(ctx, projectId);
    const rows = await this.db
      .select({
        id: boqRevisions.id,
        number: boqRevisions.number,
        mode: boqRevisions.mode,
        fileName: boqRevisions.fileName,
        sheet: boqRevisions.sheet,
        summary: boqRevisions.summary,
        variationId: boqRevisions.variationId,
        importBatchId: boqRevisions.importBatchId,
        /** The import was reverted since (ADR 0021): what it wrote is undone, the revision stays as a record. */
        revertedAt: importBatches.revertedAt,
        createdAt: boqRevisions.createdAt,
        createdBy: identities.name,
      })
      .from(boqRevisions)
      .leftJoin(identities, eq(identities.id, boqRevisions.createdBy))
      .leftJoin(importBatches, and(eq(importBatches.id, boqRevisions.importBatchId), eq(importBatches.tenantId, boqRevisions.tenantId)))
      .where(and(eq(boqRevisions.projectId, projectId), eq(boqRevisions.tenantId, ctx.tenantId)))
      .orderBy(desc(boqRevisions.number));
    return rows;
  }

  async update(
    ctx: RequestContext,
    projectId: string,
    itemId: string,
    input: {
      name?: string;
      description?: string | null;
      category?: string | null;
      /** Confirms a category change of an item with progress recorded by stage (domain model 12.3). */
      confirmStageChange?: boolean;
      unit?: string | null;
      quantity?: number | null;
      rate?: number | null;
      budgetQuantity?: number | null;
      budgetRate?: number | null;
    },
  ) {
    const project = await this.access.get(ctx, projectId);
    const item = await this.getItem(ctx, projectId, itemId);
    // The category is not a contract field: it changes on confirmed items too, but only to a category of the pack.
    let category: string | null | undefined;
    if (input.category !== undefined) {
      category = await this.category(ctx, projectId, project.vertical, input.category);
      if (category !== item.category && !input.confirmStageChange) {
        const staged = (await stagedProgress(this.db, ctx.tenantId, [item.id])).get(item.id);
        if (staged) {
          const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
          throw new ConflictException({ message: stagedChangeMessage(item.code, staged, label), code: STAGED_CATEGORY_CHANGE, stagedUpdates: staged });
        }
      }
    }
    const contractFields = ["name", "description", "unit", "quantity", "rate"] as const;
    if (item.status === "requested" && contractFields.some((f) => input[f] !== undefined)) throw new ConflictException(WAITING);
    if (ON_CONTRACT.has(item.status) && contractFields.some((f) => input[f] !== undefined)) throw new ConflictException(`${item.code} ${VARIATION_ONLY}`);
    const numericFields = ["unit", "quantity", "rate", "budgetQuantity", "budgetRate"] as const;
    if (!item.isLeaf && numericFields.some((f) => input[f] !== undefined)) {
      throw new BadRequestException("This item has sub-items; edit the sub-items instead. Its totals are calculated.");
    }
    if (input.quantity !== undefined && input.quantity !== null) {
      const res = await this.db.execute(sql`select coalesce(sum(quantity), 0) as q from allocations where boq_item_id = ${itemId} and tenant_id = ${ctx.tenantId}`);
      const allocated = Number(res.rows[0]?.q ?? 0);
      if (input.quantity < allocated) throw new ConflictException(`Quantity cannot be less than the ${allocated} already assigned to locations`);
    }
    const set: Partial<typeof boqItems.$inferInsert> = {};
    if (input.name !== undefined) set.name = input.name;
    if (input.description !== undefined) set.description = input.description;
    if (category !== undefined) set.category = category;
    if (input.unit !== undefined) set.unit = input.unit;
    if (input.quantity !== undefined) set.quantity = num(input.quantity);
    if (input.rate !== undefined) set.rate = num(input.rate);
    if (input.budgetQuantity !== undefined) set.budgetQuantity = num(input.budgetQuantity);
    if (input.budgetRate !== undefined) set.budgetRate = num(input.budgetRate);
    const [row] = await this.db.update(boqItems).set(set).where(and(eq(boqItems.id, itemId), eq(boqItems.tenantId, ctx.tenantId))).returning();
    await this.audit.record(ctx, { action: "update", entityType: "boq_item", entityId: itemId, before: item, after: row });
    return row;
  }

  /** Adds an item, or a sub-item when parentId is given. A leaf that gets a sub-item becomes a parent. */
  async create(ctx: RequestContext, projectId: string, input: { parentId?: string | null; code?: string; name: string; category?: string | null; unit?: string | null; quantity?: number | null; rate?: number | null }) {
    const project = await this.access.get(ctx, projectId);
    const category = input.category === undefined ? undefined : await this.category(ctx, projectId, project.vertical, input.category);
    const contract = await this.upstreamContract(ctx, projectId);
    if (await isContractConfirmed(this.db, ctx.tenantId, contract.id)) {
      throw new ConflictException("The BOQ is confirmed, so new items are added through a variation, as non-tendered items. Raise a variation instead.");
    }
    const parent = input.parentId ? await this.getItem(ctx, projectId, input.parentId) : null;
    if (parent?.status === "requested") throw new ConflictException(WAITING);
    if (parent?.isLeaf) {
      const res = await this.db.execute(sql`select count(*)::int as n from allocations where boq_item_id = ${parent.id} and tenant_id = ${ctx.tenantId}`);
      if (Number(res.rows[0]?.n) > 0) throw new ConflictException("This item has quantities assigned to locations, so it cannot get sub-items");
    }
    const siblings = await this.db.select({ code: boqItems.code, sort: boqItems.sort }).from(boqItems).where(and(eq(boqItems.tenantId, ctx.tenantId), eq(boqItems.projectId, projectId), parent ? eq(boqItems.parentId, parent.id) : sql`${boqItems.parentId} is null`));
    const all = await this.db.select({ code: boqItems.code }).from(boqItems).where(and(eq(boqItems.tenantId, ctx.tenantId), eq(boqItems.contractId, contract.id)));
    const codes = new Set(all.map((a) => a.code));
    let code = input.code?.trim();
    if (!code) {
      for (let n = siblings.length + 1; ; n++) {
        code = parent ? `${parent.code}.${n}` : String(n);
        if (!codes.has(code)) break;
      }
    } else if (codes.has(code)) throw new ConflictException(`Code ${code} is already used`);

    const id = newId();
    const path = childPath(parent?.path, id);
    return this.db.transaction(async (tx) => {
      if (parent?.isLeaf) await tx.update(boqItems).set({ isLeaf: false, quantity: null, rate: null, unit: null, budgetQuantity: null, budgetRate: null }).where(and(eq(boqItems.id, parent.id), eq(boqItems.tenantId, ctx.tenantId)));
      const maxSort = await tx.execute(sql`select coalesce(max(sort), 0) as m from boq_items where tenant_id = ${ctx.tenantId} and project_id = ${projectId}`);
      const [row] = await tx
        .insert(boqItems)
        .values({
          id,
          tenantId: ctx.tenantId,
          projectId,
          contractId: contract.id,
          parentId: parent?.id ?? null,
          path,
          depth: path.split(".").length - 1,
          sort: Number(maxSort.rows[0]?.m ?? 0) + 1,
          code: code!,
          name: input.name,
          unit: input.unit ?? null,
          quantity: num(input.quantity),
          rate: num(input.rate),
          budgetQuantity: num(input.quantity),
          // A sub-item takes the category of the item it goes under unless one is given (domain model 9.2).
          category: category === undefined ? (parent?.category ?? null) : category,
          status: "draft",
        })
        .returning();
      await this.audit.record(ctx, { action: "create", entityType: "boq_item", entityId: id, after: row }, tx);
      return row!;
    });
  }

  async remove(ctx: RequestContext, projectId: string, itemId: string) {
    await this.access.get(ctx, projectId);
    const item = await this.getItem(ctx, projectId, itemId);
    const used = await this.db.execute(sql`
      select count(*)::int as n from allocations a join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      where a.tenant_id = ${ctx.tenantId} and b.project_id = ${projectId} and b.path <@ ${item.path}::ltree
    `);
    if (Number(used.rows[0]?.n) > 0) throw new ConflictException("This item or a sub-item has quantities assigned to locations. Remove those first.");
    if (item.status === "requested") throw new ConflictException(WAITING);
    // Only draft items may be deleted. Anything past draft is on the contract and is cancelled or changed
    // through a variation instead (domain model 10.2, principle 7).
    if (item.status !== "draft") throw new ConflictException("Confirmed items cannot be deleted. They stay on the contract and are changed through a variation.");
    const locked = await this.db.execute(sql`
      select count(*)::int as n from boq_items
      where project_id = ${projectId} and tenant_id = ${ctx.tenantId} and path <@ ${item.path}::ltree and status <> 'draft'
    `);
    if (Number(locked.rows[0]?.n) > 0) throw new ConflictException("This item has confirmed sub-items, so it cannot be deleted.");
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`delete from boq_items where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and path <@ ${item.path}::ltree`);
      if (item.parentId) {
        const left = await tx.execute(sql`select count(*)::int as n from boq_items where tenant_id = ${ctx.tenantId} and parent_id = ${item.parentId}`);
        if (Number(left.rows[0]?.n) === 0) await tx.update(boqItems).set({ isLeaf: true }).where(and(eq(boqItems.id, item.parentId), eq(boqItems.tenantId, ctx.tenantId)));
      }
      await this.audit.record(ctx, { action: "delete", entityType: "boq_item", entityId: itemId, before: item }, tx);
    });
  }

  /**
   * Submits every draft item of the BOQ for confirmation through the approval engine (ADR 0011). The items wait as
   * Requested until the decision; see BoqApproval.
   * A hard stop (ADR 0026): refused while any item of the BOQ lacks a rate, quantity or unit.
   */
  async submitForApproval(ctx: RequestContext, projectId: string, note?: string) {
    await this.access.get(ctx, projectId);
    await this.gaps.require(ctx, projectId, "boq_submit");
    const contract = await this.db.query.contracts.findFirst({
      where: and(eq(contracts.projectId, projectId), eq(contracts.tenantId, ctx.tenantId), eq(contracts.direction, "upstream")),
      orderBy: asc(contracts.createdAt),
    });
    if (!contract) throw new ConflictException("Nothing to submit: this project has no BOQ yet.");
    return this.approvals.submit(ctx, { recordType: BOQ_RECORD, projectId, recordId: contract.id, note });
  }

  /** A category key of the project's vertical pack from an API input, or null for none; a 400 when the pack has no such category. */
  private async category(ctx: RequestContext, projectId: string, vertical: string, value: string | null): Promise<string | null> {
    if (value === null || !value.trim()) return null;
    const { label } = await projectLabels(this.db, ctx.tenantId, projectId);
    try {
      return categoryInput(getPack(vertical), value, label);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  async getItem(ctx: RequestContext, projectId: string, itemId: string) {
    const item = await this.db.query.boqItems.findFirst({ where: and(eq(boqItems.id, itemId), eq(boqItems.projectId, projectId), eq(boqItems.tenantId, ctx.tenantId)) });
    if (!item) throw new NotFoundException("BOQ item not found");
    return item;
  }

  private async upstreamContract(ctx: RequestContext, projectId: string) {
    const c = await this.db.query.contracts.findFirst({
      where: and(eq(contracts.projectId, projectId), eq(contracts.tenantId, ctx.tenantId), eq(contracts.direction, "upstream")),
      orderBy: asc(contracts.createdAt),
    });
    if (c) return c;
    const [created] = await this.db.insert(contracts).values({ tenantId: ctx.tenantId, projectId, direction: "upstream", code: "MAIN", name: "Main contract" }).returning();
    return created!;
  }
}
