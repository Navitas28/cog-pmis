import { and, count, eq, inArray, notInArray, type SQL } from "drizzle-orm";
import type { Db } from "../../common/db.module";
import { boqItems, contracts } from "../../db/schema";
import type { GapRuleScope } from "../gap-rule";

/**
 * Counts the BOQ items of the project's upstream contract that carry quantity and rate (leaf items still in the
 * contract: not cancelled, and not new items proposed on a variation, whose values are on the variation line) and match
 * `missing`. Narrows to scope.boqItemIds when given.
 */
export async function countBoqItems(db: Db, scope: GapRuleScope, missing: SQL): Promise<number> {
  if (scope.boqItemIds && !scope.boqItemIds.length) return 0;
  const [row] = await db
    .select({ n: count() })
    .from(boqItems)
    .innerJoin(contracts, and(eq(contracts.id, boqItems.contractId), eq(contracts.tenantId, boqItems.tenantId)))
    .where(
      and(
        eq(boqItems.tenantId, scope.tenantId),
        eq(boqItems.projectId, scope.projectId),
        eq(contracts.direction, "upstream"),
        eq(boqItems.isLeaf, true),
        notInArray(boqItems.status, ["cancelled", "proposed"]),
        scope.boqItemIds ? inArray(boqItems.id, [...scope.boqItemIds]) : undefined,
        missing,
      ),
    );
  return row?.n ?? 0;
}
