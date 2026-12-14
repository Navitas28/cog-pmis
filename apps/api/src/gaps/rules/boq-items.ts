import { type SQL, and, count, eq, inArray } from "drizzle-orm";
import { BOQ_ITEM_GAPS, type BoqItemGapRule } from "../../boq/item-gaps";
import type { Db } from "../../common/db.module";
import { boqItems } from "../../db/schema";
import type { GapRuleScope } from "../gap-rule";

/**
 * Counts, per project, the BOQ items the item rule holds for (BOQ_ITEM_GAPS, shared with the BOQ list's row marks),
 * among the items matched by `by`.
 */
const countedByProject = (db: Db, by: SQL | undefined, rule: BoqItemGapRule) =>
  db
    .select({ projectId: boqItems.projectId, n: count() })
    .from(boqItems)
    .where(and(by, BOQ_ITEM_GAPS[rule]("boq_items")))
    .groupBy(boqItems.projectId);

/** Counts the project's BOQ items the item rule holds for. Narrows to scope.boqItemIds when given. */
export async function countBoqItems(db: Db, scope: GapRuleScope, rule: BoqItemGapRule): Promise<number> {
  if (scope.boqItemIds && !scope.boqItemIds.length) return 0;
  const by = and(
    eq(boqItems.tenantId, scope.tenantId),
    eq(boqItems.projectId, scope.projectId),
    scope.boqItemIds ? inArray(boqItems.id, [...scope.boqItemIds]) : undefined,
  );
  const [row] = await countedByProject(db, by, rule);
  return row?.n ?? 0;
}

/** The same count for many projects of a tenant in one query, by project id. */
export async function countBoqItemsByProject(
  db: Db,
  tenantId: string,
  projectIds: readonly string[],
  rule: BoqItemGapRule,
): Promise<Map<string, number>> {
  if (!projectIds.length) return new Map();
  const rows = await countedByProject(db, and(eq(boqItems.tenantId, tenantId), inArray(boqItems.projectId, [...projectIds])), rule);
  return new Map(rows.map((r) => [r.projectId, r.n]));
}
