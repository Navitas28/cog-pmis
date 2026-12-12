# ADR 0022 - Tasks, comments and notifications

Date: 2026-12-12. Status: accepted.

## Context

Tasks existed only as recovery actions and approval tasks, with no comments, reminders or notifications (shortcut 28).
Domain model 17 asks for comments with mentions on any record, tasks on any record (any comment can become one), and in-app, email and WhatsApp notifications with reminders until a task closes.
Which records can be commented on, who may read a comment, how notifications are stored and how email leaves the system are expensive to change once tenants have history.
Background jobs and the email port already exist (ADR 0020).
The product owner chose in-app and email as the v1 channels; WhatsApp stays a recorded shortcut (open question 4).

## Decision

- **Records people talk about.** `ENTITY_TYPES` in `packages/shared/src/collaboration.ts` lists the record types a comment or a task can be about (project, location, BOQ item, allocation, variation, activity, measurement, running bill, period, task), each with the **module whose view permission opens it** (ADR 0019) and the label key of its name.
  `EntityRefs` (`apps/api/src/common/entity-refs.ts`) finds a record in a tenant and project, names it ("2.4 RCC M25 slabs and beams"), and says who can open it.
  A new record type is one entry in each.
- **Comments** (`comments`, `comment_mentions`) belong to a project and point at one record by type and id.
  Reading, writing and being mentioned all need what opening the record needs: access to the project and view on the record's module.
  Mentions are sent as identity ids beside the plain-text body; the server checks each person can open the record and refuses the comment otherwise.
  Comments cannot be edited or deleted yet and have no attachments (shortcut 80).
- **Tasks** gain a description, the comment they were made from (one task per comment), who closed them, and when the assignee was last reminded.
  `TasksService.create(tx, tenantId, tasks)` is the only way a task is created: by hand, from a comment, by the approval engine and by the period review.
  It inserts the tasks and notifies each assignee in the caller's transaction.
  Creating a task needs view on tasks and on the record's module; giving it to someone else needs edit on tasks; the assignee must be able to open the record.
  A task about a record shows only to roles with view on the record's module, except to its assignee.
  The creator (or edit on tasks) changes details; the assignee (or edit on tasks) closes it. Approval tasks close with the decision and recovery actions change in the period review, as before.
- **Notifications** (`notifications`) are rows per recipient with a kind (`mention`, `task_assigned`, `task_reminder`), the project, record, task and comment they are about, who caused them, and a title and body written when they are created, in the project's labels.
  The inbox therefore never changes afterwards, and emails say exactly what the app says.
  Nobody is notified of their own action, and only active members are notified.
- **Channels.** Every notification shows in the app; in-app is the record of what was sent and cannot be turned off.
  Email is per kind: the setting `notificationEmail` (tenant, overridable per project, ADR 0010) says which kinds go by email, and each person can override any kind for themselves (`memberships.notification_preferences`).
  The choice is made when the notification is created and kept in `email_status` (`none`, `pending`, `sent`).
- **Email from a job, queued in the transaction.** A notification to be emailed queues a `notifications.email` job holding only the tenant and notification ids.
  The job is inserted through the transaction's own connection (`inTransaction(tx)`, pg-boss's `db` send option), so an email exists only for what was committed, and no worker can run before the notification is visible.
  The job reads the address and text when it runs, skips a notification already sent or a person no longer active, and marks it sent; a retry after a crash between sending and marking can send twice, which we accept.
  When `APP_URL` is set, the email links to `APP_URL/notifications/<id>`. That route is part of the contract with the web app: it marks the notification read and goes to what it is about (backlog F3b): a task notification opens the task on the task screen, a mention opens the record with its comment thread.
- **Reminders.** A `tasks.reminders` job is scheduled every hour on the hour (UTC).
  It reminds the assignee of every open task past its due date at most once per day, both judged in the project's timezone, until the task closes.
  Each reminder first claims the task's day by setting `last_reminded_at` in the same transaction as the notification, so concurrent or repeated runs never remind twice.
  An assignee who can no longer open the record (left the project, or their role changed) is not reminded.
  The run goes tenant by tenant, and every query filters by tenant.
- **API** under `/api/v1`: comments at `projects/:projectId/comments` (list, create, mentionable people, the record a thread is about by name, turn into a task), tasks at `tasks` (list with filters mine, overdue, project and record, get, create, change), and the caller's notifications at `notifications` (page, unread count, mark read, mark all read, preferences).
  `GET /tasks` keeps every field it had and only adds fields.
- **Web app** (backlog F3b): one comment panel for every record type, on the record's screen or drawer, or in a drawer over the record's list screen when a link carries `?thread=<type>:<id>`; a task screen at `/tasks`; a bell in the page header that polls the unread count every 30 seconds; the inbox at `/notifications` and personal email settings at `/notifications/preferences`.

## Configuration

| Variable | Meaning | Default |
|---|---|---|
| `APP_URL` | Where people open the web app, for links in email, for example `https://pmis.example.com` | none (emails carry no link); `http://localhost:5180` under `npm run dev` |

## Consequences

- Any module that creates a task gets notifications for free, and the period review now tells a recovery action's owner, also when the owner changes.
- Reminder frequency is fixed at once a day and there are no digests (shortcut 81); WhatsApp is not a channel yet (shortcut 79).
- Titles are in the labels in force when the notification was created; renaming a label later does not rewrite old notifications.
- Sending a job inside a transaction holds the transaction's connection for one more insert; the email itself is never sent inside a request.
