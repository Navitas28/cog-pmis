import { Injectable } from "@nestjs/common";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { type Db, InjectDb } from "../../common/db.module";
import { contracts } from "../../db/schema";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";

/** Upstream contracts with no customer: a bill would go to no one. Project-wide, so it ignores the scope's records. */
@Injectable()
@RegisterGapRule()
export class ContractNoCustomerRule implements GapRule<"contract_no_customer"> {
  readonly key = "contract_no_customer" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  async count(scope: GapRuleScope) {
    const [row] = await this.db
      .select({ n: count() })
      .from(contracts)
      .where(and(eq(contracts.tenantId, scope.tenantId), eq(contracts.projectId, scope.projectId), eq(contracts.direction, "upstream"), isNull(contracts.partyId)));
    return row?.n ?? 0;
  }

  async countByProject(tenantId: string, projectIds: readonly string[]) {
    if (!projectIds.length) return new Map<string, number>();
    const rows = await this.db
      .select({ projectId: contracts.projectId, n: count() })
      .from(contracts)
      .where(and(eq(contracts.tenantId, tenantId), inArray(contracts.projectId, [...projectIds]), eq(contracts.direction, "upstream"), isNull(contracts.partyId)))
      .groupBy(contracts.projectId);
    return new Map(rows.map((r) => [r.projectId, r.n]));
  }
}
