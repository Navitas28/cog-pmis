import { Injectable } from "@nestjs/common";
import { decimal, inSentence } from "@pmis/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { newId } from "../common/tree";
import { allocations } from "../db/schema";
import { type BatchRecords, type DbOrTx, type ExistingRecord, type ImportAdapter, type ImportScope, type PlannedRow, RegisterImportAdapter, type RowFill, type Tx } from "../imports/adapter";
import { uuidArray } from "../imports/sql";
import { AUTO_LINK_ACTION, linkPendingActivities } from "../schedule/pending-links";
import { pendingQuantities } from "../variations/variation-store";
import { assignable, doneRefusal, itemRefusal, leftToAssign, rangeRefusal } from "./allocation-rules";

interface Item {
  id: string;
  code: string;
  isLeaf: boolean;
  status: string;
  quantity: string | null;
}

interface Node {
  id: string;
  code: string;
  fromChainage: string | null;
  toChainage: string | null;
  side: string | null;
}

const keyOf = (code: unknown) => String(code ?? "").trim().toLowerCase();
const text = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));
const dec = (v: unknown) => (v === null || v === undefined ? null : decimal.norm(String(v)));

/** Columns an import writes besides the item and the location; field keys are the column names. */
const PLAIN = ["quantity", "fromChainage", "toChainage", "side", "layer"] as const;

/**
 * Imports allocations (domain model 10.4) of a project, matched by item code, location code, layer, chainage range and
 * side (ADR 0021). Rows name leaf BOQ items and locations of the project by code and follow the rules of assigning on
 * screen (allocation-rules.ts): leaf items that are not cancelled, chainage ranges inside the location's, never more
 * than the item's quantity in all, never less than the work reported as done. A blank range and side are the
 * location's, as on screen.
 */
@Injectable()
@RegisterImportAdapter()
export class AllocationImportAdapter implements ImportAdapter {
  readonly entity = "allocation" as const;

  constructor(private readonly audit: AuditService) {}

