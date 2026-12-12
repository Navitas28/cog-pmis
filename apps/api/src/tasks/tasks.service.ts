import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { APPROVAL_TASK_ENTITY, can, type TaskStatus } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { todayIn } from "../common/dates";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";

export interface TaskFilter {
  scope: "mine" | "all";
  status?: TaskStatus;
  projectId?: string;
}

export interface TaskRow {
  id: string;
  title: string;
  status: string;
  dueDate: string | null;
  overdue: boolean;
  projectId: string | null;
  projectName: string | null;
  projectCode: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  entityType: string | null;
  entityId: string | null;
  periodId: string | null;
}

/** Tasks (domain model 17), visible on the projects the caller can access. */
@Injectable()
export class TasksService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
  ) {}

  /** Projects the caller can see: all of the tenant's when their role sees every project, else member projects. */
  private visible(ctx: RequestContext) {
    return ctx.access.allProjects
      ? sql`true`
      : sql`exists (select 1 from project_members pm where pm.project_id = t.project_id and pm.membership_id = ${ctx.membershipId} and pm.tenant_id = ${ctx.tenantId})`;
  }

  async list(ctx: RequestContext, f: TaskFilter): Promise<TaskRow[]> {
    const res = await this.db.execute(sql`
      select t.id, t.title, t.status, t.due_date::text as due_date, t.project_id, p.name as project_name, p.code as project_code, p.timezone,
             t.assignee_id, i.name as assignee_name, t.entity_type, t.entity_id, t.period_id
      from tasks t
      left join projects p on p.id = t.project_id
      left join identities i on i.id = t.assignee_id
      where t.tenant_id = ${ctx.tenantId} and ${this.visible(ctx)}
        ${f.scope === "mine" || !can(ctx.access, "tasks", "view") ? sql`and t.assignee_id = ${ctx.identityId}` : sql``}
        ${f.status ? sql`and t.status = ${f.status}` : sql``}
        ${f.projectId ? sql`and t.project_id = ${f.projectId}` : sql``}
      order by t.status, t.due_date nulls last, t.created_at
      limit 500
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => {
      const due = (r.due_date as string) ?? null;
      return {
        id: String(r.id),
        title: String(r.title),
        status: String(r.status),
        dueDate: due,
        overdue: r.status === "open" && due !== null && due < todayIn((r.timezone as string) ?? "UTC"),
        projectId: (r.project_id as string) ?? null,
        projectName: (r.project_name as string) ?? null,
        projectCode: (r.project_code as string) ?? null,
        assigneeId: (r.assignee_id as string) ?? null,
        assigneeName: (r.assignee_name as string) ?? null,
        entityType: (r.entity_type as string) ?? null,
        entityId: (r.entity_id as string) ?? null,
        periodId: (r.period_id as string) ?? null,
      };
    });
  }

  /** Marks a task done or reopens it. The assignee may, and so may roles with edit on tasks. */
  async setStatus(ctx: RequestContext, taskId: string, status: TaskStatus) {
    if (!isUuid(taskId)) throw new NotFoundException("Task not found");
    return this.db.transaction(async (tx) => {
      const res = await tx.execute(sql`select t.id, t.status, t.assignee_id, t.entity_type from tasks t where t.id = ${taskId} and t.tenant_id = ${ctx.tenantId} and ${this.visible(ctx)} for update`);
      const t = res.rows[0] as Record<string, unknown> | undefined;
      if (!t) throw new NotFoundException("Task not found");
      if (t.entity_type === APPROVAL_TASK_ENTITY) throw new ConflictException("An approval task closes when the step is decided. Open the approval to decide it.");
      if (t.assignee_id !== ctx.identityId && !can(ctx.access, "tasks", "edit")) throw new ForbiddenException("Only the owner, or someone whose role edits tasks, can change this task");
      await tx.execute(sql`update tasks set status = ${status}, done_at = ${status === "done" ? sql`now()` : null} where id = ${taskId} and tenant_id = ${ctx.tenantId}`);
      await this.audit.record(ctx, { action: "set_task_status", entityType: "task", entityId: taskId, before: { status: t.status }, after: { status } }, tx);
      return { id: taskId, status };
    });
  }
}
