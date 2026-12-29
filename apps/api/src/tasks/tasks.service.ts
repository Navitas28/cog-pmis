import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { APPROVAL_TASK_ENTITY, can, type CommentTaskInput, ENTITY_TYPE_KEYS, ENTITY_TYPES, type EntityType, isEntityType, type ModuleKey, type TaskInput, type TaskManager, type TaskStatus, type TaskUpdateInput } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { formatDate, todayIn } from "../common/dates";
import { EntityRefs, memberName, moduleOf } from "../common/entity-refs";
import { isUuid } from "../common/ids";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { tasks } from "../db/schema";
import { NotificationsService } from "../notifications/notifications.service";
import { ProjectAccessService } from "../projects/project-access.service";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface TaskFilter {
  scope: "mine" | "all";
  status?: TaskStatus;
  projectId?: string;
  /** Open tasks past their due date, in the project's timezone. */
  overdue?: boolean;
  entityType?: string;
  entityId?: string;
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
  // Added with ADR 0022; everything above is unchanged.
  description: string | null;
  /** Label key of the record type (resolve with the label helper), null when there is no record. */
  entityLabelKey: string | null;
  /** How people know the record, for example "2.4 PCC 1:4:8"; null when it is gone or there is none. */
  entityName: string | null;
  /** The record it is about has been deleted (entityName is then null), so there is nothing to open. */
  entityGone: boolean;
  sourceCommentId: string | null;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
  closedAt: string | null;
  closedById: string | null;
  closedByName: string | null;
  lastRemindedAt: string | null;
  /** The feature that made the task and keeps it in step, so it never changes by hand; null for a task a person made. */
  managedBy: TaskManager | null;
}

/** A task to create. Modules that create tasks (approvals, period review) and people both go through TasksService.create. */
export interface NewTask {
  projectId: string;
  title: string;
  description?: string | null;
  assigneeId: string | null;
  dueDate?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  periodId?: string | null;
  sourceCommentId?: string | null;
  /** Who created it; the assignee is told it came from them. */
  createdBy: string | null;
  /** The feature that makes and keeps the task, which locks it against changes by hand. */
  managedBy?: TaskManager | null;
}

/** Details of a task that can change after it is created. */
export interface TaskChanges {
  title?: string;
  description?: string | null;
  assigneeId?: string | null;
  dueDate?: string | null;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? null : new Date(String(v)).toISOString());
const labelKeyOf = (type: string | null) => (!type ? null : type === APPROVAL_TASK_ENTITY ? "approval" : isEntityType(type) ? ENTITY_TYPES[type].labelKey : null);

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === "23505" || err?.cause?.code === "23505";
};

/**
 * Tasks (domain model 17, ADR 0022), visible on the projects the caller can access. Every task is created through
 * `create`, which tells the assignee (in the app, and by email when they get those).
 */
