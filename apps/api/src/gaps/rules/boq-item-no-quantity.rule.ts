import { Injectable } from "@nestjs/common";
import { isNull } from "drizzle-orm";
import { type Db, InjectDb } from "../../common/db.module";
import { boqItems } from "../../db/schema";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";
import { countBoqItems, countBoqItemsByProject } from "./boq-items";

/** BOQ items with no quantity: nothing can be allocated, measured or billed against them. */
@Injectable()
@RegisterGapRule()
export class BoqItemNoQuantityRule implements GapRule {
  readonly key = "boq_item_no_quantity" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  count(scope: GapRuleScope) {
    return countBoqItems(this.db, scope, isNull(boqItems.quantity));
  }

  countByProject(tenantId: string, projectIds: readonly string[]) {
    return countBoqItemsByProject(this.db, tenantId, projectIds, isNull(boqItems.quantity));
  }
}
