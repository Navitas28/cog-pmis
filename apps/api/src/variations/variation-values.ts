/**
 * Pure rules of variations (domain model 10.7, ADR 0012): how a variation line changes a BOQ item's current quantity
 * and rate, what the line is worth, and the contract value report. Free of the database, so they are unit tested on
 * their own.
 *
 * Every line is valued against the item as it stands when the line applies, and lines apply in order. That makes the
 * values telescope: original value plus every approved line value is exactly the current quantity times current rate.
 * Quantities have at most 4 decimals and rates 2, so every product is exact at 6 decimals; all arithmetic is on
 * decimal strings through BigInt, never floating point.
 */
import { decimal, type VariationLineKind } from "@pmis/shared";

export { decimal };

/** A BOQ item's current state as far as variations are concerned. */
export interface ItemState {
  quantity: string;
  rate: string | null;
  status: string;
}

export interface LineChange {
  kind: VariationLineKind;
  /** Quantity change (+ or -) for `quantity`; the item's quantity for `new_item`. */
  quantityChange: string | null;
  /** New rate for `rate` and `new_item`. */
  rate: string | null;
}

/** A line that cannot apply. The message is shown to the user. */
export class VariationRuleError extends Error {}

/** Applies one line to an item (null for a new item) and returns the item afterwards and the line's value. */
export function applyLine(item: ItemState | null, line: LineChange): { item: ItemState; value: string } {
  if (line.kind === "new_item") {
    if (line.quantityChange === null || decimal.cmp(line.quantityChange, "0") <= 0) throw new VariationRuleError("A new item needs a quantity above zero");
    if (line.rate === null) throw new VariationRuleError("A new item needs a rate");
    const quantity = decimal.norm(line.quantityChange);
    const rate = decimal.norm(line.rate);
    return { item: { quantity, rate, status: "confirmed" }, value: decimal.mul(quantity, rate) };
  }
  if (!item) throw new VariationRuleError("The item of this line no longer exists");
  if (item.status === "cancelled") throw new VariationRuleError("This item is cancelled, so it cannot change any more");
  const quantity = decimal.norm(item.quantity);
  const rate = item.rate === null ? "0" : decimal.norm(item.rate);
  switch (line.kind) {
    case "quantity": {
      if (line.quantityChange === null) throw new VariationRuleError("A quantity change needs a quantity");
      const next = decimal.add(quantity, line.quantityChange);
      if (decimal.cmp(next, "0") < 0) throw new VariationRuleError(`This change would take the quantity below zero (it is ${quantity})`);
      return { item: { ...item, quantity: next, rate: item.rate }, value: decimal.mul(line.quantityChange, rate) };
    }
    case "rate": {
      if (line.rate === null) throw new VariationRuleError("A rate change needs a rate");
      const next = decimal.norm(line.rate);
      return { item: { ...item, quantity, rate: next }, value: decimal.mul(quantity, decimal.sub(next, rate)) };
    }
    case "cancel":
      return { item: { ...item, quantity: "0", rate: item.rate === null ? null : rate, status: "cancelled" }, value: decimal.neg(decimal.mul(quantity, rate)) };
  }
}

/** Applies lines on one item in order. */
export function applyLines(item: ItemState | null, lines: LineChange[]): { item: ItemState | null; values: string[] } {
  let current = item;
  const values: string[] = [];
  for (const l of lines) {
    const r = applyLine(current, l);
    current = r.item;
    values.push(r.value);
  }
  return { item: current, values };
}

export interface ValuedLine {
  variationStatus: string;
  /** proposed, approved or rejected */
  lineStatus: string;
  /** Approved value for approved lines; proposed value otherwise. */
  value: string;
}

export interface ContractValues {
  /** Confirmed items at their original quantity and rate. */
  original: string;
  approved: string;
  /** Lines of submitted variations, waiting for a decision. */
  pending: string;
  rejected: string;
  /** Original plus approved. */
  revised: string;
}

/** The contract value report (domain model 10.7). Draft variations are not counted anywhere until submitted. */
export function contractValues(input: { original: string; lines: ValuedLine[] }): ContractValues {
  const pick = (f: (l: ValuedLine) => boolean) => decimal.sum(input.lines.filter(f).map((l) => l.value));
  const approved = pick((l) => l.lineStatus === "approved");
  return {
    original: decimal.norm(input.original),
    approved,
    pending: pick((l) => l.variationStatus === "submitted" && l.lineStatus === "proposed"),
    // A line the approver marked rejected counts once the variation is decided.
    rejected: pick((l) => l.lineStatus === "rejected" && l.variationStatus !== "submitted"),
    revised: decimal.add(input.original, approved),
  };
}