@Injectable()
export class TasksService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly audit: AuditService,
    private readonly access: ProjectAccessService,
    private readonly refs: EntityRefs,
    private readonly notifications: NotificationsService,
  ) {}

  /** Projects the caller can see: all of the tenant's when their role sees every project, else member projects. */
  private visible(ctx: RequestContext) {
    return ctx.access.allProjects
      ? sql`true`
      : sql`exists (select 1 from project_members pm where pm.project_id = t.project_id and pm.membership_id = ${ctx.membershipId} and pm.tenant_id = ${ctx.tenantId})`;
  }

  /**
   * Tasks about a record need view on the record's module, so a task never shows what the role cannot open. The
   * caller's own tasks always show: they could open the record when the task became theirs.
   */
  private recordVisible(ctx: RequestContext) {
    const hidden = ENTITY_TYPE_KEYS.filter((type) => !can(ctx.access, moduleOf(type), "view"));
    if (!hidden.length) return sql`true`;
    return sql`(t.assignee_id = ${ctx.identityId} or t.entity_type is null or t.entity_type not in (${sql.join(
      hidden.map((h) => sql`${h}`),
      sql`, `,
    )}))`;
  }

  async list(ctx: RequestContext, f: TaskFilter & { id?: string }): Promise<TaskRow[]> {
    const tz = sql`coalesce(p.timezone, 'UTC')`;
    const res = await this.db.execute(sql`
      select t.id, t.title, t.description, t.status, t.due_date::text as due_date, t.project_id, p.name as project_name, p.code as project_code, p.timezone,
             t.assignee_id, i.name as assignee_name, t.entity_type, t.entity_id, t.period_id, t.source_comment_id,
             t.created_by, c.name as created_by_name, t.created_at, t.done_at, t.closed_by, x.name as closed_by_name, t.last_reminded_at, t.managed_by
      from tasks t
      left join projects p on p.id = t.project_id and p.tenant_id = t.tenant_id
      left join identities i on i.id = t.assignee_id
      left join identities c on c.id = t.created_by
      left join identities x on x.id = t.closed_by
      where t.tenant_id = ${ctx.tenantId} and ${this.visible(ctx)} and ${this.recordVisible(ctx)}
        ${f.scope === "mine" || !can(ctx.access, "tasks", "view") ? sql`and t.assignee_id = ${ctx.identityId}` : sql``}
        ${f.id ? sql`and t.id = ${f.id}` : sql``}
        ${f.status ? sql`and t.status = ${f.status}` : sql``}
        ${f.projectId ? sql`and t.project_id = ${f.projectId}` : sql``}
        ${f.overdue ? sql`and t.status = 'open' and t.due_date < (now() at time zone ${tz})::date` : sql``}
        ${f.entityType ? sql`and t.entity_type = ${f.entityType}` : sql``}
        ${f.entityId ? sql`and t.entity_id = ${f.entityId}` : sql``}
      order by t.status = 'cancelled', t.status, t.due_date nulls last, t.created_at
      limit 500
    `);
    const rows = res.rows as Record<string, unknown>[];
    const names = await this.refs.names(
      ctx.tenantId,
      rows.map((r) => ({ type: (r.entity_type as string) ?? null, id: (r.entity_id as string) ?? null })),
    );
    return rows.map((r) => {
      const due = (r.due_date as string) ?? null;
      const entityType = (r.entity_type as string) ?? null;
      const entityId = (r.entity_id as string) ?? null;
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
        entityType,
        entityId,
        periodId: (r.period_id as string) ?? null,
        description: (r.description as string) ?? null,
        entityLabelKey: labelKeyOf(entityType),
        entityName: entityType && entityId ? (names.get(`${entityType}:${entityId}`) ?? null) : null,
        // A task is kept when its record goes (a deleted snag cancels its tasks); only types that are named can be found gone.
        entityGone: !!entityType && !!entityId && (isEntityType(entityType) || entityType === APPROVAL_TASK_ENTITY) && !names.has(`${entityType}:${entityId}`),
        sourceCommentId: (r.source_comment_id as string) ?? null,
        createdById: (r.created_by as string) ?? null,
        createdByName: (r.created_by_name as string) ?? null,
        createdAt: iso(r.created_at)!,
        closedAt: iso(r.done_at),
        closedById: (r.closed_by as string) ?? null,
        closedByName: (r.closed_by_name as string) ?? null,
        lastRemindedAt: iso(r.last_reminded_at),
        managedBy: (r.managed_by as TaskManager) ?? null,
      };
    });
  }

  async get(ctx: RequestContext, taskId: string): Promise<TaskRow> {
    if (!isUuid(taskId)) throw new NotFoundException("Task not found");
    const [row] = await this.list(ctx, { scope: "all", id: taskId });
    if (!row) throw new NotFoundException("Task not found");
    return row;
  }

  // ---------- Creating ----------

  /**
   * Inserts tasks in `tx` and tells each assignee. The one way tasks are created: by people, from comments, by the
   * approval engine and by the period review. Callers check who may create them.
   */
  async create(tx: Tx, tenantId: string, list: NewTask[]): Promise<string[]> {
    if (!list.length) return [];
    const rows = await tx
      .insert(tasks)
      .values(
        list.map((t) => ({
          tenantId,
          projectId: t.projectId,
          title: t.title,
          description: t.description ?? null,
          assigneeId: t.assigneeId,
          dueDate: t.dueDate ?? null,
          entityType: t.entityType ?? null,
          entityId: t.entityId ?? null,
          periodId: t.periodId ?? null,
          sourceCommentId: t.sourceCommentId ?? null,
          createdBy: t.createdBy,
          managedBy: t.managedBy ?? null,
        })),
      )
      .returning({ id: tasks.id });
    for (const [i, t] of list.entries()) if (t.assigneeId) await this.tellAssignee(tx, tenantId, rows[i]!.id, t, t.createdBy);
    return rows.map((r) => r.id);
  }

  /** Changes a task's details in `tx`; a new assignee is told. Callers check who may change them. */
  async change(tx: Tx, tenantId: string, taskId: string, changes: TaskChanges, actorId: string | null) {
    const res = await tx.execute(sql`select * from tasks where id = ${taskId} and tenant_id = ${tenantId} for update`);
    const before = res.rows[0] as Record<string, unknown> | undefined;
    if (!before) throw new NotFoundException("Task not found");
    const set: Partial<typeof tasks.$inferInsert> = {};
    if (changes.title !== undefined) set.title = changes.title;
    if (changes.description !== undefined) set.description = changes.description || null;
    if (changes.assigneeId !== undefined) set.assigneeId = changes.assigneeId;
    if (changes.dueDate !== undefined) set.dueDate = changes.dueDate;
    if (!Object.keys(set).length) return;
    await tx.update(tasks).set(set).where(sql`id = ${taskId} and tenant_id = ${tenantId}`);
    if (changes.assigneeId && changes.assigneeId !== before.assignee_id && before.status === "open") {
      await this.tellAssignee(
        tx,
        tenantId,
        taskId,
        {
          projectId: String(before.project_id),
          title: changes.title ?? String(before.title),
          description: changes.description !== undefined ? changes.description : ((before.description as string) ?? null),
          dueDate: changes.dueDate !== undefined ? changes.dueDate : ((before.due_date as string) ?? null),
          entityType: (before.entity_type as string) ?? null,
          entityId: (before.entity_id as string) ?? null,
          assigneeId: changes.assigneeId,
          createdBy: (before.created_by as string) ?? null,
        },
        actorId,
      );
    }
  }

  /** Changes a managed task's details while it is open, for the feature that owns it; a closed or cancelled task stays as it is. */
  async changeIfOpen(tx: Tx, ctx: RequestContext, taskId: string, changes: TaskChanges) {
    const res = await tx.execute(sql`select 1 from tasks where id = ${taskId} and tenant_id = ${ctx.tenantId} and status = 'open'`);
    if (res.rows.length) await this.change(tx, ctx.tenantId, taskId, changes, ctx.identityId);
  }

  /**
   * Closes open tasks as done, in `tx`, for the feature that owns them (a decided approval step, a snag fixed or closed),
   * with a task audit entry for each. Tasks that are not open are left alone. Callers check who may.
   */
  finish(tx: Tx, ctx: RequestContext, taskIds: (string | null)[]) {
    return this.close(tx, ctx, taskIds, "done");
  }

  /**
   * Closes open tasks that are no longer needed (a snag task replaced, unassigned or deleted with its snag), in `tx`.
   * They stay on record, with their notifications and comments, and are never reopened by hand.
   */
  cancel(tx: Tx, ctx: RequestContext, taskIds: (string | null)[]) {
    return this.close(tx, ctx, taskIds, "cancelled");
  }

  private async close(tx: Tx, ctx: RequestContext, taskIds: (string | null)[], status: Exclude<TaskStatus, "open">) {
    const ids = [...new Set(taskIds.filter((id): id is string => !!id))];
    if (!ids.length) return;
    const res = await tx.execute(sql`
      update tasks set status = ${status}, done_at = now(), closed_by = ${ctx.identityId}
      where tenant_id = ${ctx.tenantId} and status = 'open' and id in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})
      returning id
    `);
    for (const r of res.rows as { id: string }[]) {
      await this.audit.record(ctx, { action: status === "done" ? "finish_task" : "cancel_task", entityType: "task", entityId: r.id, before: { status: "open" }, after: { status } }, tx);
    }
  }

  private async tellAssignee(tx: Tx, tenantId: string, taskId: string, t: NewTask, actorId: string | null) {
    const { label } = await projectLabels(tx, tenantId, t.projectId);
    const actor = actorId ? await memberName(tx, tenantId, actorId) : null;
    const word = label("task").toLowerCase();
    await this.notifications.notify(tx, {
      tenantId,
      kind: "task_assigned",
      recipientIds: [t.assigneeId!],
      projectId: t.projectId,
      entityType: t.entityType ?? null,
      entityId: t.entityId ?? null,
      taskId,
      actorId,
      title: actor ? `${actor} gave you a ${word}: ${t.title}` : `New ${word}: ${t.title}`,
      body: [t.description, t.dueDate ? `Due ${formatDate(t.dueDate)}` : null].filter(Boolean).join("\n\n") || null,
    });
  }

  /**
   * A task someone creates by hand, on the project or one record of it. Needs view on tasks and on the record's module;
   * giving it to someone else needs edit on tasks. The assignee must be able to open the record.
   */
  async createByHand(ctx: RequestContext, input: TaskInput): Promise<TaskRow> {
    await this.access.get(ctx, input.projectId);
    const entity = input.entityType && input.entityId ? await this.refs.get(ctx.tenantId, input.entityType, input.entityId, input.projectId) : null;
    const assigneeId = await this.checkCreate(ctx, input.projectId, entity?.type ?? null, input.assigneeId);
    const id = await this.db.transaction(async (tx) => {
      const [taskId] = await this.create(tx, ctx.tenantId, [
        {
          projectId: input.projectId,
          title: input.title,
          description: input.description || null,
          assigneeId,
          dueDate: input.dueDate ?? null,
          entityType: entity?.type ?? null,
          entityId: entity?.id ?? null,
          createdBy: ctx.identityId,
        },
      ]);
      await this.audit.record(ctx, { action: "create_task", entityType: "task", entityId: taskId, after: { ...input, assigneeId } }, tx);
      return taskId!;
    });
    return this.get(ctx, id);
  }

  /**
   * Turns a comment into a task about the same record (domain model 17). The comment gives the title (its first line)
   * and the description unless the input says otherwise. One task per comment.
   */
  async createFromComment(
    ctx: RequestContext,
    comment: { id: string; projectId: string; entityType: EntityType; entityId: string; body: string },
    input: CommentTaskInput,
  ): Promise<TaskRow> {
    const assigneeId = await this.checkCreate(ctx, comment.projectId, comment.entityType, input.assigneeId);
    const firstLine = comment.body.split("\n")[0]!.trim();
    const short = firstLine.length > 120 ? `${firstLine.slice(0, 117).trimEnd()}...` : firstLine;
    const title = input.title ?? (short.length >= 3 ? short : `Follow up: ${short}`);
    try {
      const id = await this.db.transaction(async (tx) => {
        const [taskId] = await this.create(tx, ctx.tenantId, [
          {
            projectId: comment.projectId,
            title,
            description: input.description ?? comment.body,
            assigneeId,
            dueDate: input.dueDate ?? null,
            entityType: comment.entityType,
            entityId: comment.entityId,
            sourceCommentId: comment.id,
            createdBy: ctx.identityId,
          },
        ]);
        await this.audit.record(ctx, { action: "create_task", entityType: "task", entityId: taskId, after: { title, assigneeId, dueDate: input.dueDate ?? null, sourceCommentId: comment.id } }, tx);
        return taskId!;
      });
      return this.get(ctx, id);
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException("This comment is already a task");
      throw e;
    }
  }

  /** Who a new task goes to: the caller unless they name someone, which needs edit on tasks. Throws when not allowed. */
  private async checkCreate(ctx: RequestContext, projectId: string, entityType: EntityType | null, assigneeId: string | undefined): Promise<string> {
    const module: ModuleKey = entityType ? moduleOf(entityType) : "tasks";
    if (!can(ctx.access, "tasks", "view") || !can(ctx.access, module, "view")) throw new ForbiddenException("Your role does not allow creating this task");
    const assignee = assigneeId ?? ctx.identityId!;
    await this.checkAssignee(ctx, projectId, entityType, assignee);
    return assignee;
  }

  private async checkAssignee(ctx: RequestContext, projectId: string, entityType: string | null, assigneeId: string) {
    if (assigneeId !== ctx.identityId && !can(ctx.access, "tasks", "edit")) throw new ForbiddenException("Only someone whose role edits tasks can give a task to someone else");
    const module: ModuleKey = entityType && isEntityType(entityType) ? moduleOf(entityType) : "tasks";
    const ok = await this.refs.viewers(ctx.tenantId, projectId, module, [assigneeId]);
    if (!ok.has(assigneeId)) throw new BadRequestException("The assignee must be a member of this project who can open what the task is about");
  }

  // ---------- Changing ----------

  /**
   * Marks a task done or reopens it (the assignee may, and so may roles with edit on tasks), or changes its details
   * (its creator may, and so may roles with edit on tasks). Approval tasks close with the decision; recovery actions
   * change in the period review.
   */
  async update(ctx: RequestContext, taskId: string, input: TaskUpdateInput): Promise<TaskRow> {
    if (!isUuid(taskId)) throw new NotFoundException("Task not found");
    await this.db.transaction(async (tx) => {
      const res = await tx.execute(sql`
        select t.id, t.status, t.title, t.description, t.assignee_id, t.due_date::text as due_date, t.entity_type, t.project_id, t.created_by, t.managed_by
        from tasks t where t.id = ${taskId} and t.tenant_id = ${ctx.tenantId} and ${this.visible(ctx)} for update
      `);
      const t = res.rows[0] as Record<string, unknown> | undefined;
      if (!t) throw new NotFoundException("Task not found");
      if (t.managed_by === "approval") throw new ConflictException("An approval task closes when the step is decided. Open the approval to decide it.");
      if (t.managed_by === "snag") throw new ConflictException("This task follows its record: mark it fixed, close it or send it back there.");
      if (t.managed_by === "design") throw new ConflictException("This task follows its design file: review, approve or reject the version there.");
      if (t.status === "cancelled") throw new ConflictException("This task was cancelled and stays on record as it is");
      const mayEdit = can(ctx.access, "tasks", "edit");
      const { status, ...details } = input;
      const changes = Object.fromEntries(Object.entries(details).filter(([, v]) => v !== undefined)) as TaskChanges;
      if (Object.keys(changes).length) {
        if (t.managed_by === "period") throw new ConflictException("This recovery action changes in the period review");
        if (t.created_by !== ctx.identityId && !mayEdit) throw new ForbiddenException("Only the person who created the task, or someone whose role edits tasks, can change it");
        if (changes.assigneeId && changes.assigneeId !== t.assignee_id) await this.checkAssignee(ctx, String(t.project_id), (t.entity_type as string) ?? null, changes.assigneeId);
        await this.change(tx, ctx.tenantId, taskId, changes, ctx.identityId);
      }
      if (status) {
        if (t.assignee_id !== ctx.identityId && !mayEdit) throw new ForbiddenException("Only the owner, or someone whose role edits tasks, can change this task");
      }
      if (status && status !== t.status) {
        await tx.execute(sql`
          update tasks set status = ${status}, done_at = ${status === "done" ? sql`now()` : null}, closed_by = ${status === "done" ? ctx.identityId : null}
          where id = ${taskId} and tenant_id = ${ctx.tenantId}
        `);
      }
      await this.audit.record(
        ctx,
        {
          action: "update_task",
          entityType: "task",
          entityId: taskId,
          before: { status: t.status, title: t.title, description: t.description, assigneeId: t.assignee_id, dueDate: t.due_date },
          after: input,
        },
        tx,
      );
    });
    return this.get(ctx, taskId);
  }
}
