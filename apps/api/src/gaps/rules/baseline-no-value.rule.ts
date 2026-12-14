import { Injectable } from "@nestjs/common";
import { type Db, InjectDb } from "../../common/db.module";
import { baselineWithoutValue, planFacts } from "../../schedule/plan-facts";
import { type GapCount, type GapRule, type GapRuleScope, NOT_APPLICABLE, RegisterGapRule } from "../gap-rule";

/**
 * The project's active baseline when its dated activities carry no planned value (the value that weighs planned
 * progress) while the project's allocations carry value: a baseline frozen before the work was priced and assigned.
 * Not applicable until the project has a plan and allocated value. Project status reads the same facts (planFacts,
 * reason baseline_no_value). Counts 1, with the baseline's name, or 0.
 */
@Injectable()
@RegisterGapRule()
export class BaselineNoValueRule implements GapRule<"baseline_no_value"> {
  readonly key = "baseline_no_value" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  async count(scope: GapRuleScope): Promise<GapCount<"baseline_no_value">> {
    const facts = (await planFacts(this.db, scope.tenantId, [scope.projectId])).get(scope.projectId);
    const name = facts ? baselineWithoutValue(facts) : null;
    if (name === null) return NOT_APPLICABLE;
    return name === false ? 0 : { count: 1, name };
  }
}
