import { childPath, newId } from "../../common/tree";
import * as s from "../schema";
import type { SeedCtx, Tx } from "./helpers";

export interface BoqSeedItem {
  code: string;
  name: string;
  unit?: string;
  category?: string;
  quantity?: number;
  rate?: number;
  /** Budget rate as a share of the customer rate; default 0.85. */
  budgetFactor?: number;
  /** Default confirmed. Draft items are still to be submitted for approval (ADR 0011). */
  status?: "draft" | "confirmed";
}

/** Inserts a BOQ tree. Parents are found from dotted codes (1 > 1.1 > 1.1.1). Returns ids by code. */
export async function seedBoq(tx: Tx, ctx: SeedCtx, projectId: string, contractId: string, items: BoqSeedItem[]) {
  const byCode = new Map<string, { id: string; path: string }>();
  const codes = new Set(items.map((i) => i.code));
  let sort = 0;
  const rows: (typeof s.boqItems.$inferInsert)[] = [];
  for (const it of items) {
    const parentCode = it.code.includes(".") ? it.code.slice(0, it.code.lastIndexOf(".")) : null;
    const parent = parentCode ? byCode.get(parentCode) : undefined;
    const id = newId();
    const path = childPath(parent?.path, id);
    byCode.set(it.code, { id, path });
    const isLeaf = ![...codes].some((c) => c.startsWith(`${it.code}.`));
    rows.push({
      id,
      tenantId: ctx.tenantId,
      projectId,
      contractId,
      parentId: parent?.id ?? null,
      path,
      depth: it.code.split(".").length - 1,
      sort: sort++,
      code: it.code,
      name: it.name,
      category: it.category ?? null,
      unit: isLeaf ? it.unit ?? null : null,
      quantity: isLeaf && it.quantity !== undefined ? String(it.quantity) : null,
      rate: isLeaf && it.rate !== undefined ? it.rate.toFixed(2) : null,
      budgetQuantity: isLeaf && it.quantity !== undefined ? String(it.quantity) : null,
      budgetRate: isLeaf && it.rate !== undefined ? (it.rate * (it.budgetFactor ?? 0.85)).toFixed(2) : null,
      isLeaf,
      status: it.status ?? "confirmed",
      // Confirmed items carry the values they were confirmed at (ADR 0012).
      originalQuantity: isLeaf && (it.status ?? "confirmed") === "confirmed" && it.quantity !== undefined ? String(it.quantity) : null,
      originalRate: isLeaf && (it.status ?? "confirmed") === "confirmed" && it.rate !== undefined ? it.rate.toFixed(2) : null,
    });
  }
  await tx.insert(s.boqItems).values(rows);
  return new Map([...byCode.entries()].map(([k, v]) => [k, v.id]));
}
