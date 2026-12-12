import { Injectable, Logger, type OnApplicationBootstrap } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { isEntityType } from "@pmis/shared";
import { formatDate } from "../common/dates";
import { InjectDb, type Db } from "../common/db.module";
import { EntityRefs, moduleOf } from "../common/entity-refs";
import { projectLabels } from "../common/labels";
import { JobsService } from "../jobs/jobs.service";
import { NotificationsService } from "../notifications/notifications.service";

/** Queue and schedule name of the reminder run. Its payload is empty. */
export const TASK_REMINDERS_QUEUE = "tasks.reminders";
/** Every hour on the hour (UTC): each project's day starts at a different UTC hour, so an hourly run reaches every timezone soon after midnight. */
export const TASK_REMINDERS_CRON = "0 * * * *";
const BATCH = 200;

/**
 * On tasks t with projects p: open, assigned, past its due date and not yet reminded today, both in the project's
 * timezone.
 */
const today = sql`(now() at time zone p.timezone)::date`;
const dueForReminder = sql`t.status = 'open' and t.assignee_id is not null and t.due_date < ${today}
  and (t.last_reminded_at is null or (t.last_reminded_at at time zone p.timezone)::date < ${today})`;

/**
 * Reminders for overdue tasks (domain model 17, ADR 0022): until an open task past its due date closes, its assignee is
 * reminded once a day, a day being the project's. Runs as a scheduled job; safe to run twice and on many API
 * instances at once, because each reminder first claims the task's day by setting `last_reminded_at`.
 */
@Injectable()
export class TaskReminders implements OnApplicationBootstrap {
  private readonly log = new Logger("TaskReminders");

  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly notifications: NotificationsService,
    private readonly refs: EntityRefs,
  ) {}

  async onApplicationBootstrap() {
    await this.jobs.work(TASK_REMINDERS_QUEUE, () => this.run().then(() => undefined));
    await this.jobs.schedule(TASK_REMINDERS_QUEUE, TASK_REMINDERS_CRON);
  }

  /** Sends every reminder due now, tenant by tenant. Returns how many were sent. */
  async run(): Promise<number> {
    const tenants = (await this.db.execute(sql`select id from tenants order by id`)).rows as { id: string }[];
    let sent = 0;
    for (const t of tenants) sent += await this.runTenant(t.id);
    if (sent) this.log.log(`Sent ${sent} overdue task reminder(s)`);
    return sent;
  }

  private async runTenant(tenantId: string): Promise<number> {
    let sent = 0;
    for (;;) {
      const due = (await this.db.execute(sql`
        select t.id from tasks t join projects p on p.id = t.project_id and p.tenant_id = t.tenant_id
        where t.tenant_id = ${tenantId} and ${dueForReminder}
        order by t.due_date, t.id
        limit ${BATCH}
      `)).rows as { id: string }[];
      for (const { id } of due) if (await this.remind(tenantId, id)) sent++;
      if (due.length < BATCH) return sent;
    }
  }

  /** Claims today's reminder of one task and tells its assignee, in one transaction. False when another run got there first. */
  private remind(tenantId: string, taskId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const res = await tx.execute(sql`
        update tasks t set last_reminded_at = now()
        from projects p
        where t.id = ${taskId} and t.tenant_id = ${tenantId} and p.id = t.project_id and p.tenant_id = t.tenant_id and ${dueForReminder}
        returning t.id, t.title, t.due_date::text as due_date, t.project_id, t.assignee_id, t.entity_type, t.entity_id
      `);
      const task = res.rows[0] as { id: string; title: string; due_date: string; project_id: string; assignee_id: string; entity_type: string | null; entity_id: string | null } | undefined;
      if (!task) return false;
      // Someone who can no longer open the record (left the project, or their role changed) is not told about it.
      const module = task.entity_type && isEntityType(task.entity_type) ? moduleOf(task.entity_type) : "tasks";
      if (!(await this.refs.viewers(tenantId, task.project_id, module, [task.assignee_id], tx)).has(task.assignee_id)) return false;
      const { label } = await projectLabels(tx, tenantId, task.project_id);
      await this.notifications.notify(tx, {
        tenantId,
        kind: "task_reminder",
        recipientIds: [task.assignee_id],
        projectId: task.project_id,
        entityType: task.entity_type,
        entityId: task.entity_id,
        taskId: task.id,
        actorId: null,
        title: `Overdue ${label("task").toLowerCase()}: ${task.title}`,
        body: `It was due ${formatDate(task.due_date)}. Mark it done once it is.`,
      });
      return true;
    });
  }
}

