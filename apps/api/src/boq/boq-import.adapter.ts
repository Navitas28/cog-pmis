import { Injectable } from "@nestjs/common";
import { BOQ_ITEM_DEFINITION, categoriesOf, decimal, type EntityDefinition, inSentence, isBlocking, stagesFor, type VariationLineInput, variationCode } from "@pmis/shared";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { childPath, newId } from "../common/tree";
import { allocations, boqItems, boqRevisions, contracts, importBatches, importBatchRows, locationNodes, variations } from "../db/schema";
import { type BatchRecords, type DbOrTx, type ExistingRecord, type ImportAdapter, type ImportScope, type PlannedRow, RegisterImportAdapter, type SourceRow, type Tx } from "../imports/adapter";
import { headerCells, type ValidatedRow } from "../imports/engine";
import type { ImportTable } from "../imports/readers/reader";
import { uuidArray } from "../imports/sql";
import { isContractConfirmed, pendingQuantities, upstreamContract } from "../variations/variation-store";
import { VariationsService } from "../variations/variations.service";
import { assignable } from "./allocation-rules";
import { stagedProgress } from "./boq-category";
import { amountColumn, isLocationField, LOCATION_FIELD_PREFIX, readBoqRows, withLocationFields } from "./boq-import-rows";
import { savedPairs } from "./saved-pairs";

/** Fields of an item on the confirmed contract that change only through a variation (ADR 0012). */
const CONTRACT_FIELDS = ["name", "description", "unit", "quantity", "rate", "parentCode"];
/** Fields only leaf items carry; a parent's are empty. */
const LEAF_FIELDS = ["unit", "quantity", "rate", "budgetQuantity", "budgetRate"];
/** Plain columns an import writes, by field key. */
const COLUMNS = ["code", "name", "description", "category", "unit", "quantity", "rate", "budgetQuantity", "budgetRate"] as const;

const waiting = (label: ImportScope["label"]) => `This ${label("boq", "one")} is waiting for approval, so its submitted ${inSentence(label("boq_item", "many"))} cannot change until it is decided. Import again after the decision.`;

/** Where a confirmed BOQ's changes go, in the dry run's notes; the commit puts in the variation's number. */
const TO_DRAFT = (scope: ImportScope) => `a draft ${inSentence(scope.label("variation", "one"))}`;

/** Why an item with allocations cannot become a group. */
const hasAllocations = (scope: ImportScope, code: string) =>
  `${code} has quantities assigned to ${inSentence(scope.label("location", "many"))}, so it cannot get ${inSentence(scope.label("sub_item", "many"))}. Remove its allocations first.`;

const text = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));
const keyOf = (code: unknown) => String(code ?? "").trim().toLowerCase();
const num = (v: unknown) => (v === null || v === undefined ? null : decimal.norm(String(v)));

/** An item of the BOQ as the import works on it. */
interface ItemRow {
  id: string;
  code: string;
  parentId: string | null;
  path: string;
  depth: number;
  sort: number;
  status: string;
  isLeaf: boolean;
  quantity: string | null;
  rate: string | null;
}

/** An allocation as the rules see it. */
interface AllocationState {
  itemId: string;
  nodeCode: string;
  quantity: string;
  plain: boolean;
  /** Why it cannot change, or null. */
  locked: string | null;
}

/** What a confirmed BOQ's re-import changes: the lines of one draft variation (ADR 0012). */
interface VariationContext {
  pending: Map<string, { net: string }>;
  pendingRates: Map<string, string>;
  /** Today at the site: the effective date of a rate change the import proposes. */
  today: string;
}

/**
 * Imports BOQ items (domain model 10.2, 20.2) of a project, matched by code (ADR 0021). The sheet is read the way
 * contractors write BOQs (boq-import-rows.ts): codes split over columns, descriptions over several rows, totals and
 * notes between items, quantities per location. Parents come from the codes (1.2 under 1, A1 under A, EXV-1 under
 * EXV-000) or a parent code column; quantities per location become the item's allocations there.
 *
 * A confirmed BOQ never changes on import (ADR 0012): differences in quantity and rate of confirmed items and new
 * items become lines of one draft variation; the internal budget still updates. Every committed batch is kept as a
 * BOQ revision.
 */
