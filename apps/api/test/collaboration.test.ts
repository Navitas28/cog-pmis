import { type INestApplication } from "@nestjs/common";
import { Client } from "pg";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mailbox, uniqueAddress, waitForEmails } from "../../../e2e/mailbox";
import { type Db, DB } from "../src/common/db.module";
import { inTransaction } from "../src/jobs/in-transaction";
import { JobsService } from "../src/jobs/jobs.service";
import { TASK_REMINDERS_QUEUE } from "../src/tasks/task-reminders";
import { createTestApp, drainJobs, loginAs, siteDay } from "./helpers";

type Agent = ReturnType<typeof request.agent>;
interface Notification {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  projectId: string | null;
  entityType: string | null;
  entityId: string | null;
  taskId: string | null;
  commentId: string | null;
  actor: { id: string; name: string } | null;
  read: boolean;
  emailStatus: string;
}
interface Page {
  items: Notification[];
  unreadCount: number;
  next: string | null;
}
interface Comment {
  id: string;
  body: string;
  author: { id: string; name: string };
  mentions: { id: string; name: string }[];
  task: { id: string; status: string; assigneeName: string | null } | null;
}
interface Task {
  id: string;
  title: string;
  description: string | null;
  status: string;
  dueDate: string | null;
  overdue: boolean;
  projectId: string;
  assigneeId: string | null;
  entityType: string | null;
  entityId: string | null;
  entityLabelKey: string | null;
  entityName: string | null;
  sourceCommentId: string | null;
  createdByName: string | null;
  closedByName: string | null;
}

const daysFromToday = siteDay;

