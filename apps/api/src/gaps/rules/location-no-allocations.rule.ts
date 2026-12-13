import { Injectable } from "@nestjs/common";
import { and, count, eq, sql } from "drizzle-orm";
import { type Db, InjectDb } from "../../common/db.module";
import { allocations, locationNodes } from "../../db/schema";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";

/** Leaf locations with no allocation: no work is planned there, so their progress and value stay empty. */
@Injectable()
@RegisterGapRule()
export class LocationNoAllocationsRule implements GapRule {
  readonly key = "location_no_allocations" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  async count(scope: GapRuleScope) {
    const [row] = await this.db
      .select({ n: count() })
      .from(locationNodes)
      .where(
        and(
          eq(locationNodes.tenantId, scope.tenantId),
          eq(locationNodes.projectId, scope.projectId),
          sql`not exists (select 1 from ${locationNodes} c where c.parent_id = ${locationNodes.id} and c.tenant_id = ${locationNodes.tenantId})`,
          sql`not exists (select 1 from ${allocations} a where a.location_node_id = ${locationNodes.id} and a.tenant_id = ${locationNodes.tenantId})`,
        ),
      );
    return row?.n ?? 0;
  }
}