@Injectable()
@RegisterImportAdapter()
export class BoqImportAdapter implements ImportAdapter {
  readonly entity = "boq_item" as const;

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly variations: VariationsService,
  ) {}

  /** The BOQ item definition with a quantity column per location of the project. */
  async definition(scope: Omit<ImportScope, "definition">): Promise<EntityDefinition> {
    const nodes = await this.db
      .select({ code: locationNodes.code, name: locationNodes.name })
      .from(locationNodes)
      .where(and(eq(locationNodes.tenantId, scope.ctx.tenantId), eq(locationNodes.projectId, scope.project!.id)))
      .orderBy(asc(locationNodes.path));
    return withLocationFields(BOQ_ITEM_DEFINITION, nodes, "Quantity per {location}");
  }

  /**
   * The project's items. A draft item a person paired with a row of the file whose code differs (plan C7) is loaded
   * under the row's code, and its sub-items under it as their parent, so the engine matches the row to the item; the
   * item keeps its own code (activities name it by that code).
   */
  async load(scope: ImportScope, db: DbOrTx): Promise<ExistingRecord[]> {
    const contract = await upstreamContract(db, scope.ctx.tenantId, scope.project!.id);
    if (!contract) return [];
    const alias = await this.aliases(scope, db);
    const res = await db.execute(sql`
      select b.id, b.code, b.name, b.description, b.category, b.unit, b.quantity, b.rate, b.budget_quantity, b.budget_rate,
             b.status, b.is_leaf, b.parent_id, p.code as parent_code
      from boq_items b left join boq_items p on p.id = b.parent_id and p.tenant_id = b.tenant_id
      where b.tenant_id = ${scope.ctx.tenantId} and b.contract_id = ${contract.id}
    `);
    const located = await db.execute(sql`
      select a.boq_item_id, n.code, sum(a.quantity)::text as quantity
      from allocations a join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      where a.tenant_id = ${scope.ctx.tenantId} and a.project_id = ${scope.project!.id}
        and a.layer is null and a.from_chainage is null and a.to_chainage is null and a.side is null
      group by a.boq_item_id, n.code
    `);
    const at = new Map<string, Record<string, string>>();
    for (const r of located.rows as { boq_item_id: string; code: string; quantity: string }[]) {
      at.set(r.boq_item_id, { ...(at.get(r.boq_item_id) ?? {}), [`${LOCATION_FIELD_PREFIX}${r.code}`]: decimal.norm(r.quantity) });
    }
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      values: {
        code: alias.get(String(r.id)) ?? String(r.code),
        name: String(r.name),
        description: text(r.description),
        category: text(r.category),
        unit: text(r.unit),
        quantity: num(r.quantity),
        rate: num(r.rate),
        budgetQuantity: num(r.budget_quantity),
        budgetRate: num(r.budget_rate),
        parentCode: (r.parent_id ? alias.get(String(r.parent_id)) : undefined) ?? text(r.parent_code),
        status: String(r.status),
        isLeaf: Boolean(r.is_leaf),
        ...at.get(String(r.id)),
      },
    }));
  }

  read(scope: ImportScope, input: { table: ImportTable; headerRow: number; mapping: Record<string, number>; existing: readonly ExistingRecord[] }): SourceRow[] {
    const headers = headerCells(input.table, input.headerRow);
    const amount = amountColumn(scope.definition, headers, scope.label, scope.ctx.access.fields);
    // A column the person mapped to another field is not the amount.
    const free = amount !== null && !Object.values(input.mapping).includes(amount) ? amount : null;
    return readBoqRows({ ...input, amountColumn: free, label: scope.label });
  }

  /**
   * One note for the whole file when leaf items of it will have no category (domain model 9.2): their progress is
   * recorded by the default stage list only, which is easy to miss until someone records progress. An empty category
   * cell keeps the saved category, so an item's category is the file's or else the saved one.
   */
  prepare(scope: ImportScope, rows: (ValidatedRow & { row: Record<string, unknown> })[], existing: ExistingRecord[]): string[] {
    const categories = scope.pack ? categoriesOf(scope.pack) : [];
    if (!categories.length) return [];
    const saved = new Map(existing.map((e) => [keyOf(e.values.code), e]));
    const parents = new Set<string>();
    for (const r of rows) if (text(r.row.parentCode)) parents.add(keyOf(r.row.parentCode));
    const inFile = new Set(rows.map((r) => keyOf(r.row.code)));
    for (const e of existing) if (!inFile.has(keyOf(e.values.code)) && text(e.values.parentCode)) parents.add(keyOf(e.values.parentCode));
    const missing = rows.filter((r) => !parents.has(keyOf(r.row.code)) && !text(r.row.category) && !text(saved.get(keyOf(r.row.code))?.values.category)).length;
    if (!missing) return [];
    const label = scope.label;
    const one = missing === 1;
    const stages = stagesFor(scope.pack!, null)
      .map((st) => label(st.key, "one"))
      .join(" / ");
    return [
      `${missing} ${inSentence(label("boq_item", one ? "one" : "many"))} ${one ? "has" : "have"} no ${inSentence(label("category", "one"))}, so ${one ? "its" : "their"} progress uses ${stages}. ` +
        `Set it in a ${label("category", "one")} column (${categories.map((k) => label(k, "one")).join(", ")}) or on the ${label("boq", "one")} screen.`,
    ];
  }

  /**
   * The rules on the BOQ as it would be after the import: no change while it waits for approval; parents exist (in
   * the BOQ or the file) and are not under their own items; an item with allocations or its own quantity does not
   * silently become a group; quantities per location fit the item and leave allocations with work on them alone;
   * on a confirmed BOQ, changes become variation lines instead (ADR 0012). A failed row is not imported, so the rules
   * run again without it until no further row fails.
   */
  async check(scope: ImportScope, rows: PlannedRow[], existing: ExistingRecord[], db: DbOrTx): Promise<void> {
    const tenantId = scope.ctx.tenantId;
    const item = scope.label("boq_item", "one");
    const fail = (row: PlannedRow, field: string, message: string) => row.issues.push({ field, column: null, message });
    const note = (row: PlannedRow, field: string, message: string) => row.issues.push({ field, column: null, message, level: "warning" });

    if (existing.some((e) => e.values.status === "requested")) {
      for (const r of rows) if (r.action === "create" || r.action === "update") fail(r, "", waiting(scope.label));
      return;
    }
    const contract = await upstreamContract(db, tenantId, scope.project!.id);
    const confirmed = !!contract && (await isContractConfirmed(db, tenantId, contract.id));
    const byCode = new Map(existing.map((e) => [keyOf(e.values.code), e]));
    const parentOf = (r: PlannedRow) => text("parentCode" in r.row ? r.row.parentCode : r.existing?.parentCode);

    // A category change of an item with progress recorded by stage is confirmed by a person on the BOQ screen, never
    // made by a file (domain model 12.3).
    const recategorised = rows.filter((r) => r.action === "update" && r.recordId && "category" in r.values);
    const staged = await stagedProgress(db, tenantId, recategorised.map((r) => r.recordId!));
    for (const r of recategorised) {
      const n = staged.get(r.recordId!);
      if (!n) continue;
      const updates = `${n} ${inSentence(scope.label("progress_entry", n === 1 ? "one" : "many"))}`;
      fail(
        r,
        "category",
        `${r.existing?.code} has ${updates} recorded by ${inSentence(scope.label("stage", "one"))}, so its ${inSentence(scope.label("category", "one"))} is not changed by a file. Change it on the ${scope.label("boq", "one")} screen, which asks you to confirm it.`,
      );
    }

    // Allocations of the rows' items and of the items they name as parents (a leaf with allocations gets no sub-items).
    const named = new Set(rows.flatMap((r) => (parentOf(r) ? [keyOf(parentOf(r))] : [])));
    const allocated = await this.allocationsOf(scope, db, [...new Set([...rows.flatMap((r) => (r.recordId ? [r.recordId] : [])), ...existing.filter((e) => named.has(keyOf(e.values.code))).map((e) => e.id)])]);
    for (;;) {
      const live = rows.filter((r) => !r.issues.some(isBlocking));
      const inFile = new Map(live.map((r) => [keyOf(r.row.code ?? r.existing?.code), r]));
      const children = new Map<string, PlannedRow[]>();
      for (const r of live) {
        const p = parentOf(r);
        if (p) children.set(keyOf(p), [...(children.get(keyOf(p)) ?? []), r]);
      }
      let failed = false;
      for (const r of live) {
        const code = String(r.row.code ?? r.existing?.code);
        const parentCode = parentOf(r);
        if (parentCode && !inFile.has(keyOf(parentCode)) && !byCode.has(keyOf(parentCode))) {
          fail(r, "parentCode", `Parent code ${parentCode} is neither in the ${scope.label("boq", "one")} nor a row of this file that can be imported.`);
        } else if (parentCode) {
          // Walk up from the parent: meeting the item again means it would sit under itself.
          let up: string | null = parentCode;
          for (let i = 0; up && i < 10_000; i++) {
            if (keyOf(up) === keyOf(code)) {
              fail(r, "parentCode", `${code} cannot be placed under itself or an ${item.toLowerCase()} below it.`);
              break;
            }
            const next: PlannedRow | undefined = inFile.get(keyOf(up));
            up = next ? parentOf(next) : text(byCode.get(keyOf(up))?.values.parentCode);
          }
        }
        // An existing leaf that gets sub-items becomes a group: it must have no allocations.
        const record = byCode.get(keyOf(code));
        const kids = (children.get(keyOf(code)) ?? []).filter((c) => c.action === "create" || c.action === "update");
        if (record?.values.isLeaf && kids.length && allocated.some((a) => a.itemId === record.id)) {
          for (const c of kids) fail(c, "parentCode", hasAllocations(scope, code));
        }
        // A leaf that the file empties as a group but whose sub-items cannot be imported would lose its quantity.
        if (record?.values.isLeaf && !kids.length && "quantity" in r.values && r.values.quantity === null && record.values.quantity !== null) {
          fail(r, "quantity", `${code} would lose its quantity: its ${inSentence(scope.label("sub_item", "many"))} in the file cannot be imported. Fix their rows first.`);
        }
        if (r.issues.some(isBlocking)) failed = true;
      }
      // Items not in the file that get sub-items from it.
      for (const [parent, kids] of children) {
        const record = byCode.get(parent);
        if (!record?.values.isLeaf || inFile.has(parent)) continue;
        const writing = kids.filter((c) => c.action === "create" || c.action === "update");
        if (!writing.length) continue;
        const reason = allocated.some((a) => a.itemId === record.id)
          ? hasAllocations(scope, String(record.values.code))
          : LEAF_FIELDS.some((f) => record.values[f] !== null && record.values[f] !== undefined)
            ? `${record.values.code} has its own quantity and rate. Add it to the file with them empty to give it ${inSentence(scope.label("sub_item", "many"))}.`
            : null;
        if (!reason) continue;
        for (const c of writing) fail(c, "parentCode", reason);
        failed = true;
      }
      if (!failed) break;
    }
    if (confirmed) {
      await this.checkConfirmed(scope, rows.filter((r) => !r.issues.some(isBlocking)), existing, db);
      // On a confirmed BOQ only items already in it are parents: a new group is not added.
      for (const r of rows) {
        if (r.issues.some(isBlocking) || r.writtenElsewhere || (r.action !== "create" && r.action !== "update") || !("parentCode" in r.values)) continue;
        const p = text(r.values.parentCode);
        if (p && !byCode.has(keyOf(p))) fail(r, "parentCode", `Parent code ${p} is not in the confirmed ${scope.label("boq", "one")}; new groups are added through a ${inSentence(scope.label("variation", "one"))}.`);
      }
      return;
    }

    // Leaves that become groups lose their own quantity and rate, written by their row so a revert brings them back.
    const live = rows.filter((r) => !r.issues.some(isBlocking));
    const parentsNow = new Set(live.filter((r) => r.action === "create" || r.action === "update").flatMap((r) => (parentOf(r) ? [keyOf(parentOf(r))] : [])));
    for (const r of live) {
      const record = byCode.get(keyOf(r.row.code ?? r.existing?.code));
      if (record?.values.isLeaf && parentsNow.has(keyOf(record.values.code))) for (const f of LEAF_FIELDS) if (record.values[f] !== null && record.values[f] !== undefined) forceValue(r, f, null);
    }

    // A draft paired with a row whose code differs keeps its own name, which the schedule's people know it by; the
    // row's text becomes its description unless the one it has says more.
    const paired = new Set((await savedPairs(db, tenantId, scope.batchId)).map((p) => p.recordId));
    for (const r of live) {
      if (!r.recordId || !paired.has(r.recordId) || (r.action !== "update" && r.action !== "skip")) continue;
      const fileName = text(r.row.name);
      if (!fileName || !("name" in r.values) || keyOf(fileName) === keyOf(r.existing?.name)) continue;
      dropFields(r, ["name"]);
      const wanted = [fileName, text(r.row.description)].filter(Boolean).join("\n");
      const current = text(r.existing?.description);
      if (current && current.length >= wanted.length) {
        if ("description" in r.values) dropFields(r, ["description"]);
      } else {
        forceValue(r, "description", wanted);
        r.row.description = wanted;
      }
      settleEmpty(r);
    }
    // An item's first quantity starts its budget quantity too, as for a new item (domain model 10.2).
    for (const r of live) {
      if (r.action !== "update" || !r.existing || !("quantity" in r.values) || "budgetQuantity" in r.row) continue;
      if (r.existing.quantity !== null || r.existing.budgetQuantity !== null || text(r.values.quantity) === null) continue;
      forceValue(r, "budgetQuantity", r.values.quantity);
      r.row.budgetQuantity = r.values.quantity;
    }

    // Quantities per location, and quantities that would fall below what is assigned.
    for (const r of rows) {
      if (r.issues.some(isBlocking) || (r.action !== "create" && r.action !== "update")) continue;
      const locs = Object.keys(r.values).filter(isLocationField);
      const mine = r.recordId ? allocated.filter((a) => a.itemId === r.recordId) : [];
      for (const k of locs) {
        const nodeCode = k.slice(LOCATION_FIELD_PREFIX.length);
        const locked = mine.find((a) => a.plain && keyOf(a.nodeCode) === keyOf(nodeCode) && a.locked);
        if (locked) {
          dropFields(r, [k]);
          note(r, k, `The quantity at ${nodeCode} was kept: ${locked.locked}.`);
        }
      }
      const quantity = "quantity" in r.row ? text(r.row.quantity) : text(r.existing?.quantity);
      const changes = Object.keys(r.values).filter(isLocationField);
      if (!changes.length && !("quantity" in r.values)) continue;
      const kept = mine.filter((a) => !(a.plain && changes.some((k) => keyOf(k.slice(LOCATION_FIELD_PREFIX.length)) === keyOf(a.nodeCode))));
      const total = decimal.sum([...kept.map((a) => a.quantity), ...changes.map((k) => text(r.values[k]) ?? "0")]);
      if (decimal.cmp(total, "0") <= 0) continue;
      // The rule of assigning on screen (allocation-rules.ts): never more placed than the item's quantity. A draft
      // BOQ has no variations waiting.
      if (quantity === null || decimal.cmp(total, assignable(quantity, null)) > 0) {
        if (changes.length) {
          dropFields(r, changes);
          note(r, changes[0]!, `Quantities per ${scope.label("location", "one").toLowerCase()} add up to ${decimal.sum(changes.map((k) => text(r.row[k]) ?? "0"))}, more than the quantity${quantity === null ? "" : ` ${quantity}`}, so they were not imported.`);
        }
        const left = decimal.sum(kept.map((a) => a.quantity));
        if ("quantity" in r.values && decimal.cmp(left, "0") > 0 && (quantity === null || decimal.cmp(left, quantity) > 0)) {
          fail(r, "quantity", `Quantity cannot be less than the ${left} already assigned to ${scope.label("location", "many").toLowerCase()}.`);
        }
      }
      settleEmpty(r);
    }
  }

  async apply(scope: ImportScope, tx: Tx, rows: PlannedRow[]): Promise<void> {
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    const contract = await this.contract(tx, scope);
    const confirmed = await isContractConfirmed(tx, tenantId, contract.id);
    const [batch] = await tx.select({ fileName: importBatches.fileName, sheet: importBatches.sheet }).from(importBatches).where(and(eq(importBatches.id, scope.batchId), eq(importBatches.tenantId, tenantId)));

    const items = await this.items(tx, tenantId, contract.id);
    const byCode = new Map(items.map((i) => [keyOf(i.code), i]));
    // Paired drafts are parents under the codes of their rows too.
    for (const [id, code] of await this.aliases(scope, tx)) {
      const it = items.find((i) => i.id === id);
      if (it) byCode.set(keyOf(code), it);
    }

    let variation: { id: string; number: number; lines: number } | null = null;
    const lines: VariationLineInput[] = [];
    if (confirmed) {
      const ctx = await this.variationContext(scope, tx);
      for (const r of rows) {
        const it = r.recordId ? items.find((i) => i.id === r.recordId) : undefined;
        if (r.action === "update" && it?.status === "confirmed" && it.isLeaf) lines.push(...lineChanges(it, r.row, ctx));
        if (r.action === "create" && r.writtenElsewhere) {
          const parent = text(r.values.parentCode) ? byCode.get(keyOf(r.values.parentCode)) : undefined;
          lines.push({ kind: "new_item", parentItemId: parent?.id ?? null, code: String(r.row.code), name: String(r.row.name), unit: String(r.row.unit), quantity: String(r.row.quantity), rate: String(r.row.rate) });
        }
      }
      if (lines.length) {
        const file = batch?.fileName ?? `a ${scope.label("boq", "one")} file`;
        const id = await this.variations.createTx(
          scope.ctx,
          tx,
          projectId,
          {
            title: `Changes from ${file}`.slice(0, 200),
            reason: "other",
            description: `Created by importing ${file}${batch?.sheet ? ` (sheet ${batch.sheet})` : ""}: the differences from the confirmed ${scope.label("boq", "one")}. Check them, then submit for approval.`,
            lines,
          },
          "import",
        );
        const [v] = await tx.select({ number: variations.number }).from(variations).where(and(eq(variations.id, id), eq(variations.tenantId, tenantId)));
        variation = { id, number: v!.number, lines: lines.length };
        // The rows' notes name the variation now that it has a number.
        for (const r of rows) for (const i of r.issues) if (i.level === "warning") i.message = i.message.replace(TO_DRAFT(scope), `draft ${inSentence(scope.label("variation", "one"))} ${variationCode(v!.number)}`);
      }
    }

    // Items: creates and updates written in one upsert per 500 rows, then the tree's paths, depths and leaves.
    let sort = items.reduce((m, i) => Math.max(m, i.sort), 0);
    const full = new Map((await tx.select().from(boqItems).where(and(eq(boqItems.tenantId, tenantId), eq(boqItems.contractId, contract.id)))).map((r) => [r.id, r]));
    const parentCodes = new Map<string, string | null>();
    let created = 0;
    let updated = 0;
    for (const r of rows) {
      if (r.writtenElsewhere) continue;
      const v = r.values;
      if (r.action === "create") {
        const id = newId();
        r.recordId = id;
        const quantity = text(v.quantity);
        full.set(id, {
          id,
          tenantId,
          projectId,
          contractId: contract.id,
          parentId: null,
          path: "",
          depth: 0,
          sort: ++sort,
          code: String(v.code),
          name: String(v.name),
          description: text(v.description),
          category: text(v.category),
          unit: text(v.unit),
          quantity,
          rate: text(v.rate),
          originalQuantity: null,
          originalRate: null,
          // The budget quantity starts as the quantity (domain model 10.2) unless the file gives one.
          budgetQuantity: "budgetQuantity" in v ? text(v.budgetQuantity) : quantity,
          budgetRate: text(v.budgetRate),
          isLeaf: true,
          status: "draft",
          nonTendered: false,
          createdAt: new Date(),
        });
        byCode.set(keyOf(v.code), { id, code: String(v.code), parentId: null, path: "", depth: 0, sort, status: "draft", isLeaf: true, quantity, rate: text(v.rate) });
        parentCodes.set(id, text(v.parentCode));
        created++;
        continue;
      }
      const row = full.get(r.recordId!)!;
      for (const k of COLUMNS) if (k in v) (row as Record<string, unknown>)[k] = k === "code" || k === "name" ? String(v[k]) : text(v[k]);
      if ("parentCode" in v) parentCodes.set(row.id, text(v.parentCode));
      if (Object.keys(v).some((k) => !isLocationField(k))) updated++;
    }
    for (const [id, parentCode] of parentCodes) {
      const parent = parentCode ? byCode.get(keyOf(parentCode)) : null;
      if (parentCode && !parent) throw new Error(`Parent ${parentCode} of ${full.get(id)!.code} is missing; the check should have refused the row`);
      full.get(id)!.parentId = parent?.id ?? null;
    }
    const changedIds = new Set(rows.flatMap((r) => (r.recordId && (r.action === "create" || Object.keys(r.values).some((k) => !isLocationField(k))) ? [r.recordId] : [])));
    for (const id of retree(full)) changedIds.add(id);
    await writeItems(tx, [...changedIds].map((id) => full.get(id)!));

    // Quantities per location: each sets the item's plain allocation at the location.
    const located = rows.flatMap((r) => Object.keys(r.values).filter(isLocationField).map((k) => ({ itemId: r.recordId!, nodeCode: k.slice(LOCATION_FIELD_PREFIX.length), quantity: text(r.values[k]) })));
    const allocationsWritten = await this.setAllocations(scope, tx, located);

    await this.recordRevision(scope, tx, contract.id, {
      mode: variation ? "variation" : "merge",
      fileName: batch?.fileName ?? null,
      sheet: batch?.sheet ?? null,
      summary: { created, updated, variationLines: variation?.lines ?? 0, allocations: allocationsWritten, items: rows.length },
      variationId: variation?.id ?? null,
    });
  }

  /**
   * A batch cannot be reverted once its draft variation was submitted, or once its items are used: created items
   * with sub-items, allocations, bills or variation lines added after the import, items confirmed since, and
   * allocations the import set that have work on them.
   */
  async usage(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<string | null> {
    const tenantId = scope.ctx.tenantId;
    const item = scope.label("boq_item", "one");
    const [rev] = await tx
      .select({ status: variations.status, number: variations.number })
      .from(boqRevisions)
      .innerJoin(variations, and(eq(variations.id, boqRevisions.variationId), eq(variations.tenantId, boqRevisions.tenantId)))
      .where(and(eq(boqRevisions.importBatchId, scope.batchId), eq(boqRevisions.tenantId, tenantId)));
    if (rev && rev.status !== "draft") return `its draft variation ${variationCode(rev.number)} was submitted. Withdraw it from approval first.`;

    const ids = [...records.created, ...records.updated.map((u) => u.id)];
    if (!ids.length) return null;
    // Sub-items the batch put there: the ones it created, and existing items it moved (a paired draft under a new group).
    const placed = [...records.created, ...records.updated.filter((u) => "parentCode" in u.before).map((u) => u.id)];
    const res = await tx.execute(sql`
      select b.id, b.code, b.status,
        exists (select 1 from boq_items c where c.parent_id = b.id and c.tenant_id = b.tenant_id and c.id <> all(${uuidArray(placed)})) as parent,
        exists (select 1 from variation_lines l where (l.boq_item_id = b.id or l.parent_item_id = b.id) and l.tenant_id = b.tenant_id) as varied,
        exists (select 1 from running_bill_lines l where l.boq_item_id = b.id and l.tenant_id = b.tenant_id) as billed
      from boq_items b
      where b.tenant_id = ${tenantId} and b.project_id = ${scope.project!.id} and b.id = any(${uuidArray(records.created)})
      order by b.code
    `);
    for (const r of res.rows as { code: string; status: string; parent: boolean; varied: boolean; billed: boolean }[]) {
      if (r.status !== "draft") return `${item} ${r.code} was submitted or confirmed after the import.`;
      if (r.parent) return `${item} ${r.code} has ${inSentence(scope.label("sub_item", "many"))} added after the import.`;
      if (r.varied) return `${item} ${r.code} is on a variation.`;
      if (r.billed) return `${item} ${r.code} is on a bill.`;
    }

    const allocs = await this.allocationsOf(scope, tx, ids);
    const codeOf = new Map((await tx.select({ id: boqItems.id, code: boqItems.code, status: boqItems.status, quantity: boqItems.quantity }).from(boqItems).where(and(eq(boqItems.tenantId, tenantId), inArray(boqItems.id, ids)))).map((i) => [i.id, i]));
    // Created items: their allocations must be the ones the import set, untouched by work.
    const written = new Map<string, Record<string, unknown>>();
    if (records.created.length) {
      const batchRows = await tx
        .select({ recordId: importBatchRows.recordId, values: importBatchRows.values })
        .from(importBatchRows)
        .where(and(eq(importBatchRows.batchId, scope.batchId), eq(importBatchRows.tenantId, tenantId), eq(importBatchRows.action, "create")));
      for (const b of batchRows) if (b.recordId) written.set(b.recordId, b.values);
    }
    for (const id of records.created) {
      const values = written.get(id) ?? {};
      for (const a of allocs.filter((x) => x.itemId === id)) {
        const wrote = values[`${LOCATION_FIELD_PREFIX}${a.nodeCode}`];
        if (a.locked) return `${item} ${codeOf.get(id)?.code} has an allocation at ${a.nodeCode} where ${a.locked}.`;
        if (!a.plain || wrote === undefined || wrote === null || decimal.cmp(String(wrote), a.quantity) !== 0) return `${item} ${codeOf.get(id)?.code} has quantities assigned to ${scope.label("location", "many").toLowerCase()} after the import.`;
      }
    }
    // Updated items: the values come back only while the item is still a draft and its allocations allow them.
    for (const u of records.updated) {
      const it = codeOf.get(u.id);
      if (!it) continue;
      if (it.status !== "draft" && Object.keys(u.before).some((k) => CONTRACT_FIELDS.includes(k))) return `${item} ${it.code} was submitted or confirmed after the import.`;
      for (const k of Object.keys(u.before).filter(isLocationField)) {
        const a = allocs.find((x) => x.itemId === u.id && x.plain && keyOf(x.nodeCode) === keyOf(k.slice(LOCATION_FIELD_PREFIX.length)));
        if (a?.locked) return `${item} ${it.code} has an allocation at ${a.nodeCode} where ${a.locked}.`;
      }
      if ("quantity" in u.before) {
        const kept = allocs.filter((a) => a.itemId === u.id && !(a.plain && Object.keys(u.before).some((k) => isLocationField(k) && keyOf(k.slice(LOCATION_FIELD_PREFIX.length)) === keyOf(a.nodeCode))));
        const restored = Object.keys(u.before).filter(isLocationField).map((k) => text(u.before[k]) ?? "0");
        const total = decimal.sum([...kept.map((a) => a.quantity), ...restored]);
        const before = text(u.before.quantity);
        if (decimal.cmp(total, "0") > 0 && (before === null || decimal.cmp(total, before) > 0)) return `${item} ${it.code} has more assigned to ${scope.label("location", "many").toLowerCase()} than its quantity before the import.`;
      }
    }
    return null;
  }

  async revert(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<void> {
    const tenantId = scope.ctx.tenantId;
    const contract = await this.contract(tx, scope);
    const full = new Map((await tx.select().from(boqItems).where(and(eq(boqItems.tenantId, tenantId), eq(boqItems.contractId, contract.id)))).map((r) => [r.id, r]));
    const byCode = new Map([...full.values()].map((r) => [keyOf(r.code), r]));
    // A parent the batch loaded under the code of its paired row is found by that code too.
    for (const [id, code] of await this.aliases(scope, tx)) if (full.has(id)) byCode.set(keyOf(code), full.get(id)!);
    const changed = new Set<string>();
    // Codes first, so a parent renamed by the batch is found by its old code.
    for (const u of records.updated) {
      const row = full.get(u.id);
      if (!row || !("code" in u.before)) continue;
      byCode.delete(keyOf(row.code));
      row.code = String(u.before.code);
      byCode.set(keyOf(row.code), row);
    }
    for (const u of records.updated) {
      const row = full.get(u.id);
      if (!row) continue;
      for (const k of COLUMNS) if (k in u.before) (row as Record<string, unknown>)[k] = k === "code" || k === "name" ? String(u.before[k]) : text(u.before[k]);
      if ("parentCode" in u.before) row.parentId = text(u.before.parentCode) ? (byCode.get(keyOf(u.before.parentCode))?.id ?? null) : null;
      if (Object.keys(u.before).some((k) => !isLocationField(k))) changed.add(u.id);
    }
    const located = records.updated.flatMap((u) => Object.keys(u.before).filter(isLocationField).map((k) => ({ itemId: u.id, nodeCode: k.slice(LOCATION_FIELD_PREFIX.length), quantity: text(u.before[k]) })));
    await this.setAllocations(scope, tx, located);
    if (records.created.length) {
      await tx.delete(boqItems).where(and(eq(boqItems.tenantId, tenantId), eq(boqItems.projectId, scope.project!.id), inArray(boqItems.id, records.created)));
      for (const id of records.created) full.delete(id);
    }
    for (const id of retree(full)) changed.add(id);
    await writeItems(tx, [...changed].flatMap((id) => (full.has(id) ? [full.get(id)!] : [])));
    // The batch's draft variation goes with it (usage refused a submitted one).
    const [rev] = await tx.select({ variationId: boqRevisions.variationId }).from(boqRevisions).where(and(eq(boqRevisions.importBatchId, scope.batchId), eq(boqRevisions.tenantId, tenantId)));
    if (rev?.variationId) await tx.delete(variations).where(and(eq(variations.id, rev.variationId), eq(variations.tenantId, tenantId), eq(variations.status, "draft")));
  }

  // ---------- Helpers ----------

  /** The codes of the rows people paired draft items with on this batch (plan C7), by item id. */
  private async aliases(scope: ImportScope, db: DbOrTx): Promise<Map<string, string>> {
    return new Map((await savedPairs(db, scope.ctx.tenantId, scope.batchId)).map((p) => [p.recordId, p.key]));
  }

  /**
   * A confirmed BOQ: items on the contract keep their description, unit, place and quantities; quantity and rate
   * differences of confirmed items and new leaf items become variation lines, written by apply. The budget and the
   * category still update. Draft items left from before confirmation update as usual.
   */
  private async checkConfirmed(scope: ImportScope, rows: PlannedRow[], existing: ExistingRecord[], db: DbOrTx) {
    const note = (row: PlannedRow, field: string, message: string) => row.issues.push({ field, column: null, message, level: "warning" });
    const ctx = await this.variationContext(scope, db);
    const byCode = new Map(existing.map((e) => [keyOf(e.values.code), e]));
    const fileParent = new Map(rows.map((r) => [keyOf(r.row.code), text(r.row.parentCode)]));
    const parents = new Set(rows.flatMap((r) => (text(r.row.parentCode) ? [keyOf(r.row.parentCode)] : [])));
    const where = scope.label("location", "many").toLowerCase();
    const boqWord = scope.label("boq", "one");
    const contract = inSentence(scope.label("contract", "one"));
    const variation = inSentence(scope.label("variation", "one"));
    const itemWord = inSentence(scope.label("boq_item", "one"));
    const items = inSentence(scope.label("boq_item", "many"));

    for (const r of rows) {
      const locs = Object.keys(r.values).filter(isLocationField);
      if (locs.length && (r.action === "create" || r.action === "update")) {
        dropFields(r, locs);
        note(r, locs[0]!, `Quantities per ${scope.label("location", "one").toLowerCase()} are not imported into a confirmed ${scope.label("boq", "one")}: assign its items to ${where} on the ${scope.label("boq", "one")} screen.`);
      }
      if (r.action === "update" && r.existing && r.existing.status !== "draft") {
        const status = String(r.existing.status);
        const dropped = Object.keys(r.values).filter((k) => CONTRACT_FIELDS.includes(k));
        if (!dropped.length) continue;
        dropFields(r, dropped);
        const changes = status === "confirmed" && r.existing.isLeaf ? lineChanges({ id: r.recordId!, quantity: text(r.existing.quantity), rate: text(r.existing.rate) }, r.row, ctx) : [];
        for (const l of changes) {
          if (l.kind === "quantity") note(r, "quantity", `On the confirmed ${contract}: the quantity change of ${signed(l.quantityChange)} goes to ${TO_DRAFT(scope)}.`);
          if (l.kind === "rate") note(r, "rate", `On the confirmed ${contract}: the new rate ${l.rate} goes to ${TO_DRAFT(scope)}.`);
        }
        if (dropped.some((k) => k === "quantity" || k === "rate") && !changes.length && status !== "confirmed") {
          note(r, "quantity", status === "cancelled" ? "Cancelled, so it was not changed." : `Waiting on a ${variation}, so it was not changed.`);
        }
        const other = dropped.filter((k) => k !== "quantity" && k !== "rate");
        if (other.length) note(r, other[0]!, `On the confirmed ${contract}, its description, unit and place change only through a ${variation}; those cells were not imported.`);
        if (!changes.length) settleEmpty(r);
        continue;
      }
      if (r.action !== "create") continue;
      // A new item on a confirmed BOQ: a new-item line under its nearest group already in the BOQ.
      if (parents.has(keyOf(r.row.code))) {
        toSkip(r, `A new group is not added to a confirmed ${boqWord}; its new ${items} go under the nearest group already in it.`);
        continue;
      }
      let parentCode = text(r.row.parentCode);
      while (parentCode && !byCode.has(keyOf(parentCode))) parentCode = fileParent.get(keyOf(parentCode)) ?? null;
      const parent = parentCode ? byCode.get(keyOf(parentCode)) : undefined;
      if (parent?.values.isLeaf) {
        toSkip(r, `${parent.values.code} has its own quantity, so a new item cannot go under it.`);
        continue;
      }
      const quantity = text(r.row.quantity);
      if (quantity === null || decimal.cmp(quantity, "0") <= 0 || text(r.row.rate) === null || !text(r.row.unit)) {
        toSkip(r, `A new ${itemWord} on a confirmed ${boqWord} needs a unit, a quantity and a rate.`);
        continue;
      }
      r.values.parentCode = parent ? String(parent.values.code) : null;
      r.writtenElsewhere = true;
      note(r, "", `Goes to ${TO_DRAFT(scope)} as a new ${itemWord}: the ${boqWord} is confirmed.`);
    }
  }

  private async variationContext(scope: ImportScope, db: DbOrTx): Promise<VariationContext> {
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    // Changes already waiting on submitted variations count as the item's value, so an import never repeats them.
    const pending = await pendingQuantities(db, tenantId, projectId);
    const res = await db.execute(sql`
      select l.boq_item_id, coalesce(l.approved_rate, l.proposed_rate)::text as rate
      from variation_lines l join variations v on v.id = l.variation_id and v.tenant_id = l.tenant_id
      where l.tenant_id = ${tenantId} and v.project_id = ${projectId} and v.status = 'submitted' and l.kind = 'rate' and l.status = 'proposed'
      order by v.submitted_at, l.sort
    `);
    return { pending, pendingRates: new Map((res.rows as { boq_item_id: string; rate: string }[]).map((r) => [r.boq_item_id, r.rate])), today: todayIn(scope.project!.timezone) };
  }

  /** Allocations of items, with the reason each cannot change (work reported, a frozen baseline, a closed period, measurements). */
  private async allocationsOf(scope: ImportScope, db: DbOrTx, itemIds: string[]): Promise<AllocationState[]> {
    if (!itemIds.length) return [];
    const res = await db.execute(sql`
      select a.boq_item_id, n.code, a.quantity::text as quantity,
        (a.layer is null and a.from_chainage is null and a.to_chainage is null and a.side is null) as plain,
        exists (select 1 from progress_entries pe where pe.allocation_id = a.id and pe.tenant_id = a.tenant_id) as progressed,
        exists (select 1 from baseline_allocations bal where bal.allocation_id = a.id and bal.tenant_id = a.tenant_id) as planned,
        exists (select 1 from period_snapshots ps where ps.allocation_id = a.id and ps.tenant_id = a.tenant_id) as reviewed,
        exists (select 1 from measurements m where m.allocation_id = a.id and m.tenant_id = a.tenant_id) as measured
      from allocations a join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      where a.tenant_id = ${scope.ctx.tenantId} and a.project_id = ${scope.project!.id} and a.boq_item_id = any(${uuidArray(itemIds)})
    `);
    return (res.rows as { boq_item_id: string; code: string; quantity: string; plain: boolean; progressed: boolean; planned: boolean; reviewed: boolean; measured: boolean }[]).map((r) => ({
      itemId: r.boq_item_id,
      nodeCode: r.code,
      quantity: decimal.norm(r.quantity),
      plain: r.plain,
      locked: r.progressed ? "progress is already reported" : r.planned ? "it is part of a frozen baseline" : r.reviewed ? "it is part of a closed period review" : r.measured ? "work has been measured" : null,
    }));
  }

  /** Sets each item's plain allocation at a location to the quantity (none when empty or zero). Returns how many it wrote. */
  private async setAllocations(scope: ImportScope, tx: Tx, located: { itemId: string; nodeCode: string; quantity: string | null }[]): Promise<number> {
    if (!located.length) return 0;
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    const nodes = new Map(
      (await tx.select({ id: locationNodes.id, code: locationNodes.code }).from(locationNodes).where(and(eq(locationNodes.tenantId, tenantId), eq(locationNodes.projectId, projectId)))).map((n) => [keyOf(n.code), n.id]),
    );
    const pairs = located.map((l) => ({ ...l, nodeId: nodes.get(keyOf(l.nodeCode)) })).filter((l): l is typeof l & { nodeId: string } => !!l.nodeId);
    for (let i = 0; i < pairs.length; i += 500) {
      const chunk = pairs.slice(i, i + 500);
      await tx.execute(sql`
        delete from allocations a using unnest(${uuidArray(chunk.map((c) => c.itemId))}, ${uuidArray(chunk.map((c) => c.nodeId))}) as p(item_id, node_id)
        where a.tenant_id = ${tenantId} and a.project_id = ${projectId} and a.boq_item_id = p.item_id and a.location_node_id = p.node_id
          and a.layer is null and a.from_chainage is null and a.to_chainage is null and a.side is null
      `);
    }
    const inserts = pairs.filter((p) => p.quantity !== null && decimal.cmp(p.quantity, "0") > 0).map((p) => ({ tenantId, projectId, boqItemId: p.itemId, locationNodeId: p.nodeId, quantity: p.quantity! }));
    for (let i = 0; i < inserts.length; i += 500) await tx.insert(allocations).values(inserts.slice(i, i + 500));
    return inserts.length;
  }

  private async items(db: DbOrTx, tenantId: string, contractId: string): Promise<ItemRow[]> {
    return db
      .select({ id: boqItems.id, code: boqItems.code, parentId: boqItems.parentId, path: boqItems.path, depth: boqItems.depth, sort: boqItems.sort, status: boqItems.status, isLeaf: boqItems.isLeaf, quantity: boqItems.quantity, rate: boqItems.rate })
      .from(boqItems)
      .where(and(eq(boqItems.tenantId, tenantId), eq(boqItems.contractId, contractId)));
  }

  /** The project's upstream contract, created on the first import. */
  private async contract(tx: Tx, scope: ImportScope) {
    const found = await upstreamContract(tx, scope.ctx.tenantId, scope.project!.id);
    if (found) return found;
    const [created] = await tx.insert(contracts).values({ tenantId: scope.ctx.tenantId, projectId: scope.project!.id, direction: "upstream", code: "MAIN", name: "Main contract" }).returning();
    return created!;
  }

  /** Keeps the import as a BOQ revision (ADR 0012), numbered per contract. */
  private async recordRevision(scope: ImportScope, tx: Tx, contractId: string, r: { mode: string; fileName: string | null; sheet: string | null; summary: Record<string, number>; variationId: string | null }) {
    const tenantId = scope.ctx.tenantId;
    await tx.execute(sql`select id from contracts where id = ${contractId} and tenant_id = ${tenantId} for update`);
    const next = await tx.execute(sql`select coalesce(max(number), 0) + 1 as n from boq_revisions where contract_id = ${contractId} and tenant_id = ${tenantId}`);
    await tx.insert(boqRevisions).values({
      tenantId,
      projectId: scope.project!.id,
      contractId,
      number: Number((next.rows[0] as { n: number }).n),
      mode: r.mode,
      fileName: r.fileName,
      sheet: r.sheet,
      summary: r.summary,
      variationId: r.variationId,
      importBatchId: scope.batchId,
      createdBy: scope.ctx.identityId,
    });
  }
}

/** Quantity and rate lines of a confirmed leaf item for the file's values, after changes already waiting on submitted variations. */
function lineChanges(item: { id: string; quantity: string | null; rate: string | null }, row: Record<string, unknown>, ctx: VariationContext): VariationLineInput[] {
  const out: VariationLineInput[] = [];
  const quantity = text(row.quantity);
  const rate = text(row.rate);
  const expected = decimal.add(item.quantity ?? "0", ctx.pending.get(item.id)?.net ?? "0");
  if ("quantity" in row && quantity !== null && decimal.cmp(quantity, expected) !== 0) out.push({ kind: "quantity", boqItemId: item.id, quantityChange: decimal.sub(quantity, expected) });
  if ("rate" in row && rate !== null && decimal.cmp(rate, ctx.pendingRates.get(item.id) ?? item.rate ?? "0") !== 0) out.push({ kind: "rate", boqItemId: item.id, rate, effectiveDate: ctx.today });
  return out;
}

const signed = (v: string) => (decimal.cmp(v, "0") > 0 ? `+${v}` : v);

/** Takes fields out of what a row writes. */
function dropFields(row: PlannedRow, keys: string[]) {
  for (const k of keys) {
    if (row.action !== "update" && row.action !== "create") continue;
    if (row.action === "update") {
      delete row.values[k];
      if (row.before) delete row.before[k];
    } else delete row.values[k];
  }
}

/** An update left with nothing to write changes nothing. */
function settleEmpty(row: PlannedRow) {
  if (row.action !== "update" || Object.keys(row.values).length) return;
  row.action = "skip";
  row.values = { ...row.row };
  row.before = null;
}

/** A row that will not be imported, with the reason as a warning. */
function toSkip(row: PlannedRow, reason: string) {
  row.action = "skip";
  row.values = { ...row.row };
  row.before = null;
  row.recordId = null;
  row.issues.push({ field: "", column: null, message: reason, level: "warning" });
}

/** Makes a row write a field (an existing leaf that becomes a group loses its own quantity), turning a skip into an update. */
function forceValue(row: PlannedRow, key: string, value: unknown) {
  if (!row.existing || (row.action !== "update" && row.action !== "skip")) return;
  if (row.action === "skip") {
    row.action = "update";
    row.values = {};
    row.before = {};
  }
  if (key in row.values && row.values[key] === value) return;
  row.values[key] = value;
  row.before = { ...(row.before ?? {}), [key]: row.existing[key] ?? null };
}

/** Writes whole item rows, matched by id: one upsert per 500 rows (one round trip each), for 10,000-row BOQs. */
async function writeItems(tx: Tx, rows: (typeof boqItems.$inferSelect)[]) {
  const excluded = (col: string) => sql.raw(`excluded.${col}`);
  for (let i = 0; i < rows.length; i += 500) {
    await tx
      .insert(boqItems)
      .values(rows.slice(i, i + 500))
      .onConflictDoUpdate({
        target: boqItems.id,
        set: {
          code: excluded("code"),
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
}

/**
 * Paths, depths and leaves of the whole BOQ from its parents, in place. Returns the ids of the items whose path,
 * depth or leaf changed.
 */
function retree(items: Map<string, typeof boqItems.$inferSelect>): string[] {
  const children = new Map<string | null, string[]>();
  for (const r of items.values()) {
    const p = r.parentId && items.has(r.parentId) ? r.parentId : null;
    children.set(p, [...(children.get(p) ?? []), r.id]);
  }
  const changed: string[] = [];
  const walk = (parent: string | null, path: string | null, depth: number) => {
    for (const id of children.get(parent) ?? []) {
      const r = items.get(id)!;
      const p = childPath(path, id);
      const leaf = !children.has(id);
      if (r.path !== p || r.depth !== depth || r.isLeaf !== leaf || (parent === null && r.parentId !== null)) changed.push(id);
      r.path = p;
      r.depth = depth;
      r.isLeaf = leaf;
      if (parent === null) r.parentId = null;
      walk(id, p, depth + 1);
    }
  };
  walk(null, null, 0);
  return changed;
}
