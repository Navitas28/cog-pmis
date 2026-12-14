import type { BoqRow } from "@/lib/types";

/** What the BOQ grid's "Assigned to locations" cell shows for a row. */
export type AssignedState = { kind: "share"; percent: number } | { kind: "needs_quantity" } | null;

/**
 * The share of a leaf item's quantity placed at locations (domain model 10.4). An allocation places part of the
 * quantity, so a leaf with no quantity cannot be assigned yet (ADR 0026, "Allocations without quantities are not
 * created"): the cell asks for the quantity instead of staying blank. Parents are not placed and show nothing.
 */
export function assignedState(row: Pick<BoqRow, "isLeaf" | "quantity" | "allocatedQuantity">): AssignedState {
  if (!row.isLeaf) return null;
  const quantity = Number(row.quantity ?? 0);
  if (!(quantity > 0)) return { kind: "needs_quantity" };
  return { kind: "share", percent: Math.min(100, (Number(row.allocatedQuantity) / quantity) * 100) };
}
