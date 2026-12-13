import { and, count, eq, inArray } from "drizzle-orm";
import { BOQ_ITEM_GAPS, type BoqItemGapRule } from "../../boq/item-gaps";
import type { Db } from "../../common/db.module";
import { boqItems } from "../../db/schema";
import type { GapRuleScope } from "../gap-rule";

/**
 * Counts the BOQ items of the project the item rule holds for (BOQ_ITEM_GAPS, shared with the BOQ list's row marks).
 * Narrows to scope.boqItemIds when given.
 */
export async function countBoqItems(db: Db, scope: GapRuleScope, rule: BoqItemGapRule): Promise<number> {
  if (scope.boqItemIds && !scope.boqItemIds.length) return 0;
  const [row] = await db
    .select({ n: count() })
    .from(boqItems)
    .where(
      and(
        eq(boqItems.tenantId, scope.tenantId),
        eq(boqItems.projectId, scope.projectId),
        scope.boqItemIds ? inArray(boqItems.id, [...scope.boqItemIds]) : undefined,
        BOQ_ITEM_GAPS[rule]("boq_items"),
      ),
    );
  return row?.n ?? 0;
}
