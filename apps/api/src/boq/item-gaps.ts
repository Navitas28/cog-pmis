import { type GapRuleKey } from "@pmis/shared";
import { type SQL, sql } from "drizzle-orm";

/** The gap rules about single BOQ items (ADR 0026). */
export const BOQ_ITEM_GAP_RULES = ["boq_item_no_rate", "boq_item_no_quantity", "boq_item_no_unit"] as const satisfies readonly GapRuleKey[];
export type BoqItemGapRule = (typeof BOQ_ITEM_GAP_RULES)[number];

/**
 * A BOQ item the item rules look at: a leaf of the project's upstream contract that carries quantity and rate itself,
 * so not cancelled and not a new item proposed on a variation (its values are on the variation line).
 * `item` is the SQL alias of the boq_items table in the query.
 */
const countedItem = (item: string) => {
  const i = sql.raw(item);
  return sql`(${i}.is_leaf and ${i}.status not in ('cancelled', 'proposed')
    and exists (select 1 from contracts c where c.id = ${i}.contract_id and c.tenant_id = ${i}.tenant_id and c.direction = 'upstream'))`;
};

/**
 * One predicate per item rule: the gap rule counts the items it holds for, and the BOQ list marks the same items, so
 * the rows a fix link shows are the rows the gap counts. `item` is the SQL alias of the boq_items table in the query.
 */
export const BOQ_ITEM_GAPS: Record<BoqItemGapRule, (item: string) => SQL> = {
  boq_item_no_rate: (item) => sql`(${countedItem(item)} and ${sql.raw(item)}.rate is null)`,
  boq_item_no_quantity: (item) => sql`(${countedItem(item)} and ${sql.raw(item)}.quantity is null)`,
  boq_item_no_unit: (item) => sql`(${countedItem(item)} and coalesce(trim(${sql.raw(item)}.unit), '') = '')`,
};

/**
 * A BOQ item that carries value: one the item rules look at, with both a quantity and a rate above 0. A project with
 * none has no value to weigh planned progress by (project status no_value, reason no_priced_items).
 */
export const pricedItem = (item: string): SQL => sql`(${countedItem(item)} and ${sql.raw(item)}.quantity > 0 and ${sql.raw(item)}.rate > 0)`;
