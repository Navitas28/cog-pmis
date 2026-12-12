import { Injectable, type OnApplicationBootstrap } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { InjectDb, type Db } from "../common/db.module";
import { JobsService } from "../jobs/jobs.service";
import { type EmailMessage, type EmailSender, InjectEmailSender } from "../notify/email/email-sender";
import { NOTIFICATION_EMAIL_QUEUE, type NotificationEmailJob } from "./notifications.service";

/** APP_URL: where people open the web app, for links in email, for example https://pmis.example.com. Optional. */
export const appUrl = (env: NodeJS.ProcessEnv = process.env) => env.APP_URL?.trim().replace(/\/+$/, "") || null;

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The email for one notification. The link opens it in the app, which marks it read and shows what it is about. */
export function notificationEmail(n: { id: string; title: string; body: string | null; projectName: string | null }, to: string, baseUrl: string | null): EmailMessage {
  const link = baseUrl ? `${baseUrl}/notifications/${n.id}` : null;
  const text = [n.title, n.body, n.projectName, link ? `Open in PMIS: ${link}` : null].filter(Boolean).join("\n\n");
  const html = [
    `<p><strong>${escapeHtml(n.title)}</strong></p>`,
    n.body ? `<p style="white-space: pre-line">${escapeHtml(n.body)}</p>` : "",
    n.projectName ? `<p style="color: #6b7280">${escapeHtml(n.projectName)}</p>` : "",
    link ? `<p><a href="${escapeHtml(link)}">Open in PMIS</a></p>` : "",
  ].join("");
  return { to, subject: n.title, text, html };
}

/**
 * Sends the email of a notification, from its job (ADR 0020, 0022). The job holds only ids; the address and text are
 * read when it runs. A notification already sent, or one for someone no longer active, is skipped. Delivery is at
 * least once: a crash between sending and marking it sent sends it again on the retry.
 */
@Injectable()
export class NotificationMailer implements OnApplicationBootstrap {
  constructor(
    @InjectDb() private readonly db: Db,
    private readonly jobs: JobsService,
    @InjectEmailSender() private readonly email: EmailSender,
  ) {}

  async onApplicationBootstrap() {
    await this.jobs.work<NotificationEmailJob>(NOTIFICATION_EMAIL_QUEUE, (job) => this.deliver(job));
  }

  async deliver({ tenantId, notificationId }: NotificationEmailJob): Promise<void> {
    const res = await this.db.execute(sql`
      select n.id, n.title, n.body, n.email_status, i.email, p.name as project_name,
             exists (select 1 from memberships m where m.identity_id = i.id and m.tenant_id = n.tenant_id and m.active) as active
      from notifications n join identities i on i.id = n.recipient_id
      left join projects p on p.id = n.project_id and p.tenant_id = n.tenant_id
      where n.id = ${notificationId} and n.tenant_id = ${tenantId}
    `);
    const n = res.rows[0] as { id: string; title: string; body: string | null; email_status: string; email: string; project_name: string | null; active: boolean } | undefined;
    if (!n || n.email_status !== "pending") return;
    if (!n.active) {
      await this.db.execute(sql`update notifications set email_status = 'none' where id = ${n.id} and tenant_id = ${tenantId}`);
      return;
    }
    await this.email.send(notificationEmail({ id: n.id, title: n.title, body: n.body, projectName: n.project_name }, n.email, appUrl()));
    await this.db.execute(sql`update notifications set email_status = 'sent', email_sent_at = now() where id = ${n.id} and tenant_id = ${tenantId} and email_status = 'pending'`);
  }
}
