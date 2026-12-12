/**
 * Roll-up totals after an inline edit (backlog F2): the edited leaf is valued again and each of its ancestors becomes
 * the sum of its children, the same rule the API applies (domain model 10.2). The screen shows this at once, before the
 * saved BOQ comes back. Exact decimals through BigInt, never floating point.
 */
import { decimal } from "@pmis/shared";
import type { BoqRow } from "@/lib/types";

export type MoneyRow = Pick<
  BoqRow,
  "id" | "parentId" | "isLeaf" | "quantity" | "rate" | "budgetQuantity" | "budgetRate" | "allocatedQuantity" | "doneQuantity" | "amount" | "budgetAmount" | "doneAmount"
>;

/** The fields of a leaf that change its money. */
export const LEAF_MONEY_FIELDS = ["quantity", "rate", "budgetQuantity", "budgetRate"] as const;
export type LeafMoneyField = (typeof LEAF_MONEY_FIELDS)[number];
/** An edit of those fields, as decimal strings (null clears the field). */
export type LeafEdit = Partial<Pick<MoneyRow, LeafMoneyField>>;

const MONEY = ["amount", "budgetAmount", "doneAmount"] as const;

const minDecimal = (a: string, b: string) => (decimal.cmp(a, b) <= 0 ? a : b);

/** A leaf's money from its own fields, as the API computes it. */
function leafMoney(r: MoneyRow): Pick<MoneyRow, (typeof MONEY)[number]> {
  const rate = r.rate ?? "0";
  return {
    amount: decimal.mul(r.quantity ?? "0", rate),
    budgetAmount: decimal.mul(r.budgetQuantity ?? r.quantity ?? "0", r.budgetRate ?? "0"),
    doneAmount: decimal.mul(minDecimal(r.doneQuantity, r.allocatedQuantity), rate),
  };
}

/**
 * The rows with one leaf edited and its ancestors rolled up again. Rows outside the edited branch keep their identity,
 * so the grid redraws only the branch. An unknown id or a parent row returns the rows unchanged.
 */
export function withLeafEdit<T extends MoneyRow>(rows: readonly T[], id: string, edit: LeafEdit): T[] {
  const index = rows.findIndex((r) => r.id === id);
  const target = rows[index];
  if (!target || !target.isLeaf) return rows as T[];
  const next = [...rows];
  const edited = { ...target, ...edit };
  next[index] = { ...edited, ...leafMoney(edited) };

  const children = new Map<string, number[]>();
  const indexOf = new Map<string, number>();
  next.forEach((r, i) => {
    indexOf.set(r.id, i);
    if (r.parentId !== null) {
      const list = children.get(r.parentId);
      if (list) list.push(i);
      else children.set(r.parentId, [i]);
    }
  });
  for (let parentId = target.parentId; parentId !== null; ) {
    const i = indexOf.get(parentId);
    if (i === undefined) break;
    const kids = (children.get(parentId) ?? []).map((k) => next[k]!);
    const parent = { ...next[i]! };
    for (const f of MONEY) parent[f] = decimal.sum(kids.map((k) => k[f]));
    next[i] = parent;
    parentId = parent.parentId;
  }
  return next;
}
