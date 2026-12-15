---
id: "15"
title: Comments, mentions, tasks and notifications
track: walkthrough
routes:
  - /tasks
  - /notifications
  - /notifications/preferences
  - /notifications/$notificationId
---

## Goal

Prove that an @ mention in a comment and a task made from it reach the right person in the app and by email, and that each person can close only what their role allows.

## Role

The project manager writes the comment and makes the task; the site engineer receives them.
Both are the users from [step 00](00-tester-setup.md): `make tester-setup` gives them the emails pm@<code>.test and site@<code>.test, and [step 03](03-create-building-project.md) put them on the building project.
Sign in with phone and one-time code as in step 00, one person per browser profile.
Locally, `npm run dev` sends every email to Mailpit; open its inbox at http://localhost:8035.

## Actions

1. As the project manager, open the project, then "BOQ".
2. In the last column of any item, click the speech-bubble icon ("Comments on <code> <name>"): the thread opens in a drawer.
3. In "Write a comment. Type @ to mention someone.", type a question, then `@` and the first letters of the site engineer's name; pick them from the list.
4. Click "Post comment".
5. Under the new comment click "Make task".
   The dialog "Make a task" has the "Title" from the comment, the mentioned person as "Assignee" and a "Due date" a week ahead.
   Set the due date to yesterday, then click "Create task".
6. Open the Mailpit inbox.
7. As the site engineer, look at the bell at the top right, open it and click the mention.
8. Open the bell again and click the task notification; in the task drawer click "Mark done".
9. Still as the site engineer, make a task from any comment and open the "Assignee" list.
10. Click "Email settings" at the foot of the bell panel and set "Mentions" to "No email"; repeat actions 2 to 4 as the project manager, then check Mailpit.

## What you should see

- After action 4 the comment shows with the site engineer's name as a chip; the bubble icon in the BOQ row shows the count "1".
- After action 5 the toast "Task created for <site engineer>", and the comment shows a chip "Task open · <site engineer>".
- In Mailpit, two emails to the site engineer's address: "<project manager> mentioned you on BOQ item <code> <name>" and "<project manager> gave you a task: <title>", each with an "Open in PMIS" link.
- Within the hour after action 5, a third email and notification "Overdue task: <title>", because the due date has passed.
- The bell carries a violet count of unread notifications; its panel lists them with "Mark all read", "See all" and "Email settings".
- In action 7 the BOQ opens with the item's thread in the drawer, and that notification is no longer unread.
- In action 8 "Tasks" opens with the task drawer; the task is "Overdue" before "Mark done", then "Done", and the comment's chip reads "Task done".
- In action 9 the "Assignee" list is locked to the site engineer, with "Your role gives tasks only to yourself".
- After action 10 the mention shows on the bell but no new email arrives; the row reads "In the app only".

## Checks

- The "Open in PMIS" link in an email opens the same record as the bell and marks the notification read; signed out, it opens again after signing in.
- Nobody is notified of their own action: mention yourself or give yourself a task, and no notification or email appears.
- Only project members who can open the record can be mentioned; a person outside the project is not offered, and the API refuses one with "Only members of this project who can open this record can be mentioned".
- A comment becomes one task only; afterwards it shows the task chip instead of "Make task".
- "Tasks" filters by "Mine" or "All", "Open" or "Done", "Overdue only" and project; the tiles "Open, yours", "Overdue, yours" and "Due this week, yours" match the list.
- An approval task ("Approve: ...", [step 10](10-people-and-boq-approval.md) or [step 13](13-variation-after-confirmation.md)) cannot be closed by hand; it closes when the step is decided.
- A recovery action from [step 14](14-monthly-period.md) is closed by its owner, but its details change only in the period review.

## Why

Comments sit on the record they are about, so the thread, its mentions and the task made from it stay together ([domain model 17](../../domain-model.md#17-collaboration-and-workflow), [ADR 0022](../../adr/0022-tasks-comments-notifications.md)).
Every task, whether made by a person, the approval engine or the period review, is created through one path that tells its assignee, so all of them reach the bell the same way.
Emails go out from background jobs after the change is saved, so an email only ever describes something that happened ([ADR 0020](../../adr/0020-jobs-and-email.md)); that is why an email can arrive a few seconds after the bell.
Which kinds also go by email is a company setting that each person can override under "Email settings"; the app always shows every notification.
Giving tasks to other people needs edit on tasks, which the project manager role has and the site engineer role does not ([ADR 0019](../../adr/0019-roles-and-field-visibility.md)).
The demo shows the same flow on seeded data in `docs/demo-script.md`, section 5.

## Known gaps

- Shortcut 79: no WhatsApp; notifications go in the app and by email only ([shortcuts](../../shortcuts.md)).
- Shortcut 80: comments are plain text, cannot be edited or deleted, and have no attachments, replies or followers ([shortcuts](../../shortcuts.md)).
- Shortcut 81: overdue reminders go once a day per task, with no digest or escalation ([shortcuts](../../shortcuts.md)).
