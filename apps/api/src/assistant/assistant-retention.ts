import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { and, eq, lt } from "drizzle-orm";
import { type Db, InjectDb } from "../common/db.module";
import { assistantConversations, assistantTokenUse } from "../db/schema";
import { JobsService } from "../jobs/jobs.service";

/** Queue and schedule name of the clean-up. Its payload is empty. */
export const ASSISTANT_RETENTION_QUEUE = "assistant.retention";
/** Once a day at 02:45 UTC, a quiet hour for Indian projects, after the design sweep. */
export const ASSISTANT_RETENTION_CRON = "45 2 * * *";
/** Days a conversation is kept after its last question (ADR 0045). ASSISTANT_RETENTION_DAYS changes it. */
export const DEFAULT_RETENTION_DAYS = 90;

export const retentionDays = (env: NodeJS.ProcessEnv = process.env) => Number(env.ASSISTANT_RETENTION_DAYS) || DEFAULT_RETENTION_DAYS;

/** Removes conversations, with their questions, once their last question is older than the retention, and old token ledger rows. Safe to run twice. */
@Injectable()
export class AssistantRetention implements OnApplicationBootstrap {
  private readonly log = new Logger("AssistantRetention");

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
  ) {}

  async onApplicationBootstrap() {
    await this.jobs.work(ASSISTANT_RETENTION_QUEUE, () => this.run().then(() => undefined));
    await this.jobs.schedule(ASSISTANT_RETENTION_QUEUE, ASSISTANT_RETENTION_CRON);
  }

  /**
   * Returns how many conversations were removed. Also drops token ledger rows past the daily share's day, kept two days
   * for a margin. Company by company, as every query names its tenant.
   */
  async run(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - retentionDays() * 24 * 3_600_000);
    const spentBefore = new Date(now.getTime() - 2 * 24 * 3_600_000);
    const spenders = await this.db.selectDistinct({ id: assistantTokenUse.tenantId }).from(assistantTokenUse).where(lt(assistantTokenUse.usedAt, spentBefore));
    for (const t of spenders) await this.db.delete(assistantTokenUse).where(and(eq(assistantTokenUse.tenantId, t.id), lt(assistantTokenUse.usedAt, spentBefore)));
    const tenants = await this.db.selectDistinct({ id: assistantConversations.tenantId }).from(assistantConversations).where(lt(assistantConversations.lastQuestionAt, cutoff));
    let removed = 0;
    for (const t of tenants) {
      const gone = await this.db
        .delete(assistantConversations)
        .where(and(eq(assistantConversations.tenantId, t.id), lt(assistantConversations.lastQuestionAt, cutoff)))
        .returning({ id: assistantConversations.id });
      removed += gone.length;
    }
    if (removed) this.log.log(`Removed ${removed} conversation(s) last used before ${cutoff.toISOString().slice(0, 10)}`);
    return removed;
  }
}
