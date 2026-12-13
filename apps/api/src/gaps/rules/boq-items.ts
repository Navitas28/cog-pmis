import { and, count, eq, inArray, notInArray, type SQL } from "drizzle-orm";
import type { Db } from "../../common/db.module";
import { boqItems, contracts } from "../../db/schema";
import type { GapRuleScope } from "../gap-rule";

/**
 * The BOQ items of the upstream contract that carry quantity and rate (leaf items still in the contract: not cancelled,
 * and not new items proposed on a variation, whose values are on the variation line) and match `missing`.
 */
const countedByProject = (db: Db, by: SQL | undefined, missing: SQL) =>
  db
    .select({ projectId: boqItems.projectId, n: count() })
    .from(boqItems)
    .innerJoin(contracts, and(eq(contracts.id, boqItems.contractId), eq(contracts.tenantId, boqItems.tenantId)))
    .where(and(by, eq(contracts.direction, "upstream"), eq(boqItems.isLeaf, true), notInArray(boqItems.status, ["cancelled", "proposed"]), missing))
    .groupBy(boqItems.projectId);

/** Counts the project's BOQ items that match `missing` (see countedByProject). Narrows to scope.boqItemIds when given. */
export async function countBoqItems(db: Db, scope: GapRuleScope, missing: SQL): Promise<number> {
  if (scope.boqItemIds && !scope.boqItemIds.length) return 0;
  const by = and(eq(boqItems.tenantId, scope.tenantId), eq(boqItems.projectId, scope.projectId), scope.boqItemIds ? inArray(boqItems.id, [...scope.boqItemIds]) : undefined);
  const [row] = await countedByProject(db, by, missing);
  return row?.n ?? 0;
}

/** The same count for many projects of a tenant in one query, by project id. */
export async function countBoqItemsByProject(db: Db, tenantId: string, projectIds: readonly string[], missing: SQL): Promise<Map<string, number>> {
  if (!projectIds.length) return new Map();
  const rows = await countedByProject(db, and(eq(boqItems.tenantId, tenantId), inArray(boqItems.projectId, [...projectIds])), missing);
  return new Map(rows.map((r) => [r.projectId, r.n]));
}
