import { Injectable } from "@nestjs/common";
import { and, count, eq } from "drizzle-orm";
import { type Db, InjectDb } from "../../common/db.module";
import { baselines } from "../../db/schema";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";

/** No active baseline: planned progress, planned value and variance have nothing to compare with. Counts 1 or 0. */
@Injectable()
@RegisterGapRule()
export class NoBaselineRule implements GapRule<"no_baseline"> {
  readonly key = "no_baseline" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  async count(scope: GapRuleScope) {
    const [row] = await this.db
      .select({ n: count() })
      .from(baselines)
      .where(and(eq(baselines.tenantId, scope.tenantId), eq(baselines.projectId, scope.projectId), eq(baselines.active, true)));
    return row?.n ? 0 : 1;
  }
}
