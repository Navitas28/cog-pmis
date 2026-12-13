import { categoriesOf, inSentence, matchCategory, type VerticalPack } from "@pmis/shared";
import { sql } from "drizzle-orm";
import type { DbOrTx } from "../imports/adapter";
import { uuidArray } from "../imports/sql";

type Label = (key: string, form: "one" | "many") => string;

/**
 * Item categories of BOQ items (domain model 9.2). A category is one of the project's vertical pack categories or
 * empty, and picks the stage list progress on the item is recorded by. Shared by the BOQ screen and the BOQ import.
 */

/** The category key an API input names: a key of the pack (any case), null for none; throws the message when unknown. */
export function categoryInput(pack: VerticalPack, value: string | null, label: Label): string | null {
  if (value === null || !value.trim()) return null;
  const key = matchCategory(pack, value);
  if (key) return key;
  const allowed = categoriesOf(pack);
  throw new Error(
    allowed.length
      ? `"${value}" is not a ${inSentence(label("category", "one"))} of this ${inSentence(label("project", "one"))}. Use one of ${allowed.map((k) => `${k} (${label(k, "one")})`).join(", ")}, or null for none.`
      : `This ${inSentence(label("project", "one"))} has no ${inSentence(label("category", "many"))}, so leave the ${inSentence(label("category", "one"))} empty.`,
  );
}

/**
 * Progress entries recorded by stage on the allocations of each item, by item id. Only items with such entries are in
 * the map. A category change of these items makes later updates use another stage list (domain model 12.3).
 */
export async function stagedProgress(db: DbOrTx, tenantId: string, itemIds: readonly string[]): Promise<Map<string, number>> {
  if (!itemIds.length) return new Map();
  const res = await db.execute(sql`
    select a.boq_item_id, count(*)::int as n
    from progress_entries pe join allocations a on a.id = pe.allocation_id and a.tenant_id = pe.tenant_id
    where pe.tenant_id = ${tenantId} and a.tenant_id = ${tenantId} and pe.stage is not null and a.boq_item_id = any(${uuidArray([...itemIds])})
    group by a.boq_item_id
  `);
  return new Map((res.rows as { boq_item_id: string; n: number }[]).map((r) => [r.boq_item_id, Number(r.n)]));
}

/** What a category change does to an item with progress recorded by stage, for the confirmation people give. */
export function stagedChangeMessage(code: string, updates: number, label: Label): string {
  const what = `${updates} ${updates === 1 ? inSentence(label("progress_entry", "one")) : inSentence(label("progress_entry", "many"))}`;
  return (
    `${code} has ${what} recorded by ${inSentence(label("stage", "one"))}. They stay as recorded, with their quantities; ` +
    `later updates use the ${inSentence(label("stage", "many"))} of the new ${inSentence(label("category", "one"))}. Confirm to change it.`
  );
}

/** Error code of the conflict that asks for that confirmation. */
export const STAGED_CATEGORY_CHANGE = "category_change_with_staged_progress";
