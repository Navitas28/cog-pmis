import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Tx } from "../approvals/approval-registry";
import { ApprovalsService } from "../approvals/approvals.service";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import type { RequestContext } from "../common/request-context";
import { childPath, newId } from "../common/tree";
import { today } from "../common/dates";
import { allocations, boqItems, boqRevisions, contracts, identities, locationNodes } from "../db/schema";
import { ProjectAccessService } from "../projects/project-access.service";
import { isContractConfirmed, pendingQuantities } from "../variations/variation-store";
import { decimal } from "../variations/variation-values";
import { VariationsService } from "../variations/variations.service";
import { BOQ_RECORD } from "./boq-approval";
import { type ColumnMapping, detectHeader, interpretRows, type ParsedItem, readWorkbook, type SheetData, suggestLocationColumns } from "./boq-excel";
import { seesField, type VariationLineInput, variationCode } from "@pmis/shared";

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
}

export interface ImportOptions {
  sheet?: string;
  headerRow: number;
  mapping: ColumnMapping;
  /** Column index (as text) to location node id, for quantity-per-location columns. */
  locationColumns?: Record<string, string>;
  /**
   * merge (default): rows update items with the same code and add new ones. replace: items not in the file are
   * removed too; only for a BOQ that is not confirmed. A confirmed BOQ never changes on import: the differences
   * become a draft variation (ADR 0012).
   */
  mode?: "merge" | "replace";
}

export const IMPORT_MODES = ["merge", "replace"] as const;

/** Statuses of items on the confirmed contract. They change only through variations (ADR 0012). */
const ON_CONTRACT = new Set(["confirmed", "cancelled", "proposed"]);
const VARIATION_ONLY = "is on the confirmed contract, so its description, unit, quantity and rate change only through a variation. Raise a variation instead.";

/** Items submitted for confirmation are locked until the approval is decided (ADR 0011). */
const WAITING = "This BOQ is waiting for approval, so its submitted items cannot change until it is decided.";

const num = (v: number | null | undefined) => (v === null || v === undefined ? null : String(v));
/** A number read from Excel as an exact decimal string with the column's scale. */
const fixed = (v: number, scale: number) => decimal.norm(v.toFixed(scale));
/** Whether a value read from the file differs from the stored one at the column's scale. Empty cells never differ. */
const differs = (file: number | null, stored: string | null, scale: number) => file !== null && decimal.cmp(fixed(file, scale), stored ?? "0") !== 0;

