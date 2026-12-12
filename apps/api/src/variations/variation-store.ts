/**
 * Database reads shared by the variations service, its approval hooks and the BOQ module (ADR 0012).
 * Every query filters by tenant.
 */
import { NotFoundException } from "@nestjs/common";
import type { VariationLineKind } from "@pmis/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Tx } from "../approvals/approval-registry";
import type { Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import { contracts, variationLines, variations } from "../db/schema";
import { decimal, type ItemState, type LineChange } from "./variation-values";

export type DbOrTx = Db | Tx;
export type VariationRow = typeof variations.$inferSelect;
export type LineRow = typeof variationLines.$inferSelect;

/** The project's upstream contract (the customer BOQ), or null when it has none yet. */
export async function upstreamContract(db: DbOrTx, tenantId: string, projectId: string) {
  const [c] = await db
    .select()
    .from(contracts)
    .where(and(eq(contracts.projectId, projectId), eq(contracts.tenantId, tenantId), eq(contracts.direction, "upstream")))
    .orderBy(asc(contracts.createdAt))
    .limit(1);
  return c ?? null;
}

/** True once any item of the contract has been confirmed: from then on the BOQ changes only through variations. */
export async function isContractConfirmed(db: DbOrTx, tenantId: string, contractId: string) {
  const res = await db.execute(sql`
    select exists (select 1 from boq_items where contract_id = ${contractId} and tenant_id = ${tenantId} and status in ('confirmed', 'cancelled', 'proposed')) as confirmed
  `);
  return Boolean((res.rows[0] as { confirmed: boolean }).confirmed);
}

export async function findVariation(db: DbOrTx, tenantId: string, projectId: string, id: string, lock = false) {
  if (!isUuid(id)) throw new NotFoundException("Variation not found");
  const q = db
    .select()
    .from(variations)
    .where(and(eq(variations.id, id), eq(variations.projectId, projectId), eq(variations.tenantId, tenantId)));
  const [v] = lock ? await q.for("update") : await q;
  if (!v) throw new NotFoundException("Variation not found");
  return v;
}

export async function linesOf(db: DbOrTx, tenantId: string, variationId: string) {
  return db
    .select()
    .from(variationLines)
    .where(and(eq(variationLines.variationId, variationId), eq(variationLines.tenantId, tenantId)))
    .orderBy(asc(variationLines.sort), asc(variationLines.id));
}

export async function nextNumber(db: DbOrTx, tenantId: string, contractId: string) {
  const res = await db.execute(sql`select coalesce(max(number), 0) + 1 as n from variations where contract_id = ${contractId} and tenant_id = ${tenantId}`);
  return Number((res.rows[0] as { n: number }).n);
}

/** The change a line proposes, or the approved change once recorded. */
export function lineChange(l: LineRow, approved: boolean): LineChange {
  const q = approved ? (l.approvedQuantity ?? l.proposedQuantity) : l.proposedQuantity;
  const r = approved ? (l.approvedRate ?? l.proposedRate) : l.proposedRate;
  return { kind: l.kind as VariationLineKind, quantityChange: q, rate: r };
}

/** The item a line was valued against (before_* columns), for lines already submitted or decided. */
export function beforeState(l: LineRow): ItemState | null {
  if (l.kind === "new_item" || l.beforeQuantity === null) return null;
  return { quantity: l.beforeQuantity, rate: l.beforeRate, status: "confirmed" };
}

/**
 * Quantity waiting on submitted variations, per item: net (shown as pending) and the increase alone (how far
 * allocations may run ahead of approval, product owner decision for C2). New items count their proposed quantity.
 */
export async function pendingQuantities(db: DbOrTx, tenantId: string, projectId: string): Promise<Map<string, { net: string; increase: string }>> {
  const res = await db.execute(sql`
    select l.boq_item_id, l.kind, coalesce(l.approved_quantity, l.proposed_quantity)::text as q, b.quantity::text as current
    from variation_lines l
    join variations v on v.id = l.variation_id and v.tenant_id = l.tenant_id
    join boq_items b on b.id = l.boq_item_id and b.tenant_id = l.tenant_id
    where l.tenant_id = ${tenantId} and v.project_id = ${projectId} and v.status = 'submitted' and l.status = 'proposed'
  `);
  const out = new Map<string, { net: string; increase: string }>();
  for (const r of res.rows as { boq_item_id: string; kind: string; q: string | null; current: string | null }[]) {
    const change = r.kind === "cancel" ? decimal.neg(r.current ?? "0") : r.kind === "rate" ? "0" : (r.q ?? "0");
    const prev = out.get(r.boq_item_id) ?? { net: "0", increase: "0" };
    out.set(r.boq_item_id, { net: decimal.add(prev.net, change), increase: decimal.cmp(change, "0") > 0 ? decimal.add(prev.increase, change) : prev.increase });
  }
  return out;
}

/** Sum of allocated quantity on an item. */
export async function allocatedOn(db: DbOrTx, tenantId: string, itemId: string) {
  const res = await db.execute(sql`select coalesce(sum(quantity), 0)::text as q from allocations where boq_item_id = ${itemId} and tenant_id = ${tenantId}`);
  return String((res.rows[0] as { q: string }).q);
}
