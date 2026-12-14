import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { type Db, InjectDb } from "../../common/db.module";
import { pendingLinkedWork } from "../../schedule/pending-links";
import { type GapRule, type GapRuleScope, RegisterGapRule } from "../gap-rule";

/**
 * Activities with pending linked work (ADR 0026, pendingLinkedWork): their location or BOQ item text names work, but
 * they are linked to no allocation yet, so they carry no value or progress.
 */
@Injectable()
@RegisterGapRule()
export class ActivityPendingLinkRule implements GapRule<"activity_pending_link"> {
  readonly key = "activity_pending_link" as const;
  constructor(@InjectDb() private readonly db: Db) {}

  async count(scope: GapRuleScope) {
    const res = await this.db.execute(sql`
      select count(*)::int as n from activities a
      where a.tenant_id = ${scope.tenantId} and a.project_id = ${scope.projectId} and ${pendingLinkedWork("a")}
    `);
    return (res.rows[0] as { n: number } | undefined)?.n ?? 0;
  }
}
