import { decimal, inSentence } from "@pmis/shared";

/**
 * The rules of placing a BOQ item at a location (domain model 10.4), shared by assigning on screen and importing a
 * file, so both refuse the same things with the same words. Quantities are decimal strings; domain words come from
 * the project's label helper.
 */

export type LabelFn = (key: string, form: "one" | "many") => string;

const words = (label: LabelFn, key: string, form: "one" | "many") => inSentence(label(key, form));

/** Why an item cannot be assigned to locations (it has sub-items, or it is cancelled), or null. */
export function itemRefusal(item: { code: string; isLeaf: boolean; status: string }, label: LabelFn): string | null {
  const places = words(label, "location", "many");
  if (!item.isLeaf) {
    const subs = words(label, "sub_item", "many");
    return `${label("boq_item", "one")} ${item.code} has ${subs}; only ${words(label, "boq_item", "many")} without ${subs} can be assigned to ${places}.`;
  }
  if (item.status === "cancelled") return `${label("boq_item", "one")} ${item.code} is cancelled, so it cannot be assigned to ${places}.`;
  return null;
}

export interface RangeRefusal {
  field: "fromChainage" | "toChainage";
  message: string;
}

/**
 * Why a chainage range cannot be placed at a location, or null: give both ends or neither, the end not before the
 * start, inside the location's own range when it has one.
 */
export function rangeRefusal(range: { from: string | null; to: string | null }, node: { code: string; fromChainage: string | null; toChainage: string | null }, label: LabelFn): RangeRefusal | null {
  const chainage = words(label, "chainage", "one");
  const { from, to } = range;
  if (from === null && to === null) return null;
  if (from === null || to === null) return { field: from === null ? "fromChainage" : "toChainage", message: `Give both the start and the end ${chainage}.` };
  if (decimal.cmp(to, from) < 0) return { field: "toChainage", message: `The end ${chainage} must not be before the start ${chainage}.` };
  if (node.fromChainage !== null && node.toChainage !== null && (decimal.cmp(from, node.fromChainage) < 0 || decimal.cmp(to, node.toChainage) > 0)) {
    return { field: "fromChainage", message: `The ${chainage} range must lie inside ${node.code}'s range, ${decimal.norm(node.fromChainage)} to ${decimal.norm(node.toChainage)}.` };
  }
  return null;
}

/**
 * How much of an item may be placed: its current quantity plus increases waiting on submitted variations. Work may
 * run ahead of a variation's approval (product owner decision, backlog C2); the item position view flags it.
 */
export function assignable(quantity: string | null, pendingIncrease: string | null | undefined): string {
  return decimal.add(quantity ?? "0", pendingIncrease ?? "0");
}

/** What is left to place of an item, never below zero, to three decimals as people read it. */
export function leftToAssign(limit: string, allocated: string): string {
  const left = decimal.sub(limit, allocated);
  return decimal.cmp(left, "0") < 0 ? "0" : decimal.norm(decimal.round(left, 3));
}

/** Why an allocation's quantity cannot be set below the work already reported as done on it, or null. */
export function doneRefusal(quantity: string, done: string): string | null {
  return decimal.cmp(quantity, done) < 0 ? `Quantity cannot be less than the ${decimal.norm(done)} already reported as done.` : null;
}
