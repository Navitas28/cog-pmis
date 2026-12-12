import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { can, type CommentInput, type CommentTaskInput, ENTITY_TYPES, type EntityType, isEntityType } from "@pmis/shared";
import { sql } from "drizzle-orm";
import { AuditService } from "../common/audit.service";
import { InjectDb, type Db } from "../common/db.module";
import { EntityRefs, memberName, moduleOf } from "../common/entity-refs";
import { isUuid } from "../common/ids";
import { projectLabels } from "../common/labels";
import type { RequestContext } from "../common/request-context";
import { commentMentions, comments } from "../db/schema";
import { NotificationsService } from "../notifications/notifications.service";
import { ProjectAccessService } from "../projects/project-access.service";
import { TasksService } from "../tasks/tasks.service";

export interface CommentView {
  id: string;
  projectId: string;
  entityType: EntityType;
  entityId: string;
  body: string;
  author: { id: string; name: string };
  mentions: { id: string; name: string }[];
  /** The task made from this comment, if any. */
  task: { id: string; status: string; assigneeName: string | null } | null;
  createdAt: string;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
/** The start of a comment for a notification: whole up to 280 characters. */
const excerpt = (body: string) => (body.length > 280 ? `${body.slice(0, 277).trimEnd()}...` : body);

/**
 * Comments on records of a project (domain model 17, ADR 0022). Reading and writing them needs view on the record's
 * module; people mentioned must be able to open the record too, and are notified.
 */
@Injectable()
export class CommentsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly access: ProjectAccessService,
    private readonly refs: EntityRefs,
    private readonly notifications: NotificationsService,
    private readonly tasks: TasksService,
    private readonly audit: AuditService,
  ) {}

  /** Throws unless the caller can open the project and view records of `entityType`. */
  private async check(ctx: RequestContext, projectId: string, entityType: EntityType) {
    await this.access.get(ctx, projectId);
    if (!can(ctx.access, moduleOf(entityType), "view")) throw new ForbiddenException("Your role does not allow this");
  }

  /** Comments on one record, oldest first. */
  async list(ctx: RequestContext, projectId: string, entityType: EntityType, entityId: string): Promise<CommentView[]> {
    await this.check(ctx, projectId, entityType);
    await this.refs.get(ctx.tenantId, entityType, entityId, projectId);
    return this.views(ctx, sql`c.project_id = ${projectId} and c.entity_type = ${entityType} and c.entity_id = ${entityId}`);
  }

  /** The record a thread is about: its project, name and the label key of its type. */
  async record(ctx: RequestContext, projectId: string, entityType: EntityType, entityId: string) {
    await this.check(ctx, projectId, entityType);
    const ref = await this.refs.get(ctx.tenantId, entityType, entityId, projectId);
    return { entityType, entityId: ref.id, projectId: ref.projectId, name: ref.name, labelKey: ENTITY_TYPES[entityType].labelKey };
  }

  /**
   * How many comments each record of `entityType` in the project has, by record id, in one grouped query (the
   * `comments_entity` index), so a list screen shows every row's count without a request per row.
   */
  async counts(ctx: RequestContext, projectId: string, entityType: EntityType): Promise<Record<string, number>> {
    await this.check(ctx, projectId, entityType);
    const res = await this.db.execute(sql`
      select entity_id, count(*)::int as n from comments
      where tenant_id = ${ctx.tenantId} and project_id = ${projectId} and entity_type = ${entityType}
      group by entity_id
    `);
    return Object.fromEntries((res.rows as { entity_id: string; n: number }[]).map((r) => [r.entity_id, r.n]));
  }

  /** People who can be mentioned on records of `entityType` in the project: members who can open them. */
  async people(ctx: RequestContext, projectId: string, entityType: EntityType) {
    await this.check(ctx, projectId, entityType);
    return this.refs.people(ctx.tenantId, projectId, moduleOf(entityType));
  }

  async create(ctx: RequestContext, projectId: string, input: CommentInput): Promise<CommentView> {
    await this.check(ctx, projectId, input.entityType);
    const entity = await this.refs.get(ctx.tenantId, input.entityType, input.entityId, projectId);
    const mentioned = input.mentionIds;
    const viewers = await this.refs.viewers(ctx.tenantId, projectId, moduleOf(input.entityType), mentioned);
    const cannot = mentioned.filter((m) => !viewers.has(m));
    if (cannot.length) throw new BadRequestException("Only members of this project who can open this record can be mentioned");

    const id = await this.db.transaction(async (tx) => {
      const [c] = await tx
        .insert(comments)
        .values({ tenantId: ctx.tenantId, projectId, entityType: input.entityType, entityId: entity.id, body: input.body, authorId: ctx.identityId! })
        .returning({ id: comments.id });
      if (mentioned.length) {
        await tx.insert(commentMentions).values(mentioned.map((identityId) => ({ tenantId: ctx.tenantId, commentId: c!.id, identityId })));
        const { label } = await projectLabels(tx, ctx.tenantId, projectId);
        const author = (await memberName(tx, ctx.tenantId, ctx.identityId!)) ?? "Someone";
        await this.notifications.notify(tx, {
          tenantId: ctx.tenantId,
          kind: "mention",
          recipientIds: mentioned,
          projectId,
          entityType: entity.type,
          entityId: entity.id,
          commentId: c!.id,
          actorId: ctx.identityId,
          title: `${author} mentioned you on ${label(ENTITY_TYPES[entity.type].labelKey)} ${entity.name}`,
          body: excerpt(input.body),
        });
      }
      await this.audit.record(ctx, { action: "comment", entityType: entity.type, entityId: entity.id, after: { commentId: c!.id, mentionIds: mentioned } }, tx);
      return c!.id;
    });
    return (await this.views(ctx, sql`c.id = ${id}`))[0]!;
  }

  /** Turns a comment into a task about the same record. */
  async toTask(ctx: RequestContext, projectId: string, commentId: string, input: CommentTaskInput) {
    if (!isUuid(commentId)) throw new NotFoundException("Comment not found");
    await this.access.get(ctx, projectId);
    const res = await this.db.execute(sql`
      select id, project_id, entity_type, entity_id, body from comments where id = ${commentId} and project_id = ${projectId} and tenant_id = ${ctx.tenantId}
    `);
    const c = res.rows[0] as { id: string; project_id: string; entity_type: string; entity_id: string; body: string } | undefined;
    if (!c || !isEntityType(c.entity_type)) throw new NotFoundException("Comment not found");
    await this.check(ctx, projectId, c.entity_type);
    return this.tasks.createFromComment(ctx, { id: c.id, projectId: c.project_id, entityType: c.entity_type, entityId: c.entity_id, body: c.body }, input);
  }

  private async views(ctx: RequestContext, where: ReturnType<typeof sql>): Promise<CommentView[]> {
    const res = await this.db.execute(sql`
      select c.id, c.project_id, c.entity_type, c.entity_id, c.body, c.author_id, a.name as author_name, c.created_at,
             coalesce((select json_agg(json_build_object('id', i.id, 'name', i.name) order by i.name)
                       from comment_mentions cm join identities i on i.id = cm.identity_id
                       where cm.comment_id = c.id and cm.tenant_id = c.tenant_id), '[]') as mentions,
             t.id as task_id, t.status as task_status, ti.name as task_assignee_name
      from comments c
      join identities a on a.id = c.author_id
      left join tasks t on t.source_comment_id = c.id and t.tenant_id = c.tenant_id
      left join identities ti on ti.id = t.assignee_id
      where c.tenant_id = ${ctx.tenantId} and ${where}
      order by c.created_at, c.id
    `);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      entityType: r.entity_type as EntityType,
      entityId: String(r.entity_id),
      body: String(r.body),
      author: { id: String(r.author_id), name: String(r.author_name) },
      mentions: r.mentions as { id: string; name: string }[],
      task: r.task_id ? { id: String(r.task_id), status: String(r.task_status), assigneeName: (r.task_assignee_name as string) ?? null } : null,
      createdAt: iso(r.created_at),
    }));
  }
}
