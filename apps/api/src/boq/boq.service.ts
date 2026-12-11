import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { childPath, newId } from "../common/tree";
import { boqItems, contracts } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { type ColumnMapping, detectHeader, interpretRows, readWorkbook } from "./boq-excel";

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
  quantity: string | null;
  rate: string | null;
  amount: string;
  budgetQuantity: string | null;
  budgetRate: string | null;
  budgetAmount: string;
  allocatedQuantity: string;
  doneQuantity: string;
  doneAmount: string;
  allocationCount: number;
}

const num = (v: number | null | undefined) => (v === null || v === undefined ? null : String(v));

@Injectable()
export class BoqService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
  ) {}

  /** Items in tree order with roll-ups. Parent amounts are always the sum of their leaves (domain model 10.2). */
  async list(ctx: RequestContext, projectId: string): Promise<BoqRow[]> {
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      with leaf as (
        select l.id, l.path, l.quantity * coalesce(l.rate, 0) as amount,
               coalesce(l.budget_quantity, l.quantity) * coalesce(l.budget_rate, 0) as budget_amount,
               coalesce((select sum(a.quantity) from allocations a where a.boq_item_id = l.id), 0) as allocated,
               coalesce((select sum(pe.quantity) from progress_entries pe join allocations a on a.id = pe.allocation_id where a.boq_item_id = l.id), 0) as done,
               coalesce(l.rate, 0) as rate
        from boq_items l where l.project_id = ${projectId} and l.tenant_id = ${ctx.tenantId} and l.is_leaf
      )
      select i.id, i.parent_id, i.code, i.name, i.description, i.category, i.unit, i.depth, i.is_leaf, i.status,
             i.quantity, i.rate, i.budget_quantity, i.budget_rate,
             coalesce((select sum(amount) from leaf where leaf.path <@ i.path), 0)::text as amount,
             coalesce((select sum(budget_amount) from leaf where leaf.path <@ i.path), 0)::text as budget_amount,
             coalesce((select sum(allocated) from leaf where leaf.id = i.id), 0)::text as allocated,
             coalesce((select sum(done) from leaf where leaf.id = i.id), 0)::text as done,
             coalesce((select sum(least(done, allocated) * rate) from leaf where leaf.path <@ i.path), 0)::text as done_amount,
             (select count(*) from allocations a where a.boq_item_id = i.id)::int as allocation_count
      from boq_items i
      where i.project_id = ${projectId} and i.tenant_id = ${ctx.tenantId}
      order by i.path
    `);
    // ltree ordering is by id within a level; re-sort siblings by sort index to keep file order.
    const rows = res.rows as Record<string, unknown>[];
    const items = await this.db.select({ id: boqItems.id, sort: boqItems.sort }).from(boqItems).where(eq(boqItems.projectId, projectId));
    const sortOf = new Map(items.map((i) => [i.id, i.sort]));
    const children = new Map<string | null, Record<string, unknown>[]>();
    for (const r of rows) {
      const k = (r.parent_id as string) ?? null;
      if (!children.has(k)) children.set(k, []);
      children.get(k)!.push(r);
    }
    const ordered: BoqRow[] = [];
    const walk = (parent: string | null) => {
      for (const r of (children.get(parent) ?? []).sort((a, b) => sortOf.get(String(a.id))! - sortOf.get(String(b.id))!)) {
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
          amount: String(r.amount),
          budgetQuantity: (r.budget_quantity as string) ?? null,
          budgetRate: (r.budget_rate as string) ?? null,
          budgetAmount: String(r.budget_amount),
          allocatedQuantity: String(r.allocated),
          doneQuantity: String(r.done),
          doneAmount: String(r.done_amount),
          allocationCount: Number(r.allocation_count),
        });
        walk(String(r.id));
      }
    };
    walk(null);
    return ordered;
  }

  /** Step 1 of import: read the file, detect the header and suggest a column mapping. Nothing is saved. */
  async analyse(ctx: RequestContext, projectId: string, file: Buffer, sheet?: string) {
    await this.access.get(ctx, projectId);
    const wb = await this.readOrBadRequest(file, sheet);
    const header = detectHeader(wb.rows);
    const headerRow = header?.headerRow ?? 0;
    const width = Math.max(...wb.rows.slice(headerRow, headerRow + 50).map((r) => r.findLastIndex((c) => c !== null) + 1), 1);
    return {
      sheets: wb.sheets,
      sheet: wb.sheet,
      headerRow,
      headerDetected: !!header,
      columns: Array.from({ length: width }, (_, i) => ({ index: i, header: wb.rows[headerRow]?.[i] === null ? null : String(wb.rows[headerRow]?.[i] ?? "") })),
      mapping: header?.mapping ?? {},
      sampleRows: wb.rows.slice(headerRow + 1, headerRow + 9).map((r) => r.slice(0, width)),
    };
  }

  /** Step 2: interpret all rows with the chosen mapping and return per-row issues. Nothing is saved. */
  async preview(ctx: RequestContext, projectId: string, file: Buffer, opts: { sheet?: string; headerRow: number; mapping: ColumnMapping }) {
    await this.access.get(ctx, projectId);
    const wb = await this.readOrBadRequest(file, opts.sheet);
    const result = this.interpretOrBadRequest(wb.rows, opts.headerRow, opts.mapping);
    const existing = await this.db.select({ code: boqItems.code }).from(boqItems).where(and(eq(boqItems.projectId, projectId), eq(boqItems.tenantId, ctx.tenantId)));
    const existingCodes = new Set(existing.map((e) => e.code));
    const fileCodes = new Set(result.items.map((i) => i.code));
    return {
      ...result,
      newCount: result.items.filter((i) => !existingCodes.has(i.code)).length,
      updateCount: result.items.filter((i) => existingCodes.has(i.code)).length,
      /** Items already in the project that this file does not mention. They are kept, so a re-coded file adds a second BOQ. */
      existingNotInFile: [...existingCodes].filter((c) => !fileCodes.has(c)).length,
    };
  }

  /**
   * Step 3: save. Rows are matched by item code, so uploading the same file again updates instead of duplicating.
   * Refuses to save while any row has an error.
   */
  async commit(ctx: RequestContext, projectId: string, file: Buffer, opts: { sheet?: string; headerRow: number; mapping: ColumnMapping; fileName?: string }) {
    await this.access.get(ctx, projectId);
    const wb = await this.readOrBadRequest(file, opts.sheet);
    const result = this.interpretOrBadRequest(wb.rows, opts.headerRow, opts.mapping);
    if (result.errorCount > 0) throw new BadRequestException(`Fix the ${result.errorCount} error(s) shown in the preview before importing`);
    if (result.items.length === 0) throw new BadRequestException("No BOQ items found in the file");

    const contract = await this.upstreamContract(ctx, projectId);
    return this.db.transaction(async (tx) => {
      const existing = await tx.select().from(boqItems).where(and(eq(boqItems.contractId, contract.id), eq(boqItems.tenantId, ctx.tenantId)));
      const byCode = new Map(existing.map((e) => [e.code, e]));
      const allocated = await tx.execute(sql`select distinct boq_item_id from allocations where project_id = ${projectId}`);
      const hasAllocations = new Set(allocated.rows.map((r: Record<string, unknown>) => String(r.boq_item_id)));
      const resolved = new Map<string, { id: string; path: string }>();
      let created = 0;
      let updated = 0;
      let sort = existing.reduce((m, e) => Math.max(m, e.sort), 0);

      // Build every row in memory, then write them in one upsert per 500 rows (one round trip each), matched on code.
      const rows: (typeof boqItems.$inferInsert)[] = [];
      for (const it of result.items) {
        const parent = it.parentCode ? resolved.get(it.parentCode) ?? (byCode.get(it.parentCode) && { id: byCode.get(it.parentCode)!.id, path: byCode.get(it.parentCode)!.path }) : null;
        const prev = byCode.get(it.code);
        const id = prev?.id ?? newId();
        const path = childPath(parent?.path, id);
        if (prev && !it.isLeaf && hasAllocations.has(prev.id)) {
          throw new ConflictException(`Item ${it.code} has quantities assigned to locations, so it cannot get sub-items. Remove its allocations first.`);
        }
        rows.push({
          id,
          tenantId: ctx.tenantId,
          projectId,
          contractId: contract.id,
          code: it.code,
          sort: prev?.sort ?? ++sort,
          status: prev?.status ?? "draft",
          parentId: parent?.id ?? null,
          path,
          depth: path.split(".").length - 1,
          name: it.name,
          description: it.description,
          category: it.category ?? prev?.category ?? null,
          unit: it.isLeaf ? it.unit : null,
          quantity: it.isLeaf ? num(it.quantity) : null,
          rate: it.isLeaf ? num(it.rate) : null,
          budgetQuantity: it.isLeaf ? prev?.budgetQuantity ?? num(it.quantity) : null,
          budgetRate: it.isLeaf ? num(it.budgetRate) ?? prev?.budgetRate ?? null : null,
          isLeaf: it.isLeaf,
        });
        if (prev) updated++;
        else created++;
        resolved.set(it.code, { id, path });
      }
      const excluded = (col: string) => sql.raw(`excluded.${col}`);
      for (let i = 0; i < rows.length; i += 500) {
        await tx
          .insert(boqItems)
          .values(rows.slice(i, i + 500))
          .onConflictDoUpdate({
            target: [boqItems.contractId, boqItems.code],
            set: {
              parentId: excluded("parent_id"),
              path: excluded("path"),
              depth: excluded("depth"),
              name: excluded("name"),
              description: excluded("description"),
              category: excluded("category"),
              unit: excluded("unit"),
              quantity: excluded("quantity"),
              rate: excluded("rate"),
              budgetQuantity: excluded("budget_quantity"),
              budgetRate: excluded("budget_rate"),
              isLeaf: excluded("is_leaf"),
            },
          });
      }
      await this.audit.record(ctx, { action: "import", entityType: "boq", entityId: projectId, after: { fileName: opts.fileName, created, updated, items: result.items.length }, source: "import" }, tx);
      return { created, updated, totalAmount: result.totalAmount };
    });
  }

  async update(
    ctx: RequestContext,
    projectId: string,
    itemId: string,
    input: { name?: string; description?: string | null; category?: string | null; unit?: string | null; quantity?: number | null; rate?: number | null; budgetQuantity?: number | null; budgetRate?: number | null },
  ) {
    await this.access.get(ctx, projectId);
    const item = await this.getItem(ctx, projectId, itemId);
    const numericFields = ["unit", "quantity", "rate", "budgetQuantity", "budgetRate"] as const;
    if (!item.isLeaf && numericFields.some((f) => input[f] !== undefined)) {
      throw new BadRequestException("This item has sub-items; edit the sub-items instead. Its totals are calculated.");
    }
    if (input.quantity !== undefined && input.quantity !== null) {
      const res = await this.db.execute(sql`select coalesce(sum(quantity), 0) as q from allocations where boq_item_id = ${itemId}`);
      const allocated = Number(res.rows[0]?.q ?? 0);
      if (input.quantity < allocated) throw new ConflictException(`Quantity cannot be less than the ${allocated} already assigned to locations`);
    }
    const set: Partial<typeof boqItems.$inferInsert> = {};
    if (input.name !== undefined) set.name = input.name;
    if (input.description !== undefined) set.description = input.description;
    if (input.category !== undefined) set.category = input.category;
    if (input.unit !== undefined) set.unit = input.unit;
    if (input.quantity !== undefined) set.quantity = num(input.quantity);
    if (input.rate !== undefined) set.rate = num(input.rate);
    if (input.budgetQuantity !== undefined) set.budgetQuantity = num(input.budgetQuantity);
    if (input.budgetRate !== undefined) set.budgetRate = num(input.budgetRate);
    if (item.status === "confirmed" && (set.quantity !== undefined || set.rate !== undefined)) set.status = "change_requested";
    const [row] = await this.db.update(boqItems).set(set).where(eq(boqItems.id, itemId)).returning();
    await this.audit.record(ctx, { action: "update", entityType: "boq_item", entityId: itemId, before: item, after: row });
    return row;
  }

  /** Adds an item, or a sub-item when parentId is given. A leaf that gets a sub-item becomes a parent. */
  async create(ctx: RequestContext, projectId: string, input: { parentId?: string | null; code?: string; name: string; unit?: string | null; quantity?: number | null; rate?: number | null }) {
    await this.access.get(ctx, projectId);
    const contract = await this.upstreamContract(ctx, projectId);
    const parent = input.parentId ? await this.getItem(ctx, projectId, input.parentId) : null;
    if (parent?.isLeaf) {
      const res = await this.db.execute(sql`select count(*)::int as n from allocations where boq_item_id = ${parent.id}`);
      if (Number(res.rows[0]?.n) > 0) throw new ConflictException("This item has quantities assigned to locations, so it cannot get sub-items");
    }
    const siblings = await this.db.select({ code: boqItems.code, sort: boqItems.sort }).from(boqItems).where(and(eq(boqItems.projectId, projectId), parent ? eq(boqItems.parentId, parent.id) : sql`${boqItems.parentId} is null`));
    const all = await this.db.select({ code: boqItems.code }).from(boqItems).where(eq(boqItems.contractId, contract.id));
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
      if (parent?.isLeaf) await tx.update(boqItems).set({ isLeaf: false, quantity: null, rate: null, unit: null, budgetQuantity: null, budgetRate: null }).where(eq(boqItems.id, parent.id));
      const maxSort = await tx.execute(sql`select coalesce(max(sort), 0) as m from boq_items where project_id = ${projectId}`);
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
          category: parent?.category ?? null,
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
      select count(*)::int as n from allocations a join boq_items b on b.id = a.boq_item_id
      where b.project_id = ${projectId} and b.path <@ ${item.path}::ltree
    `);
    if (Number(used.rows[0]?.n) > 0) throw new ConflictException("This item or a sub-item has quantities assigned to locations. Remove those first.");
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`delete from boq_items where project_id = ${projectId} and path <@ ${item.path}::ltree`);
      if (item.parentId) {
        const left = await tx.execute(sql`select count(*)::int as n from boq_items where parent_id = ${item.parentId}`);
        if (Number(left.rows[0]?.n) === 0) await tx.update(boqItems).set({ isLeaf: true }).where(eq(boqItems.id, item.parentId));
      }
      await this.audit.record(ctx, { action: "delete", entityType: "boq_item", entityId: itemId, before: item }, tx);
    });
  }

  /**
   * Draft to Confirmed (and back). Shortcut 4 in docs/shortcuts.md: a direct status change until the approval engine exists.
   * Confirming a parent confirms its sub-items.
   */
  async setStatus(ctx: RequestContext, projectId: string, itemIds: string[], status: "draft" | "confirmed") {
    await this.access.get(ctx, projectId);
    const items = await this.db.select().from(boqItems).where(and(eq(boqItems.projectId, projectId), eq(boqItems.tenantId, ctx.tenantId), inArray(boqItems.id, itemIds)));
    if (items.length !== itemIds.length) throw new NotFoundException("Some items were not found");
    let changed = 0;
    await this.db.transaction(async (tx) => {
      for (const it of items) {
        const res = await tx.execute(sql`update boq_items set status = ${status} where project_id = ${projectId} and path <@ ${it.path}::ltree and status <> ${status}`);
        changed += res.rowCount ?? 0;
      }
      await this.audit.record(ctx, { action: `status_${status}`, entityType: "boq_item", after: { itemIds, changed } }, tx);
    });
    return { changed };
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

  private async readOrBadRequest(file: Buffer, sheet?: string) {
    try {
      return await readWorkbook(file, sheet);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : "Could not read the file");
    }
  }

  private interpretOrBadRequest(rows: Parameters<typeof interpretRows>[0], headerRow: number, mapping: ColumnMapping) {
    try {
      return interpretRows(rows, headerRow, mapping);
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : "Could not read the rows");
    }
  }
}
