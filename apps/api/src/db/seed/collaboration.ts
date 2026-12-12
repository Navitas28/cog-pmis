/**
 * Collaboration on the building project (domain model 17, ADR 0022): a comment thread on a BOQ item with a mention,
 * the mentioned person's notification, and a comment turned into a task that is now overdue, so the hourly reminder
 * job has something to remind about. Notifications are seeded as in-app only; no email is queued by the seed.
 * Their text is what the API writes for this project, which uses the default labels.
 */
import { and, eq } from "drizzle-orm";
import { newId } from "../../common/tree";
import { formatDate } from "../../common/dates";
import * as s from "../schema";
import { addDays, iso, todayUtc, type Tx } from "./helpers";

export async function seedCollaboration(tx: Tx, ctx: { tenantId: string; projectCode: string; pm: string; site: string }) {
  const { tenantId, pm, site } = ctx;
  const [project] = await tx.select({ id: s.projects.id }).from(s.projects).where(and(eq(s.projects.tenantId, tenantId), eq(s.projects.code, ctx.projectCode)));
  const projectId = project!.id;
  const [item] = await tx
    .select({ id: s.boqItems.id, code: s.boqItems.code, name: s.boqItems.name })
    .from(s.boqItems)
    .where(and(eq(s.boqItems.tenantId, tenantId), eq(s.boqItems.projectId, projectId), eq(s.boqItems.code, "2.4")));
  const today = todayUtc();
  const at = (days: number, hour: number) => new Date(addDays(today, days).getTime() + hour * 3_600_000);

  // The project manager asks the site engineer about the slab cube results.
  const ask = newId();
  const askBody = "Ravi, the 7-day cube results for the 3rd floor slab pour are not on file yet. Please upload them before we pour the 4th floor.";
  await tx.insert(s.comments).values({ id: ask, tenantId, projectId, entityType: "boq_item", entityId: item!.id, body: askBody, authorId: pm, createdAt: at(-6, 5) });
  await tx.insert(s.commentMentions).values({ tenantId, commentId: ask, identityId: site });
  await tx.insert(s.notifications).values({
    tenantId,
    recipientId: site,
    kind: "mention",
    projectId,
    entityType: "boq_item",
    entityId: item!.id,
    commentId: ask,
    actorId: pm,
    title: `Vikram Shetty mentioned you on BOQ item ${item!.code} ${item!.name}`,
    body: askBody,
    readAt: at(-6, 7),
    createdAt: at(-6, 5),
  });
  await tx.insert(s.comments).values({
    tenantId,
    projectId,
    entityType: "boq_item",
    entityId: item!.id,
    body: "The lab sent the 7-day results; the 28-day cubes are due next week. I will upload both together.",
    authorId: site,
    createdAt: at(-6, 8),
  });

  // The question became a task for the site engineer, due three days ago and still open.
  const task = newId();
  await tx.insert(s.tasks).values({
    id: task,
    tenantId,
    projectId,
    title: "Upload 7-day cube results for the 3rd floor slab",
    description: askBody,
    assigneeId: site,
    dueDate: iso(addDays(today, -3)),
    entityType: "boq_item",
    entityId: item!.id,
    sourceCommentId: ask,
    createdBy: pm,
    createdAt: at(-6, 9),
  });
  await tx.insert(s.notifications).values({
    tenantId,
    recipientId: site,
    kind: "task_assigned",
    projectId,
    entityType: "boq_item",
    entityId: item!.id,
    taskId: task,
    actorId: pm,
    title: "Vikram Shetty gave you a task: Upload 7-day cube results for the 3rd floor slab",
    body: `${askBody}\n\nDue ${formatDate(iso(addDays(today, -3)))}`,
    createdAt: at(-6, 9),
  });

  // A comment on the project itself that mentions the project manager, still unread.
  const note = newId();
  const noteBody = "Vikram, the customer's engineer wants to walk the 4th floor on Friday before the slab pour.";
  await tx.insert(s.comments).values({ id: note, tenantId, projectId, entityType: "project", entityId: projectId, body: noteBody, authorId: site, createdAt: at(-1, 6) });
  await tx.insert(s.commentMentions).values({ tenantId, commentId: note, identityId: pm });
  const [p] = await tx.select({ code: s.projects.code, name: s.projects.name }).from(s.projects).where(eq(s.projects.id, projectId));
  await tx.insert(s.notifications).values({
    tenantId,
    recipientId: pm,
    kind: "mention",
    projectId,
    entityType: "project",
    entityId: projectId,
    commentId: note,
    actorId: site,
    title: `Ravi Kumar mentioned you on Project ${p!.code} ${p!.name}`,
    body: noteBody,
    createdAt: at(-1, 6),
  });
}
