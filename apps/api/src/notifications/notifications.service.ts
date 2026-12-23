import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { emailsFor, type NotificationKind, type NotificationPreferences, notificationPreferences, type NotificationEmailSetting } from "@pmis/shared";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { isUuid } from "../common/ids";
import type { RequestContext } from "../common/request-context";
import { memberships, notifications } from "../db/schema";
import { inTransaction } from "../jobs/in-transaction";
import { JobsService } from "../jobs/jobs.service";
import { SettingsService } from "../settings/settings.service";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** Queue of email deliveries: one job per notification, payload `{ tenantId, notificationId }`. */
export const NOTIFICATION_EMAIL_QUEUE = "notifications.email";

export interface NotificationEmailJob {
  tenantId: string;
  notificationId: string;
}

/** What to tell whom. Title and body are final text in the project's labels. */
export interface NewNotification {
  tenantId: string;
  kind: NotificationKind;
  recipientIds: string[];
  projectId: string | null;
  entityType?: string | null;
  entityId?: string | null;
  taskId?: string | null;
  commentId?: string | null;
  /** Who caused it; never notified of their own action. Null for the system. */
  actorId: string | null;
  title: string;
  body?: string | null;
}

export interface NotificationView {
  id: string;
  kind: NotificationKind;
  title: string;
  body: string | null;
  projectId: string | null;
  projectName: string | null;
  entityType: string | null;
  entityId: string | null;
  taskId: string | null;
  commentId: string | null;
  actor: { id: string; name: string } | null;
  read: boolean;
  readAt: string | null;
  /** none: in the app only; pending: an email is on its way; sent. */
  emailStatus: "none" | "pending" | "sent";
  createdAt: string;
}

export interface NotificationPage {
  items: NotificationView[];
  unreadCount: number;
  /** Pass as `before` for the next, older page; null on the last page. */
  next: string | null;
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? null : new Date(String(v)).toISOString());

/**
 * Notifications (domain model 17, ADR 0022). Every notification is kept for the app; those the recipient gets by
 * email (their preference, else the project's or tenant's setting) are sent by a background job queued in the same
 * transaction, so an email goes out only for what was committed.
 */
