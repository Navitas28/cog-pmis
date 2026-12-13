import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { type Db, InjectDb } from "../../common/db.module";
import { boqItems } from "../../db/schema";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";
import { countBoqItems, countBoqItemsByProject } from "./boq-items";

/** BOQ items with no unit (or a blank one): their quantities cannot be read. */
@Injectable()
@RegisterGapRule()
export class BoqItemNoUnitRule implements GapRule {
  readonly key = "boq_item_no_unit" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  count(scope: GapRuleScope) {
    return countBoqItems(this.db, scope, sql`coalesce(trim(${boqItems.unit}), '') = ''`);
  }

  countByProject(tenantId: string, projectIds: readonly string[]) {
    return countBoqItemsByProject(this.db, tenantId, projectIds, sql`coalesce(trim(${boqItems.unit}), '') = ''`);
  }
}