  async load(scope: ImportScope, db: DbOrTx): Promise<ExistingRecord[]> {
    const res = await db.execute(sql`
      select a.id, b.code as item_code, n.code as location_code, a.quantity, a.from_chainage, a.to_chainage, a.side, a.layer
      from allocations a
      join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      where a.tenant_id = ${scope.ctx.tenantId} and a.project_id = ${scope.project!.id}
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      values: {
        itemCode: String(r.item_code),
        locationCode: String(r.location_code),
        quantity: dec(r.quantity),
        fromChainage: dec(r.from_chainage),
        toChainage: dec(r.to_chainage),
        side: text(r.side),
        layer: text(r.layer),
      },
    }));
  }

  /** A blank chainage range and side are the location's, as when assigning on screen. */
  async fill(scope: ImportScope, db: DbOrTx): Promise<RowFill> {
    const nodes = await this.nodes(scope, db);
    return (values) => {
      const node = only(nodes.get(keyOf(values.locationCode)));
      if (!node) return values;
      const out = { ...values };
      if (text(out.fromChainage) === null && text(out.toChainage) === null) {
        out.fromChainage = node.fromChainage;
        out.toChainage = node.toChainage;
      }
      if (text(out.side) === null) out.side = node.side;
      return out;
    };
  }

  /**
   * New rows name a leaf, uncancelled item and a location of the project, with a range inside the location's. Changed
   * quantities stay at or above the work done. Then, per item, quantities that go down count first and rows that add
   * quantity follow in sheet order; a row that would place more than the item's quantity is not imported.
   */
  async check(scope: ImportScope, rows: PlannedRow[], _existing: ExistingRecord[], db: DbOrTx): Promise<void> {
    const { label } = scope;
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    const items = await this.items(scope, db);
    const nodes = await this.nodes(scope, db);
    const project = inSentence(label("project", "one"));
    const fail = (row: PlannedRow, field: string, message: string) => row.issues.push({ field, column: null, message });

    const itemOfRow = new Map<PlannedRow, Item>();
    const allocationItems = new Map<string, string>();
    const updates = rows.filter((r) => r.action !== "create" && r.recordId);
    if (updates.length) {
      const res = await db.execute(sql`select id, boq_item_id from allocations where tenant_id = ${tenantId} and project_id = ${projectId} and id = any(${uuidArray(updates.map((r) => r.recordId!))})`);
      for (const r of res.rows as { id: string; boq_item_id: string }[]) allocationItems.set(r.id, r.boq_item_id);
    }
    const itemsById = new Map([...items.values()].flat().map((i) => [i.id, i]));

    for (const r of rows) {
      const matches = items.get(keyOf(r.row.itemCode)) ?? [];
      const ambiguous = `${matches.length} ${inSentence(label("boq_item", "many"))} have code ${r.row.itemCode} in this ${project}, so the row cannot tell which one.`;
      if (r.action !== "create") {
        // The row matched an allocation by code; with the code on more than one item it may mean another item's.
        if (matches.length > 1) fail(r, "itemCode", ambiguous);
        const item = itemsById.get(allocationItems.get(r.recordId!) ?? "");
        if (item) itemOfRow.set(r, item);
        continue;
      }
      if (!matches.length) fail(r, "itemCode", `No ${label("boq_item", "one")} has code ${r.row.itemCode} in this ${project}.`);
      else if (matches.length > 1) fail(r, "itemCode", ambiguous);
      else {
        const refusal = itemRefusal(matches[0]!, label);
        if (refusal) fail(r, "itemCode", refusal);
        else itemOfRow.set(r, matches[0]!);
      }
      const places = nodes.get(keyOf(r.row.locationCode)) ?? [];
      if (!places.length) fail(r, "locationCode", `No ${inSentence(label("location", "one"))} has code ${r.row.locationCode} in this ${project}.`);
      else if (places.length > 1) fail(r, "locationCode", `${places.length} ${inSentence(label("location", "many"))} have code ${r.row.locationCode} in this ${project}, so the row cannot tell which one.`);
      else {
        const range = rangeRefusal({ from: dec(r.row.fromChainage), to: dec(r.row.toChainage) }, places[0]!, label);
        if (range) fail(r, range.field, range.message);
      }
    }

    // Work done: a quantity may not go below it.
    const changing = rows.filter((r) => r.action === "update" && "quantity" in r.values);
    if (changing.length) {
      const res = await db.execute(sql`
        select allocation_id, sum(quantity)::text as done from progress_entries
        where tenant_id = ${tenantId} and allocation_id = any(${uuidArray(changing.map((r) => r.recordId!))})
        group by allocation_id
      `);
      const done = new Map((res.rows as { allocation_id: string; done: string }[]).map((d) => [d.allocation_id, d.done]));
      for (const r of changing) {
        const refusal = doneRefusal(String(r.values.quantity), done.get(r.recordId!) ?? "0");
        if (refusal) fail(r, "quantity", refusal);
      }
    }

    // The item's quantity: never more placed than it (plus increases waiting on submitted variations).
    const pending = await pendingQuantities(db, tenantId, projectId);
    const placed = await db.execute(sql`select boq_item_id, sum(quantity)::text as q from allocations where tenant_id = ${tenantId} and project_id = ${projectId} group by boq_item_id`);
    const total = new Map((placed.rows as { boq_item_id: string; q: string }[]).map((p) => [p.boq_item_id, p.q]));
    const delta = (r: PlannedRow) => {
      if (r.action === "create") return String(r.values.quantity);
      if (r.action === "update" && "quantity" in r.values) return decimal.sub(String(r.values.quantity), String(r.before?.quantity ?? "0"));
      return "0";
    };
    const live = rows.filter((r) => !r.issues.length && itemOfRow.has(r));
    const ordered = [...live.filter((r) => decimal.cmp(delta(r), "0") <= 0), ...live.filter((r) => decimal.cmp(delta(r), "0") > 0)];
    for (const r of ordered) {
      const item = itemOfRow.get(r)!;
      const now = total.get(item.id) ?? "0";
      const next = decimal.add(now, delta(r));
      const limit = assignable(item.quantity, pending.get(item.id)?.increase);
      if (decimal.cmp(delta(r), "0") > 0 && decimal.cmp(next, limit) > 0) fail(r, "quantity", `Only ${leftToAssign(limit, now)} of ${item.code} is left to assign.`);
      else total.set(item.id, next);
    }
  }

  async apply(scope: ImportScope, tx: Tx, rows: PlannedRow[]): Promise<void> {
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    const items = await this.items(scope, tx);
    const nodes = await this.nodes(scope, tx);
    const creates = rows.filter((r) => r.action === "create");
    const values = creates.map((r) => {
      const item = only(items.get(keyOf(r.values.itemCode)));
      const node = only(nodes.get(keyOf(r.values.locationCode)));
      if (!item || !node) throw new Error(`Row ${r.rowNumber} names an item or a location that is gone`);
      r.recordId = newId();
      return {
        id: r.recordId,
        tenantId,
        projectId,
        boqItemId: item.id,
        locationNodeId: node.id,
        quantity: String(r.values.quantity),
        fromChainage: text(r.values.fromChainage),
        toChainage: text(r.values.toChainage),
        side: text(r.values.side),
        layer: text(r.values.layer),
      };
    });
    for (let i = 0; i < values.length; i += 500) await tx.insert(allocations).values(values.slice(i, i + 500));
    for (const r of rows.filter((x) => x.action === "update")) await this.write(tx, scope, r.recordId!, r.values);
    // Activities that name the new work by location and items, and are linked to nothing yet, link to it (plan C6).
    await linkPendingActivities(tx, { ctx: scope.ctx, projectId, allocationIds: values.map((v) => v.id), label: scope.label, audit: this.audit, importBatchId: scope.batchId });
  }

  /**
   * A created allocation is used once anything attaches to it: progress, measurements, bills, a baseline, a period's
   * targets or review, an activity link (other than the links this import made to pending activities), observations,
   * comments or tasks. An updated quantity cannot go back below the
   * work done since, nor above what is left of its item.
   */
  async usage(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<string | null> {
    const { label } = scope;
    const tenantId = scope.ctx.tenantId;
    const projectId = scope.project!.id;
    const ids = [...records.created, ...records.updated.map((u) => u.id)];
    if (!ids.length) return null;
    const res = await tx.execute(sql`
      select a.id, a.boq_item_id, a.quantity::text as quantity, b.code as item_code, n.code as location_code,
        (select coalesce(sum(p.quantity), 0)::text from progress_entries p where p.allocation_id = a.id and p.tenant_id = a.tenant_id) as done,
        exists (select 1 from progress_entries p where p.allocation_id = a.id and p.tenant_id = a.tenant_id) as progress,
        exists (select 1 from measurements m where m.allocation_id = a.id and m.tenant_id = a.tenant_id) as measured,
        exists (select 1 from running_bill_lines l where l.allocation_id = a.id and l.tenant_id = a.tenant_id) as billed,
        exists (select 1 from baseline_allocations ba where ba.allocation_id = a.id and ba.tenant_id = a.tenant_id) as baselined,
        exists (select 1 from period_snapshots s where s.allocation_id = a.id and s.tenant_id = a.tenant_id) as reviewed,
        exists (select 1 from period_targets t where t.allocation_id = a.id and t.tenant_id = a.tenant_id) as targeted,
        exists (
          select 1 from activity_allocations aa where aa.allocation_id = a.id and aa.tenant_id = a.tenant_id
            and not exists (
              select 1 from audit_log l
              where l.entity_type = 'activity' and l.entity_id = aa.activity_id and l.tenant_id = aa.tenant_id and l.action = ${AUTO_LINK_ACTION}
                and l.after->>'importBatchId' = ${scope.batchId}
                and l.after->'links' @> jsonb_build_array(jsonb_build_object('allocationId', aa.allocation_id::text))
            )
        ) as linked,
        exists (select 1 from observations o where o.allocation_id = a.id and o.tenant_id = a.tenant_id) as observed,
        exists (select 1 from comments c where c.entity_type = 'allocation' and c.entity_id = a.id and c.tenant_id = a.tenant_id) as commented,
        exists (select 1 from tasks k where k.entity_type = 'allocation' and k.entity_id = a.id and k.tenant_id = a.tenant_id) as tasked
      from allocations a
      join boq_items b on b.id = a.boq_item_id and b.tenant_id = a.tenant_id
      join location_nodes n on n.id = a.location_node_id and n.tenant_id = a.tenant_id
      where a.tenant_id = ${tenantId} and a.project_id = ${projectId} and a.id = any(${uuidArray(ids)})
      order by b.code, n.code
    `);
    type Row = { id: string; boq_item_id: string; quantity: string; item_code: string; location_code: string; done: string } & Record<
      "progress" | "measured" | "billed" | "baselined" | "reviewed" | "targeted" | "linked" | "observed" | "commented" | "tasked",
      boolean
    >;
    const found = res.rows as Row[];
    const name = (r: Row) => `${label("allocation", "one")} of ${r.item_code} at ${r.location_code}`;
    const created = new Set(records.created);
    const uses: [keyof Row, string][] = [
      ["progress", `has ${inSentence(label("progress", "one"))} reported`],
      ["measured", `has work measured in the ${inSentence(label("measurement_book", "one"))}`],
      ["billed", `is on a ${inSentence(label("running_bill", "one"))}`],
      ["baselined", `is part of a frozen ${inSentence(label("baseline", "one"))}`],
      ["reviewed", `is part of a closed ${inSentence(label("period_review", "one"))}`],
      ["targeted", `has ${inSentence(label("target", "many"))} in a ${inSentence(label("period", "one"))}`],
      ["linked", `is linked to an ${inSentence(label("activity", "one"))}`],
      ["observed", `has ${inSentence(label("observation", "many"))} placed on it`],
      ["commented", `has ${inSentence(label("comment", "many"))}`],
      ["tasked", `has ${inSentence(label("task", "many"))}`],
    ];
    for (const r of found.filter((f) => created.has(f.id))) {
      const use = uses.find(([flag]) => r[flag]);
      if (use) return `${name(r)} ${use[1]}.`;
    }

    const byId = new Map(found.map((r) => [r.id, r]));
    const change = new Map<string, string>();
    for (const u of records.updated) {
      const r = byId.get(u.id);
      if (!r || !("quantity" in u.before)) continue;
      const before = String(u.before.quantity);
      if (decimal.cmp(before, r.done) < 0) return `${name(r)} has ${decimal.norm(r.done)} reported as done, more than the ${decimal.norm(before)} it would go back to.`;
      change.set(r.boq_item_id, decimal.add(change.get(r.boq_item_id) ?? "0", decimal.sub(before, r.quantity)));
    }
    for (const r of found.filter((f) => created.has(f.id))) change.set(r.boq_item_id, decimal.sub(change.get(r.boq_item_id) ?? "0", r.quantity));
    const growing = [...change].filter(([, d]) => decimal.cmp(d, "0") > 0).map(([id]) => id);
    if (!growing.length) return null;
    const pending = await pendingQuantities(tx, tenantId, projectId);
    const totals = await tx.execute(sql`
      select b.id, b.code, b.quantity::text as quantity, coalesce(sum(a.quantity), 0)::text as placed
      from boq_items b left join allocations a on a.boq_item_id = b.id and a.tenant_id = b.tenant_id
      where b.tenant_id = ${tenantId} and b.project_id = ${projectId} and b.id = any(${uuidArray(growing)})
      group by b.id order by b.code
    `);
    for (const t of totals.rows as { id: string; code: string; quantity: string | null; placed: string }[]) {
      const limit = assignable(t.quantity, pending.get(t.id)?.increase);
      if (decimal.cmp(decimal.add(t.placed, change.get(t.id)!), limit) > 0) {
        return `${label("boq_item", "one")} ${t.code} would have more assigned to ${inSentence(label("location", "many"))} than the ${decimal.norm(limit)} it may take.`;
      }
    }
    return null;
  }

  async revert(scope: ImportScope, tx: Tx, records: BatchRecords): Promise<void> {
    for (const u of records.updated) await this.write(tx, scope, u.id, u.before);
    if (records.created.length) {
      // Links to activities go with the allocations (on delete cascade); usage let through only the ones this import made.
      await tx.delete(allocations).where(and(eq(allocations.tenantId, scope.ctx.tenantId), eq(allocations.projectId, scope.project!.id), inArray(allocations.id, records.created)));
    }
  }

  /** Writes the changed columns of an allocation. Its item and location are its key, so an update never moves it. */
  private async write(tx: Tx, scope: ImportScope, id: string, values: Record<string, unknown>) {
    const set: Partial<typeof allocations.$inferInsert> = {};
    for (const key of PLAIN) if (key in values) (set as Record<string, unknown>)[key] = key === "quantity" ? String(values[key]) : text(values[key]);
    if (!Object.keys(set).length) return;
    await tx
      .update(allocations)
      .set(set)
      .where(and(eq(allocations.id, id), eq(allocations.tenantId, scope.ctx.tenantId), eq(allocations.projectId, scope.project!.id)));
  }

  /** The project's BOQ items by code in any case (codes are unique per contract, so a code may name more than one). */
  private async items(scope: ImportScope, db: DbOrTx): Promise<Map<string, Item[]>> {
    const res = await db.execute(sql`
      select id, code, is_leaf, status, quantity::text as quantity from boq_items
      where tenant_id = ${scope.ctx.tenantId} and project_id = ${scope.project!.id}
    `);
    return group((res.rows as Record<string, unknown>[]).map((r) => ({ id: String(r.id), code: String(r.code), isLeaf: Boolean(r.is_leaf), status: String(r.status), quantity: text(r.quantity) })));
  }

  /** The project's locations by code in any case. */
  private async nodes(scope: ImportScope, db: DbOrTx): Promise<Map<string, Node[]>> {
    const res = await db.execute(sql`
      select id, code, from_chainage, to_chainage, side from location_nodes
      where tenant_id = ${scope.ctx.tenantId} and project_id = ${scope.project!.id}
    `);
    return group((res.rows as Record<string, unknown>[]).map((r) => ({ id: String(r.id), code: String(r.code), fromChainage: dec(r.from_chainage), toChainage: dec(r.to_chainage), side: text(r.side) })));
  }
}

function group<T extends { code: string }>(records: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of records) out.set(keyOf(r.code), [...(out.get(keyOf(r.code)) ?? []), r]);
  return out;
}

/** The one record of a code, or undefined when there is none or more than one. */
const only = <T>(list: T[] | undefined): T | undefined => (list?.length === 1 ? list[0] : undefined);
