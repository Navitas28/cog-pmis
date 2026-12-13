import { Injectable } from "@nestjs/common";
import { isNull } from "drizzle-orm";
import { type Db, InjectDb } from "../../common/db.module";
import { boqItems } from "../../db/schema";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";
import { countBoqItems } from "./boq-items";

/** BOQ items with no rate: their value counts as zero in every money figure. */
@Injectable()
@RegisterGapRule()
export class BoqItemNoRateRule implements GapRule {
  readonly key = "boq_item_no_rate" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  count(scope: GapRuleScope) {
    return countBoqItems(this.db, scope, isNull(boqItems.rate));
  }
}