@Injectable()
export class BoqService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly audit: AuditService,
    private readonly approvals: ApprovalsService,
    private readonly variations: VariationsService,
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

  /** Step 1 of import: read the file, detect the header and suggest a column mapping. Nothing is saved. */
  async analyse(ctx: RequestContext, projectId: string, file: Buffer, sheet?: string) {
    await this.access.get(ctx, projectId);
    const wb = await this.readOrBadRequest(file, sheet);
    const header = detectHeader(wb.rows);
    const headerRow = header?.headerRow ?? 0;
    const width = Math.max(...wb.rows.slice(headerRow, headerRow + 50).map((r) => r.findLastIndex((c) => c !== null) + 1), 1);
    const mapping = header?.mapping ?? {};
    // Sample cells of the money columns follow field visibility like the preview does (ADR 0019): the role that
    // imports quantities without seeing rates does not get them back from the file's first rows.
    const hidden = new Set(
      (Object.entries(mapping) as [keyof typeof mapping, number][])
        .filter(([field]) => !seesField("boq_import_row", field, ctx.access.fields))
        .map(([, column]) => column),
    );
    // Quantity-per-location columns (Tower A, Podium ...): suggest the project location with the same name.
    const nodes = await this.db.select({ id: locationNodes.id, name: locationNodes.name, code: locationNodes.code }).from(locationNodes).where(and(eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId)));
    const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const locationColumns = header
      ? suggestLocationColumns(wb.rows, headerRow, mapping).map((c) => ({
          ...c,
          suggestedLocationId: nodes.find((n) => key(n.name) === key(c.header) || key(n.code) === key(c.header))?.id ?? null,
        }))
      : [];
    return {
      sheets: wb.sheets,
      sheet: wb.sheet,
      headerRow,
      headerDetected: !!header,
      /** False when there is no quantity or rate column: probably a budget or summary sheet, not a BOQ. */
      looksLikeBoq: mapping.quantity !== undefined || mapping.rate !== undefined,
      columns: Array.from({ length: width }, (_, i) => ({ index: i, header: wb.rows[headerRow]?.[i] === null ? null : String(wb.rows[headerRow]?.[i] ?? "") })),
      mapping,
      locationColumns,
      sampleRows: wb.rows.slice(headerRow + 1, headerRow + 9).map((r) => r.slice(0, width).map((cell, i) => (hidden.has(i) ? null : cell))),
    };
  }

  /** Step 2: interpret all rows with the chosen mapping and return per-row issues. Nothing is saved. */
  async preview(ctx: RequestContext, projectId: string, file: Buffer, opts: ImportOptions) {
    await this.access.get(ctx, projectId);
    await this.checkLocationColumns(ctx, projectId, opts.locationColumns);
    const wb = await this.readOrBadRequest(file, opts.sheet);
    const result = this.interpretOrBadRequest(wb, opts);
    const existing = await this.db
      .select({ code: boqItems.code, status: boqItems.status, isLeaf: boqItems.isLeaf, quantity: boqItems.quantity, rate: boqItems.rate })
      .from(boqItems)
      .where(and(eq(boqItems.projectId, projectId), eq(boqItems.tenantId, ctx.tenantId)));
    const existingCodes = new Set(existing.map((e) => e.code));
    const fileCodes = new Set(result.items.map((i) => i.code));
    const confirmed = existing.some((e) => ON_CONTRACT.has(e.status));
    const byCode = new Map(existing.map((e) => [e.code, e]));
    return {
      ...result,
      /** The BOQ is confirmed: the import creates a draft variation instead of changing items (ADR 0012). */
      confirmed,
      /** Confirmed items whose quantity or rate differs in the file: each difference becomes a variation line. */
      changedCount: confirmed
        ? result.items.filter((i) => {
            const e = byCode.get(i.code);
            return !!e && e.status === "confirmed" && e.isLeaf && i.isLeaf && (differs(i.quantity, e.quantity, 4) || differs(i.rate, e.rate, 2));
          }).length
        : 0,
      newCount: result.items.filter((i) => !existingCodes.has(i.code)).length,
      updateCount: result.items.filter((i) => existingCodes.has(i.code)).length,
      /** Items already in the project that this file does not mention. They are kept, so a re-coded file adds a second BOQ. */
      existingNotInFile: [...existingCodes].filter((c) => !fileCodes.has(c)).length,
      /** Allocations that will be created from location quantity columns. */
      allocationCount: result.items.reduce((a, i) => a + Object.keys(i.locationQuantities).filter((c) => opts.locationColumns?.[c]).length, 0),
    };
  }

  /**
   * Step 3: save. Rows are matched by item code, so uploading the same file again updates instead of duplicating.
   * Refuses to save while any row has an error. Every import is kept as a BOQ revision.
   * On a confirmed BOQ nothing on the contract changes: the differences become a draft variation (ADR 0012).
   */
  async commit(ctx: RequestContext, projectId: string, file: Buffer, opts: ImportOptions & { fileName?: string }) {
    const mode = opts.mode ?? "merge";
    await this.access.get(ctx, projectId);
    await this.checkLocationColumns(ctx, projectId, opts.locationColumns);
    const wb = await this.readOrBadRequest(file, opts.sheet);
    const result = this.interpretOrBadRequest(wb, opts);
    if (result.errorCount > 0) throw new BadRequestException(`Fix the ${result.errorCount} error(s) shown in the preview before importing`);
    if (result.items.length === 0) throw new BadRequestException("No BOQ items found in the file");

    const contract = await this.upstreamContract(ctx, projectId);
    return this.db.transaction(async (tx) => {
      const existing = await tx.select().from(boqItems).where(and(eq(boqItems.contractId, contract.id), eq(boqItems.tenantId, ctx.tenantId)));
      if (existing.some((e) => e.status === "requested")) throw new ConflictException(`${WAITING} Import again after the decision.`);
      if (await isContractConfirmed(tx, ctx.tenantId, contract.id)) {
        if (mode === "replace") throw new ConflictException("The BOQ is confirmed, so it cannot be replaced. Import without replacing: changes to confirmed items become a draft variation.");
        return this.importAsVariation(ctx, tx, projectId, contract.id, existing, result.items, { fileName: opts.fileName, sheet: wb.sheet, totalAmount: result.totalAmount, locationColumns: opts.locationColumns });
      }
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
      // Location quantity columns become allocations. Allocations of these items that have no progress are replaced;
      // items with reported progress keep their allocations untouched.
      let allocationsCreated = 0;
      const allocationsSkipped: string[] = [];
      const locCols = opts.locationColumns ?? {};
      const withLoc = rows.filter((r) => {
        const it = result.items.find((i) => i.code === r.code)!;
        return it.isLeaf && Object.keys(it.locationQuantities).some((c) => locCols[c]);
      });
      if (withLoc.length) {
        const ids = withLoc.map((r) => r.id!);
        // Allocations with reported progress, a frozen baseline or period history are records others depend on: keep them.
        const kept = await tx.execute(sql`
          select k.boq_item_id, bool_or(k.progressed) as progressed from (
            select a.boq_item_id,
                   exists (select 1 from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id) as progressed,
                   exists (select 1 from baseline_allocations bal where bal.allocation_id = a.id and bal.tenant_id = a.tenant_id)
                     or exists (select 1 from period_snapshots ps where ps.allocation_id = a.id and ps.tenant_id = a.tenant_id) as history
            from allocations a
            where a.tenant_id = ${ctx.tenantId} and a.boq_item_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
          ) k
          where k.progressed or k.history
          group by k.boq_item_id
        `);
        const locked = new Map(kept.rows.map((r: Record<string, unknown>) => [String(r.boq_item_id), r.progressed ? "progress" : "history"]));
        const replace = ids.filter((id) => !locked.has(id));
        if (replace.length) await tx.delete(allocations).where(inArray(allocations.boqItemId, replace));
        const allocRows: (typeof allocations.$inferInsert)[] = [];
        for (const r of withLoc) {
          const it = result.items.find((i) => i.code === r.code)!;
          if (locked.has(r.id!)) {
            allocationsSkipped.push(`${it.code}: ${locked.get(r.id!) === "progress" ? "progress already reported" : "part of a frozen baseline or a closed period"}`);
            continue;
          }
          const sum = Object.values(it.locationQuantities).reduce((a, b) => a + b, 0);
          if (it.quantity !== null && sum > it.quantity + 1e-6) {
            allocationsSkipped.push(`${it.code}: location quantities exceed the total`);
            continue;
          }
          for (const [col, q] of Object.entries(it.locationQuantities)) {
            const nodeId = locCols[col];
            if (nodeId) allocRows.push({ tenantId: ctx.tenantId, projectId, boqItemId: r.id!, locationNodeId: nodeId, quantity: String(q) });
          }
        }
        for (let i = 0; i < allocRows.length; i += 500) await tx.insert(allocations).values(allocRows.slice(i, i + 500));
        allocationsCreated = allocRows.length;
      }
      // Replace: items of the old file that the new one no longer has are removed, unless work depends on them.
      let removed = 0;
      if (mode === "replace") {
        const fileCodes = new Set(result.items.map((i) => i.code));
        const gone = existing.filter((e) => !fileCodes.has(e.code));
        if (gone.length) {
          const ids = gone.map((g) => g.id);
          const used = await tx.execute(sql`
            select distinct b.code from boq_items b join allocations a on a.boq_item_id = b.id and a.tenant_id = b.tenant_id
            where b.tenant_id = ${ctx.tenantId} and b.id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
              and (exists (select 1 from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id)
                or exists (select 1 from baseline_allocations bal where bal.allocation_id = a.id and bal.tenant_id = a.tenant_id)
                or exists (select 1 from period_snapshots ps where ps.allocation_id = a.id and ps.tenant_id = a.tenant_id))
            order by b.code
          `);
          if (used.rows.length) {
            const codes = (used.rows as { code: string }[]).map((r) => r.code);
            throw new ConflictException(`Items ${codes.slice(0, 5).join(", ")}${codes.length > 5 ? " and more" : ""} are not in the file but have reported progress, a frozen baseline or period history, so the BOQ cannot be replaced. Import without replacing, or add them to the file.`);
          }
          await tx.delete(boqItems).where(and(eq(boqItems.tenantId, ctx.tenantId), inArray(boqItems.id, ids)));
          removed = gone.length;
        }
      }
      const summary = { created, updated, removed, allocationsCreated, items: result.items.length };
      const revision = await this.recordRevision(ctx, tx, projectId, contract.id, { mode, fileName: opts.fileName, sheet: wb.sheet, summary, variationId: null });
      await this.audit.record(ctx, { action: "import", entityType: "boq", entityId: projectId, after: { fileName: opts.fileName, sheet: wb.sheet, mode, revision: revision.number, ...summary }, source: "import" }, tx);
      return { mode, created, updated, removed, allocationsCreated, allocationsSkipped, skipped: [] as string[], variation: null, revision, totalAmount: result.totalAmount };
    });
  }

  /**
   * Re-import of a confirmed BOQ (ADR 0012): items on the contract never change. Quantity and rate differences on
   * confirmed items and items new in the file become lines of one draft variation; draft items left over from before
   * confirmation are updated as usual. Budget rates (internal, not on the contract) are updated.
   */
  private async importAsVariation(
    ctx: RequestContext,
    tx: Tx,
    projectId: string,
    contractId: string,
    existing: (typeof boqItems.$inferSelect)[],
    items: ParsedItem[],
    opts: { fileName?: string; sheet: string; totalAmount: number; locationColumns?: Record<string, string> },
  ) {
    const byCode = new Map(existing.map((e) => [e.code, e]));
    const fileByCode = new Map(items.map((i) => [i.code, i]));
    const lines: VariationLineInput[] = [];
    const skipped: string[] = [];
    let updated = 0;
    const effectiveDate = today();
    // Changes already waiting on submitted variations count as the item's value, so an import never repeats them.
    const pending = await pendingQuantities(tx, ctx.tenantId, projectId);
    const pendingRates = new Map(
      (
        (
          await tx.execute(sql`
            select l.boq_item_id, coalesce(l.approved_rate, l.proposed_rate)::text as rate
            from variation_lines l join variations v on v.id = l.variation_id and v.tenant_id = l.tenant_id
            where l.tenant_id = ${ctx.tenantId} and v.project_id = ${projectId} and v.status = 'submitted' and l.kind = 'rate' and l.status = 'proposed'
            order by v.submitted_at, l.sort
          `)
        ).rows as { boq_item_id: string; rate: string }[]
      ).map((r) => [r.boq_item_id, r.rate]),
    );
    for (const it of items) {
      const prev = byCode.get(it.code);
      if (prev) {
        if (prev.status === "draft") {
          await tx
            .update(boqItems)
            .set({
              name: it.name,
              description: it.description,
              ...(prev.isLeaf && it.isLeaf ? { unit: it.unit, quantity: num(it.quantity), rate: num(it.rate), budgetRate: num(it.budgetRate) ?? prev.budgetRate } : {}),
            })
            .where(and(eq(boqItems.id, prev.id), eq(boqItems.tenantId, ctx.tenantId)));
          updated++;
          continue;
        }
        if (!prev.isLeaf || !it.isLeaf) continue;
        if (prev.status !== "confirmed") {
          if (differs(it.quantity, prev.quantity, 4) || differs(it.rate, prev.rate, 2)) skipped.push(`${it.code}: ${prev.status === "cancelled" ? "cancelled" : "waiting on a variation"}, so it was not changed`);
          continue;
        }
        const expected = decimal.add(prev.quantity ?? "0", pending.get(prev.id)?.net ?? "0");
        if (differs(it.quantity, expected, 4)) lines.push({ kind: "quantity", boqItemId: prev.id, quantityChange: decimal.sub(fixed(it.quantity!, 4), expected) });
        if (differs(it.rate, pendingRates.get(prev.id) ?? prev.rate, 2)) lines.push({ kind: "rate", boqItemId: prev.id, rate: fixed(it.rate!, 2), effectiveDate });
        if (it.budgetRate !== null && differs(it.budgetRate, prev.budgetRate, 2)) {
          await tx.update(boqItems).set({ budgetRate: fixed(it.budgetRate, 2) }).where(and(eq(boqItems.id, prev.id), eq(boqItems.tenantId, ctx.tenantId)));
        }
        continue;
      }
      if (!it.isLeaf) continue;
      // A new item goes under its nearest group that is already in the BOQ.
      let parentCode = it.parentCode;
      while (parentCode && !byCode.has(parentCode)) parentCode = fileByCode.get(parentCode)?.parentCode ?? null;
      const parent = parentCode ? byCode.get(parentCode)! : null;
      if (parent?.isLeaf) {
        skipped.push(`${it.code}: ${parent.code} has its own quantity, so a new item cannot go under it`);
        continue;
      }
      if (it.quantity === null || it.quantity <= 0 || it.rate === null || !it.unit) {
        skipped.push(`${it.code}: a new item needs a unit, a quantity and a rate`);
        continue;
      }
      lines.push({ kind: "new_item", parentItemId: parent?.id ?? null, code: it.code, name: it.name, unit: it.unit, quantity: fixed(it.quantity, 4), rate: fixed(it.rate, 2) });
    }
    if (Object.keys(opts.locationColumns ?? {}).length) skipped.push("Location quantity columns were not used: assign confirmed items to locations in the BOQ screen");
    let variation: { id: string; number: number; code: string; lineCount: number } | null = null;
    if (lines.length) {
      const id = await this.variations.createTx(
        ctx,
        tx,
        projectId,
        {
          title: `Changes from ${opts.fileName ?? "a BOQ import"}`,
          reason: "other",
          description: `Created by importing ${opts.fileName ?? "a BOQ file"}${opts.sheet ? ` (sheet ${opts.sheet})` : ""}: the differences from the confirmed BOQ. Check them, then submit for approval.`,
          lines,
        },
        "import",
      );
      const [v] = await tx.execute(sql`select number from variations where id = ${id} and tenant_id = ${ctx.tenantId}`).then((r) => r.rows as { number: number }[]);
      variation = { id, number: v!.number, code: variationCode(v!.number), lineCount: lines.length };
    }
    const summary = { created: 0, updated, removed: 0, variationLines: lines.length, items: items.length };
    const mode = variation ? "variation" : "merge";
    const revision = await this.recordRevision(ctx, tx, projectId, contractId, { mode, fileName: opts.fileName, sheet: opts.sheet, summary, variationId: variation?.id ?? null });
    await this.audit.record(ctx, { action: "import", entityType: "boq", entityId: projectId, after: { fileName: opts.fileName, sheet: opts.sheet, mode, revision: revision.number, ...summary }, source: "import" }, tx);
    return { mode, created: 0, updated, removed: 0, allocationsCreated: 0, allocationsSkipped: [] as string[], skipped, variation, revision, totalAmount: opts.totalAmount };
  }

  private async recordRevision(
    ctx: RequestContext,
    tx: Tx,
    projectId: string,
    contractId: string,
    r: { mode: string; fileName?: string; sheet: string; summary: Record<string, number>; variationId: string | null },
  ) {
    await tx.execute(sql`select id from contracts where id = ${contractId} and tenant_id = ${ctx.tenantId} for update`);
    const next = await tx.execute(sql`select coalesce(max(number), 0) + 1 as n from boq_revisions where contract_id = ${contractId} and tenant_id = ${ctx.tenantId}`);
    const [row] = await tx
      .insert(boqRevisions)
      .values({
        tenantId: ctx.tenantId,
        projectId,
        contractId,
        number: Number((next.rows[0] as { n: number }).n),
        mode: r.mode,
        fileName: r.fileName ?? null,
        sheet: r.sheet,
        summary: r.summary,
        variationId: r.variationId,
        createdBy: ctx.identityId,
      })
      .returning({ id: boqRevisions.id, number: boqRevisions.number });
    return row!;
  }

  /** Every BOQ import of the project, newest first. */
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
        createdAt: boqRevisions.createdAt,
        createdBy: identities.name,
      })
      .from(boqRevisions)
      .leftJoin(identities, eq(identities.id, boqRevisions.createdBy))
      .where(and(eq(boqRevisions.projectId, projectId), eq(boqRevisions.tenantId, ctx.tenantId)))
      .orderBy(desc(boqRevisions.number));
    return rows;
  }

  async update(
    ctx: RequestContext,
    projectId: string,
    itemId: string,
    input: { name?: string; description?: string | null; category?: string | null; unit?: string | null; quantity?: number | null; rate?: number | null; budgetQuantity?: number | null; budgetRate?: number | null },
  ) {
    await this.access.get(ctx, projectId);
    const item = await this.getItem(ctx, projectId, itemId);
    const contractFields = ["name", "description", "unit", "quantity", "rate"] as const;
    if (item.status === "requested" && contractFields.some((f) => input[f] !== undefined)) throw new ConflictException(WAITING);
    if (ON_CONTRACT.has(item.status) && contractFields.some((f) => input[f] !== undefined)) throw new ConflictException(`${item.code} ${VARIATION_ONLY}`);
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
    const [row] = await this.db.update(boqItems).set(set).where(eq(boqItems.id, itemId)).returning();
    await this.audit.record(ctx, { action: "update", entityType: "boq_item", entityId: itemId, before: item, after: row });
    return row;
  }

  /** Adds an item, or a sub-item when parentId is given. A leaf that gets a sub-item becomes a parent. */
  async create(ctx: RequestContext, projectId: string, input: { parentId?: string | null; code?: string; name: string; unit?: string | null; quantity?: number | null; rate?: number | null }) {
    await this.access.get(ctx, projectId);
    const contract = await this.upstreamContract(ctx, projectId);
    if (await isContractConfirmed(this.db, ctx.tenantId, contract.id)) {
      throw new ConflictException("The BOQ is confirmed, so new items are added through a variation, as non-tendered items. Raise a variation instead.");
    }
    const parent = input.parentId ? await this.getItem(ctx, projectId, input.parentId) : null;
    if (parent?.status === "requested") throw new ConflictException(WAITING);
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
      await tx.execute(sql`delete from boq_items where project_id = ${projectId} and path <@ ${item.path}::ltree`);
      if (item.parentId) {
        const left = await tx.execute(sql`select count(*)::int as n from boq_items where parent_id = ${item.parentId}`);
        if (Number(left.rows[0]?.n) === 0) await tx.update(boqItems).set({ isLeaf: true }).where(eq(boqItems.id, item.parentId));
      }
      await this.audit.record(ctx, { action: "delete", entityType: "boq_item", entityId: itemId, before: item }, tx);
    });
  }

  /**
   * Submits every draft item of the BOQ for confirmation through the approval engine (ADR 0011). The items wait as
   * Requested until the decision; see BoqApproval.
   */
  async submitForApproval(ctx: RequestContext, projectId: string, note?: string) {
    await this.access.get(ctx, projectId);
    const contract = await this.db.query.contracts.findFirst({
      where: and(eq(contracts.projectId, projectId), eq(contracts.tenantId, ctx.tenantId), eq(contracts.direction, "upstream")),
      orderBy: asc(contracts.createdAt),
    });
    if (!contract) throw new ConflictException("Nothing to submit: this project has no BOQ yet.");
    return this.approvals.submit(ctx, { recordType: BOQ_RECORD, projectId, recordId: contract.id, note });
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

  private async checkLocationColumns(ctx: RequestContext, projectId: string, cols?: Record<string, string>) {
    const ids = [...new Set(Object.values(cols ?? {}))];
    if (!ids.length) return;
    const found = await this.db.select({ id: locationNodes.id }).from(locationNodes).where(and(eq(locationNodes.projectId, projectId), eq(locationNodes.tenantId, ctx.tenantId), inArray(locationNodes.id, ids)));
    if (found.length !== ids.length) throw new BadRequestException("A location chosen for a quantity column does not belong to this project");
  }

  private interpretOrBadRequest(wb: SheetData, opts: ImportOptions) {
    try {
      return interpretRows(wb.rows, opts.headerRow, opts.mapping, { texts: wb.texts, locationColumns: Object.keys(opts.locationColumns ?? {}).map(Number) });
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : "Could not read the rows");
    }
  }
}