@Injectable()
export class NotificationsService {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    private readonly settings: SettingsService,
  ) {}

  /** Creates the notifications in `tx` and queues their emails. Returns the new notification ids. */
  async notify(tx: Tx, n: NewNotification): Promise<string[]> {
    const recipients = [...new Set(n.recipientIds)].filter((id) => id !== n.actorId);
    if (!recipients.length) return [];
    const setting = await this.emailSetting(n.tenantId, n.projectId);
    const prefs = await tx
      .select({ identityId: memberships.identityId, prefs: memberships.notificationPreferences })
      .from(memberships)
      .where(and(eq(memberships.tenantId, n.tenantId), inArray(memberships.identityId, recipients), eq(memberships.active, true)));
    const byPerson = new Map(prefs.map((p) => [p.identityId, p.prefs]));
    // Only active members of the tenant are told anything.
    const rows = recipients
      .filter((r) => byPerson.has(r))
      .map((recipientId) => ({
        tenantId: n.tenantId,
        recipientId,
        kind: n.kind,
        projectId: n.projectId,
        entityType: n.entityType ?? null,
        entityId: n.entityId ?? null,
        taskId: n.taskId ?? null,
        commentId: n.commentId ?? null,
        actorId: n.actorId,
        title: n.title,
        body: n.body ?? null,
        emailStatus: emailsFor(n.kind, setting, byPerson.get(recipientId)) ? "pending" : "none",
      }));
    if (!rows.length) return [];
    const created = await tx.insert(notifications).values(rows).returning({ id: notifications.id, emailStatus: notifications.emailStatus });
    for (const c of created) {
      if (c.emailStatus === "pending") await this.jobs.send<NotificationEmailJob>(NOTIFICATION_EMAIL_QUEUE, { tenantId: n.tenantId, notificationId: c.id }, inTransaction(tx));
    }
    return created.map((c) => c.id);
  }

  /**
   * Deletes every notification about these records, for all recipients. Only for records that are gone, so nobody
   * opens a link to nothing; this departs from keeping every notification as the record of what was sent (ADR 0044).
   */
  async forget(tx: Tx, tenantId: string, entityType: string, entityIds: string[]) {
    if (!entityIds.length) return;
    await tx.delete(notifications).where(and(eq(notifications.tenantId, tenantId), eq(notifications.entityType, entityType), inArray(notifications.entityId, entityIds)));
  }

  /** Marks the unread notifications of this kind about one record read, for all recipients: what they asked for is done. */
  async markReadFor(tx: Tx, tenantId: string, kind: NotificationKind, entityType: string, entityId: string) {
    await tx
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.tenantId, tenantId), eq(notifications.kind, kind), eq(notifications.entityType, entityType), eq(notifications.entityId, entityId), isNull(notifications.readAt)));
  }

  private async emailSetting(tenantId: string, projectId: string | null): Promise<NotificationEmailSetting> {
    if (!projectId) return (await this.settings.ofTenant(tenantId)).notificationEmail;
    return ((await this.settings.ofProjects(tenantId, [projectId])).get(projectId) ?? (await this.settings.ofTenant(tenantId))).notificationEmail;
  }

  // ---------- The caller's inbox ----------

  /** The caller's notifications, newest first, `limit` at a time; `before` is the `next` of the previous page. */
  async list(ctx: RequestContext, q: { unread?: boolean; limit: number; before?: string }): Promise<NotificationPage> {
    const before = q.before ? decodeCursor(q.before) : null;
    const res = await this.db.execute(sql`
      select n.id, n.kind, n.title, n.body, n.project_id, p.name as project_name, n.entity_type, n.entity_id, n.task_id, n.comment_id,
             n.actor_id, a.name as actor_name, n.read_at, n.email_status, n.created_at, n.created_at::text as cursor_at
      from notifications n
      left join projects p on p.id = n.project_id and p.tenant_id = n.tenant_id
      left join identities a on a.id = n.actor_id
      where n.tenant_id = ${ctx.tenantId} and n.recipient_id = ${ctx.identityId}
        ${q.unread ? sql`and n.read_at is null` : sql``}
        ${before ? sql`and (n.created_at, n.id) < (${before.at}::timestamptz, ${before.id}::uuid)` : sql``}
      order by n.created_at desc, n.id desc
      limit ${q.limit + 1}
    `);
    const rows = res.rows as Record<string, unknown>[];
    const items = rows.slice(0, q.limit).map(view);
    const last = rows[q.limit - 1];
    return { items, unreadCount: await this.unreadCount(ctx), next: rows.length > q.limit && last ? encodeCursor(String(last.cursor_at), String(last.id)) : null };
  }

  async unreadCount(ctx: RequestContext): Promise<number> {
    const res = await this.db.execute(sql`select count(*)::int as n from notifications where tenant_id = ${ctx.tenantId} and recipient_id = ${ctx.identityId} and read_at is null`);
    return Number(res.rows[0]?.n ?? 0);
  }

  /** Marks one of the caller's notifications read (again is fine) and returns it. */
  async markRead(ctx: RequestContext, id: string): Promise<NotificationView> {
    if (!isUuid(id)) throw new NotFoundException("Notification not found");
    await this.db.execute(sql`
      update notifications set read_at = coalesce(read_at, now())
      where id = ${id} and tenant_id = ${ctx.tenantId} and recipient_id = ${ctx.identityId}
    `);
    const res = await this.db.execute(sql`
      select n.id, n.kind, n.title, n.body, n.project_id, p.name as project_name, n.entity_type, n.entity_id, n.task_id, n.comment_id,
             n.actor_id, a.name as actor_name, n.read_at, n.email_status, n.created_at
      from notifications n
      left join projects p on p.id = n.project_id and p.tenant_id = n.tenant_id
      left join identities a on a.id = n.actor_id
      where n.id = ${id} and n.tenant_id = ${ctx.tenantId} and n.recipient_id = ${ctx.identityId}
    `);
    const row = res.rows[0] as Record<string, unknown> | undefined;
    if (!row) throw new NotFoundException("Notification not found");
    return view(row);
  }

  /** Marks every unread notification of the caller read; says how many were. */
  async markAllRead(ctx: RequestContext): Promise<{ marked: number }> {
    const res = await this.db.execute(sql`
      update notifications set read_at = now() where tenant_id = ${ctx.tenantId} and recipient_id = ${ctx.identityId} and read_at is null
    `);
    return { marked: res.rowCount ?? 0 };
  }

  // ---------- Preferences ----------

  /** The caller's own email choices, and the tenant setting that applies to the kinds they leave out. */
  async preferences(ctx: RequestContext): Promise<{ own: NotificationPreferences; tenantDefault: NotificationEmailSetting }> {
    const [m] = await this.db
      .select({ prefs: memberships.notificationPreferences })
      .from(memberships)
      .where(and(eq(memberships.tenantId, ctx.tenantId), eq(memberships.id, ctx.membershipId ?? "00000000-0000-0000-0000-000000000000")));
    if (!m) throw new NotFoundException("Membership not found");
    return { own: notificationPreferences.parse(m.prefs ?? {}), tenantDefault: (await this.settings.ofTenant(ctx.tenantId)).notificationEmail };
  }

  /** Replaces the caller's own choices. A kind left out follows the setting again. */
  async setPreferences(ctx: RequestContext, prefs: NotificationPreferences) {
    await this.db
      .update(memberships)
      .set({ notificationPreferences: prefs })
      .where(and(eq(memberships.tenantId, ctx.tenantId), eq(memberships.id, ctx.membershipId ?? "00000000-0000-0000-0000-000000000000")));
    return this.preferences(ctx);
  }
}

function view(r: Record<string, unknown>): NotificationView {
  return {
    id: String(r.id),
    kind: r.kind as NotificationKind,
    title: String(r.title),
    body: (r.body as string) ?? null,
    projectId: (r.project_id as string) ?? null,
    projectName: (r.project_name as string) ?? null,
    entityType: (r.entity_type as string) ?? null,
    entityId: (r.entity_id as string) ?? null,
    taskId: (r.task_id as string) ?? null,
    commentId: (r.comment_id as string) ?? null,
    actor: r.actor_id ? { id: String(r.actor_id), name: String(r.actor_name) } : null,
    read: r.read_at !== null && r.read_at !== undefined,
    readAt: iso(r.read_at),
    emailStatus: r.email_status as NotificationView["emailStatus"],
    createdAt: iso(r.created_at)!,
  };
}

/**
 * Page cursor: the last item's time as the database has it (to the microsecond) and its id, so items created at the
 * same instant are neither skipped nor repeated.
 */
const encodeCursor = (at: string, id: string) => Buffer.from(`${at}|${id}`).toString("base64url");
function decodeCursor(cursor: string): { at: string; id: string } {
  const [at, id] = Buffer.from(cursor, "base64url").toString().split("|");
  if (!at || !id || !isUuid(id) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d{1,6})?[+-]\d{2}(:\d{2})?$/.test(at)) throw new BadRequestException("This page link is not valid");
  return { at, id };
}
