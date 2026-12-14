import { Injectable } from "@nestjs/common";
import { and, count, eq } from "drizzle-orm";
import { type Db, InjectDb } from "../../common/db.module";
import { locationNodes } from "../../db/schema";
import { locationWithoutAllocations } from "../../locations/location-gaps";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";

/** Leaf locations with no allocation: no work is planned there, so their progress and value stay empty. */
@Injectable()
@RegisterGapRule()
export class LocationNoAllocationsRule implements GapRule<"location_no_allocations"> {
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
          locationWithoutAllocations("location_nodes"),
        ),
      );
    return row?.n ?? 0;
  }
}
