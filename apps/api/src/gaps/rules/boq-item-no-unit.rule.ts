import { Injectable } from "@nestjs/common";
import { type Db, InjectDb } from "../../common/db.module";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";
import { countBoqItems, countBoqItemsByProject } from "./boq-items";

/** BOQ items with no unit (or a blank one): their quantities cannot be read. */
@Injectable()
@RegisterGapRule()
export class BoqItemNoUnitRule implements GapRule<"boq_item_no_unit"> {
  readonly key = "boq_item_no_unit" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  count(scope: GapRuleScope) {
    return countBoqItems(this.db, scope, this.key);
  }

  countByProject(tenantId: string, projectIds: readonly string[]) {
    return countBoqItemsByProject(this.db, tenantId, projectIds, this.key);
  }
}