/** Comments, mentions, tasks and notifications (domain model 17, ADR 0022), on the seeded demo tenant and the local Mailpit. */
describe("comments, tasks and notifications", () => {
  let app: INestApplication;
  let db: Client;
  let pm: Agent;
  let site: Agent;
  let other: Agent;
  let building: string;
  let road: string;
  let item: { id: string; code: string };
  let pmId: string;
  let siteId: string;
  /** A person made for this run, with an address of their own in Mailpit. */
  let mia: { id: string; email: string; agent: Agent };

  const notifications = async (agent: Agent, query = "") => (await agent.get(`/api/v1/notifications${query}`).expect(200)).body as Page;
  const comment = (agent: Agent, body: string, mentionIds: string[] = [], entity = { type: "boq_item", id: item.id }) =>
    agent.post(`/api/v1/projects/${building}/comments`).send({ entityType: entity.type, entityId: entity.id, body, mentionIds });
  const runReminders = async () => {
    await app.get(JobsService).send(TASK_REMINDERS_QUEUE, {});
    await drainJobs(app);
  };
  const remindersOf = async (agent: Agent, taskId: string) => (await notifications(agent, "?limit=100")).items.filter((n) => n.kind === "task_reminder" && n.taskId === taskId);

  /** A site engineer on the building project with a unique email, signed in with a phone code the way people are. */
  async function newPerson(label: string) {
    const email = uniqueAddress(label);
    const phone = `+9197${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
    const { rows } = await db.query(
      `with t as (select id from tenants where code = 'navkar'),
            i as (insert into identities (home_tenant_id, email, phone, name) select id, $1, $2, $3 from t returning id, home_tenant_id),
            m as (insert into memberships (tenant_id, identity_id, role) select home_tenant_id, id, 'site_engineer' from i returning id, tenant_id)
       insert into project_members (project_id, membership_id, tenant_id) select $4, m.id, m.tenant_id from m returning (select id from i) as id`,
      [email, phone, `Mia ${label}`, building],
    );
    const agent = request.agent(app.getHttpServer());
    const sent = await agent.post("/api/v1/auth/otp/request").send({ phone }).expect(200);
    await agent.post("/api/v1/auth/otp/verify").send({ phone, code: sent.body.devCode }).expect(200);
    return { id: rows[0].id as string, email, agent };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    pm = await loginAs(app, "pm@navkar.demo");
    site = await loginAs(app, "site@navkar.demo");
    other = await loginAs(app, "owner@otherco.demo");
    const projects = (await pm.get("/api/v1/projects").expect(200)).body as { id: string; code: string }[];
    building = projects.find((p) => p.code === "WFR-01")!.id;
    road = projects.find((p) => p.code === "SH17-W")!.id;
    item = (await db.query(`select id, code from boq_items where project_id = $1 and code = '2.1'`, [building])).rows[0];
    pmId = (await db.query(`select id from identities where email = 'pm@navkar.demo'`)).rows[0].id;
    siteId = (await db.query(`select id from identities where email = 'site@navkar.demo'`)).rows[0].id;
    mia = await newPerson("mention");
    // Earlier jobs (other test files, the seed's overdue tasks) out of the way.
    await drainJobs(app);
  });

  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it("seeds a comment thread with a mention, a notification and an overdue task made from the comment", async () => {
    const seeded = (await db.query(`select id from boq_items where project_id = $1 and code = '2.4'`, [building])).rows[0].id as string;
    const thread = (await site.get(`/api/v1/projects/${building}/comments?entityType=boq_item&entityId=${seeded}`).expect(200)).body as Comment[];
    expect(thread).toHaveLength(2);
    expect(thread[0]!.mentions.map((m) => m.id)).toEqual([siteId]);
    expect(thread[0]!.task).toMatchObject({ status: "open", assigneeName: "Ravi Kumar" });
    const inbox = await notifications(site);
    expect(inbox.items.some((n) => n.kind === "mention" && n.commentId === thread[0]!.id)).toBe(true);
    const overdue = (await site.get(`/api/v1/tasks?scope=mine&overdue=true`).expect(200)).body as Task[];
    expect(overdue.some((t) => t.sourceCommentId === thread[0]!.id && t.entityName === "2.4 RCC M25 slabs and beams")).toBe(true);
  });

  it("notifies a person mentioned on a BOQ item in the app and by email, and they turn the comment into a task", async () => {
    const people = (await pm.get(`/api/v1/projects/${building}/comments/people?entityType=boq_item`).expect(200)).body as { id: string }[];
    expect(people.map((p) => p.id)).toContain(mia.id);

    const res = await comment(pm, "Mia, please check the PCC levels below the lift pit before Friday.\nThe surveyor's sheet is attached to the BOQ item.", [mia.id]).expect(201);
    const c = res.body as Comment;
    expect(c.mentions).toEqual([{ id: mia.id, name: "Mia mention" }]);
    expect(c.author.id).toBe(pmId);

    const inbox = await notifications(mia.agent);
    const n = inbox.items.find((x) => x.commentId === c.id)!;
    expect(n).toMatchObject({ kind: "mention", entityType: "boq_item", entityId: item.id, projectId: building, read: false, emailStatus: "pending", actor: { id: pmId, name: "Vikram Shetty" } });
    expect(n.title).toBe("Vikram Shetty mentioned you on BOQ item 2.1 PCC M10 below foundations");
    expect(n.body).toContain("PCC levels");
    expect(inbox.unreadCount).toBeGreaterThanOrEqual(1);
    // The author is never notified of their own comment.
    expect((await notifications(pm)).items.some((x) => x.commentId === c.id)).toBe(false);

    // The email goes out from a background job.
    await drainJobs(app);
    const [mail] = await waitForEmails(mia.email);
    expect(mail!.subject).toBe("Vikram Shetty mentioned you on BOQ item 2.1 PCC M10 below foundations");
    expect(mail!.text).toContain("PCC levels below the lift pit");
    expect((await notifications(mia.agent)).items.find((x) => x.id === n.id)!.emailStatus).toBe("sent");

    // The mentioned person turns the comment into a task for themselves.
    const task = (await mia.agent.post(`/api/v1/projects/${building}/comments/${c.id}/task`).send({ dueDate: daysFromToday(4) }).expect(201)).body as Task;
    expect(task).toMatchObject({
      title: "Mia, please check the PCC levels below the lift pit before Friday.",
      status: "open",
      assigneeId: mia.id,
      entityType: "boq_item",
      entityId: item.id,
      entityLabelKey: "boq_item",
      entityName: "2.1 PCC M10 below foundations",
      sourceCommentId: c.id,
      createdByName: "Mia mention",
    });
    expect(task.description).toContain("surveyor's sheet");
    await mia.agent.post(`/api/v1/projects/${building}/comments/${c.id}/task`).send({}).expect(409);
    const thread = (await mia.agent.get(`/api/v1/projects/${building}/comments?entityType=boq_item&entityId=${item.id}`).expect(200)).body as Comment[];
    expect(thread.find((x) => x.id === c.id)!.task).toEqual({ id: task.id, status: "open", assigneeName: "Mia mention" });
  });

  it("marks notifications read, one or all", async () => {
    const before = (await mia.agent.get("/api/v1/notifications/unread-count").expect(200)).body.count as number;
    expect(before).toBeGreaterThan(0);
    const first = (await notifications(mia.agent, "?unread=true")).items[0]!;
    const read = (await mia.agent.post(`/api/v1/notifications/${first.id}/read`).expect(200)).body as Notification;
    expect(read.read).toBe(true);
    expect((await mia.agent.get("/api/v1/notifications/unread-count").expect(200)).body.count).toBe(before - 1);
    expect((await mia.agent.post("/api/v1/notifications/read-all").expect(200)).body.marked).toBe(before - 1);
    expect((await notifications(mia.agent, "?unread=true")).items).toEqual([]);
    // Someone else's notification is not theirs to read.
    await site.post(`/api/v1/notifications/${first.id}/read`).expect(404);
  });

  it("pages through notifications newest first", async () => {
    const all = (await notifications(site, "?limit=100")).items;
    expect(all.length).toBeGreaterThanOrEqual(2);
    const seen: string[] = [];
    let next: string | null = "";
    while (next !== null) {
      const page = await notifications(site, `?limit=1${next ? `&before=${next}` : ""}`);
      seen.push(...page.items.map((i) => i.id));
      next = page.next;
    }
    expect(seen).toEqual(all.map((i) => i.id));
    await site.get("/api/v1/notifications?before=nonsense").expect(400);
  });

  it("names the record a thread is about, for people who can open it", async () => {
    const res = await site.get(`/api/v1/projects/${building}/comments/record?entityType=boq_item&entityId=${item.id}`).expect(200);
    expect(res.body).toEqual({ entityType: "boq_item", entityId: item.id, projectId: building, name: "2.1 PCC M10 below foundations", labelKey: "boq_item" });
    const roadItem = (await db.query(`select id from boq_items where project_id = $1 limit 1`, [road])).rows[0].id as string;
    await site.get(`/api/v1/projects/${building}/comments/record?entityType=boq_item&entityId=${roadItem}`).expect(404);
    await site.get(`/api/v1/projects/${building}/comments/record?entityType=boq_item`).expect(400);
    await other.get(`/api/v1/projects/${building}/comments/record?entityType=boq_item&entityId=${item.id}`).expect(404);
  });

  it("counts the comments on each record of a type in a project, for people who can open them", async () => {
    const counts = async (agent: Agent, entityType: string, project = building) =>
      (await agent.get(`/api/v1/projects/${project}/comments/counts?entityType=${entityType}`).expect(200)).body as Record<string, number>;
    const parent = (await db.query(`select id from boq_items where project_id = $1 and code = '2'`, [building])).rows[0].id as string;
    const before = await counts(site, "boq_item");
    await comment(pm, "Is the whole group on the critical path?", [], { type: "boq_item", id: parent }).expect(201);
    await comment(pm, "And the slab cycle?", [], { type: "boq_item", id: parent }).expect(201);
    const after = await counts(site, "boq_item");
    expect(after[parent]).toBe((before[parent] ?? 0) + 2);
    // Only records with comments are listed, and only of the type asked for.
    expect(Object.values(after).every((n) => n > 0)).toBe(true);
    const { rows } = await db.query(
      `select entity_id, count(*)::int as n from comments where project_id = $1 and entity_type = 'boq_item' group by entity_id`,
      [building],
    );
    expect(after).toEqual(Object.fromEntries(rows.map((r) => [r.entity_id, r.n])));
    // Another project of the tenant has its own counts.
    expect((await counts(pm, "boq_item", road))[parent]).toBeUndefined();

    const planner = await loginAs(app, "planner@navkar.demo");
    await planner.get(`/api/v1/projects/${building}/comments/counts?entityType=running_bill`).expect(403);
    await site.get(`/api/v1/projects/${building}/comments/counts`).expect(400);
    await site.get(`/api/v1/projects/${building}/comments/counts?entityType=nonsense`).expect(400);
    await other.get(`/api/v1/projects/${building}/comments/counts?entityType=boq_item`).expect(404);
  });

  it("only mentions people who can open the record", async () => {
    // The admin of another tenant, and a made-up id.
    const outsider = (await db.query(`select id from identities where email = 'owner@otherco.demo'`)).rows[0].id as string;
    await comment(pm, "Hello", [outsider]).expect(400);
    await comment(pm, "Hello", ["00000000-0000-4000-8000-000000000000"]).expect(400);
    // A record of another project is not found in this one.
    const roadItem = (await db.query(`select id from boq_items where project_id = $1 limit 1`, [road])).rows[0].id as string;
    await comment(pm, "Hello", [], { type: "boq_item", id: roadItem }).expect(404);
  });

  it("follows each person's email choice; the app always gets the notification", async () => {
    const prefs = (await mia.agent.get("/api/v1/notifications/preferences").expect(200)).body;
    expect(prefs).toEqual({ own: { email: {} }, tenantDefault: { mention: true, task_assigned: true, task_reminder: true, gst_lookup_done: true, statutory_document_submitted: false, statutory_document_reviewed: false, statutory_approved: false } });
    await mia.agent.put("/api/v1/notifications/preferences").send({ email: { mention: false } }).expect(200);
    const sentBefore = (await mailbox(mia.email)).length;

    const c = (await comment(pm, "Mia, no email for this one.", [mia.id]).expect(201)).body as Comment;
    await drainJobs(app);
    const n = (await notifications(mia.agent)).items.find((x) => x.commentId === c.id)!;
    expect(n.emailStatus).toBe("none");
    expect(await mailbox(mia.email)).toHaveLength(sentBefore);

    await mia.agent.put("/api/v1/notifications/preferences").send({ email: {} }).expect(200);
    await mia.agent.put("/api/v1/notifications/preferences").send({ email: { mention: "no" } }).expect(400);
  });

  it("creates tasks by hand: your own with view on tasks, someone else's with edit on tasks, for people who can open the record", async () => {
    const mine = (await site.post("/api/v1/tasks").send({ projectId: building, title: "Check shuttering on grid C", entityType: "boq_item", entityId: item.id }).expect(201)).body as Task;
    expect(mine).toMatchObject({ assigneeId: siteId, entityName: "2.1 PCC M10 below foundations", dueDate: null, overdue: false });
    // A site engineer cannot hand tasks to others.
    await site.post("/api/v1/tasks").send({ projectId: building, title: "Check shuttering", assigneeId: pmId }).expect(403);
    // Not someone outside the project.
    const outsider = (await db.query(`select id from identities where email = 'owner@otherco.demo'`)).rows[0].id as string;
    await pm.post("/api/v1/tasks").send({ projectId: building, title: "Check shuttering", assigneeId: outsider }).expect(400);
    await pm.post("/api/v1/tasks").send({ projectId: building, title: "Check shuttering", entityType: "boq_item" }).expect(400);

    const given = (await pm.post("/api/v1/tasks").send({ projectId: building, title: "Send the pour card for grid C", description: "Before 10 am", assigneeId: mia.id, dueDate: daysFromToday(2) }).expect(201)).body as Task;
    const told = (await notifications(mia.agent)).items.find((n) => n.taskId === given.id)!;
    expect(told).toMatchObject({ kind: "task_assigned", title: "Vikram Shetty gave you a task: Send the pour card for grid C" });
    expect(told.body).toContain("Before 10 am");

    // The creator changes details and hands it on; the new assignee is told.
    const moved = (await pm.patch(`/api/v1/tasks/${given.id}`).send({ assigneeId: siteId, dueDate: daysFromToday(3) }).expect(200)).body as Task;
    expect(moved).toMatchObject({ assigneeId: siteId, dueDate: daysFromToday(3) });
    expect((await notifications(site)).items.some((n) => n.taskId === given.id && n.kind === "task_assigned")).toBe(true);
    // The assignee closes it; who closed it is kept.
    const done = (await site.patch(`/api/v1/tasks/${given.id}`).send({ status: "done" }).expect(200)).body as Task;
    expect(done).toMatchObject({ status: "done", closedByName: "Ravi Kumar" });
    // Only the creator, or a role that edits tasks, changes details.
    await site.patch(`/api/v1/tasks/${given.id}`).send({ title: "Something else" }).expect(403);
  });

  it("reminds the assignee of an overdue task once a day until it closes", async () => {
    const task = (await pm.post("/api/v1/tasks").send({ projectId: building, title: "Submit the cube register", assigneeId: mia.id, dueDate: daysFromToday(-2) }).expect(201)).body as Task;
    expect(task.overdue).toBe(true);
    await drainJobs(app);
    // Mailpit stores what it receives a moment later, so wait for the reminders to arrive.
    const reminderSubjects = (mails: { subject: string }[]) => mails.filter((m) => m.subject === "Overdue task: Submit the cube register").length;
    const reminderMails = async (count: number) => {
      for (let i = 0; i < 60 && reminderSubjects(await mailbox(mia.email)) < count; i++) await new Promise((r) => setTimeout(r, 250));
      return reminderSubjects(await mailbox(mia.email));
    };

    await runReminders();
    const first = await remindersOf(mia.agent, task.id);
    expect(first).toHaveLength(1);
    expect(first[0]!.title).toBe("Overdue task: Submit the cube register");
    expect(await reminderMails(1)).toBe(1);

    // Not twice on the same day.
    await runReminders();
    expect(await remindersOf(mia.agent, task.id)).toHaveLength(1);

    // The next day, again.
    await db.query(`update tasks set last_reminded_at = last_reminded_at - interval '1 day' where id = $1`, [task.id]);
    await runReminders();
    expect(await remindersOf(mia.agent, task.id)).toHaveLength(2);
    expect(await reminderMails(2)).toBe(2);

    // Closed: no more reminders.
    await mia.agent.patch(`/api/v1/tasks/${task.id}`).send({ status: "done" }).expect(200);
    await db.query(`update tasks set last_reminded_at = last_reminded_at - interval '1 day' where id = $1`, [task.id]);
    await runReminders();
    expect(await remindersOf(mia.agent, task.id)).toHaveLength(2);
  });

  it("filters tasks by mine, overdue and project", async () => {
    const late = (await pm.post("/api/v1/tasks").send({ projectId: building, title: "Close the snag list on level 2", assigneeId: mia.id, dueDate: daysFromToday(-1) }).expect(201)).body as Task;
    const later = (await pm.post("/api/v1/tasks").send({ projectId: building, title: "Book the concrete pump", assigneeId: mia.id, dueDate: daysFromToday(5) }).expect(201)).body as Task;
    const ids = (list: Task[]) => list.map((t) => t.id);

    const mine = (await mia.agent.get("/api/v1/tasks?scope=mine").expect(200)).body as Task[];
    expect(ids(mine)).toEqual(expect.arrayContaining([late.id, later.id]));
    expect(mine.every((t) => t.assigneeId === mia.id)).toBe(true);

    const overdue = (await mia.agent.get("/api/v1/tasks?scope=mine&overdue=true").expect(200)).body as Task[];
    expect(ids(overdue)).toContain(late.id);
    expect(ids(overdue)).not.toContain(later.id);
    expect(overdue.every((t) => t.overdue && t.status === "open")).toBe(true);

    const onRoad = (await pm.get(`/api/v1/tasks?scope=all&projectId=${road}`).expect(200)).body as Task[];
    expect(onRoad.every((t) => t.projectId === road)).toBe(true);
    expect(ids(onRoad)).not.toContain(late.id);
    const onBuilding = (await pm.get(`/api/v1/tasks?scope=all&projectId=${building}`).expect(200)).body as Task[];
    expect(ids(onBuilding)).toEqual(expect.arrayContaining([late.id, later.id]));

    const onItem = (await pm.get(`/api/v1/tasks?scope=all&entityType=boq_item&entityId=${item.id}`).expect(200)).body as Task[];
    expect(onItem.length).toBeGreaterThan(0);
    expect(onItem.every((t) => t.entityId === item.id)).toBe(true);
    expect((await pm.get(`/api/v1/tasks/${late.id}`).expect(200)).body.title).toBe("Close the snag list on level 2");
  });

  it("shows a task about a record only to roles that can open the record, and to its assignee", async () => {
    // The planning engineer (custom role) sees tasks but not running bills.
    const planner = await loginAs(app, "planner@navkar.demo");
    const bill = (await db.query(`select id from running_bills where project_id = $1 limit 1`, [building])).rows[0].id as string;
    const task = (await pm.post("/api/v1/tasks").send({ projectId: building, title: "Chase the certified amount on this bill", entityType: "running_bill", entityId: bill }).expect(201)).body as Task;
    expect(task.entityLabelKey).toBe("running_bill");
    const seen = (await planner.get(`/api/v1/tasks?scope=all&projectId=${building}`).expect(200)).body as Task[];
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((t) => t.id === task.id)).toBe(false);
    await planner.get(`/api/v1/tasks/${task.id}`).expect(404);
    await planner.get(`/api/v1/projects/${building}/comments?entityType=running_bill&entityId=${bill}`).expect(403);
    // Nor can a planner be given it, since they cannot open the bill.
    const plannerId = (await db.query(`select id from identities where email = 'planner@navkar.demo'`)).rows[0].id as string;
    await pm.patch(`/api/v1/tasks/${task.id}`).send({ assigneeId: plannerId }).expect(400);
  });

  it("queues a job inside a transaction: it exists only if the transaction commits", async () => {
    const jobs = app.get(JobsService);
    const appDb = app.get<Db>(DB);
    const queue = `test-in-tx-${Math.random().toString(36).slice(2, 8)}`;
    const ran: string[] = [];
    await jobs.work<{ n: string }>(queue, async (p) => {
      ran.push(p.n);
    });
    const committed = await appDb.transaction((tx) => jobs.send(queue, { n: "kept" }, inTransaction(tx)));
    await expect(
      appDb.transaction(async (tx) => {
        await jobs.send(queue, { n: "rolled back" }, inTransaction(tx));
        throw new Error("roll back");
      }),
    ).rejects.toThrow("roll back");
    await drainJobs(app);
    expect(ran).toEqual(["kept"]);
    expect((await jobs.find(queue, committed))?.state).toBe("completed");
  });

  it("keeps tenants apart", async () => {
    const c = (await comment(pm, "Internal note for the team.").expect(201)).body as Comment;
    const task = (await pm.post("/api/v1/tasks").send({ projectId: building, title: "Internal follow-up" }).expect(201)).body as Task;
    const theirNotification = (await notifications(mia.agent, "?limit=1")).items[0]!;

    await other.get(`/api/v1/projects/${building}/comments?entityType=boq_item&entityId=${item.id}`).expect(404);
    await other.post(`/api/v1/projects/${building}/comments`).send({ entityType: "boq_item", entityId: item.id, body: "Hi" }).expect(404);
    await other.post(`/api/v1/projects/${building}/comments/${c.id}/task`).send({}).expect(404);
    await other.get(`/api/v1/projects/${building}/comments/people?entityType=boq_item`).expect(404);
    await other.get(`/api/v1/tasks/${task.id}`).expect(404);
    await other.patch(`/api/v1/tasks/${task.id}`).send({ status: "done" }).expect(404);
    await other.post("/api/v1/tasks").send({ projectId: building, title: "Sneak in" }).expect(404);
    await other.post(`/api/v1/notifications/${theirNotification.id}/read`).expect(404);
    const otherTasks = (await other.get("/api/v1/tasks?scope=all").expect(200)).body as Task[];
    expect(otherTasks.some((t) => t.projectId === building)).toBe(false);
    const otherInbox = await notifications(other, "?limit=100");
    expect(otherInbox.items.some((n) => n.projectId === building)).toBe(false);
    // Their own project's records cannot be reached through ours either.
    const theirProject = (await db.query(`select id from projects where code = 'OC-01'`)).rows[0].id as string;
    await pm.get(`/api/v1/projects/${theirProject}/comments?entityType=project&entityId=${theirProject}`).expect(404);
  });

});
