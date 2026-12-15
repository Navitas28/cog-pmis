---
id: "14"
title: Monthly period - targets, review, close and reports
track: walkthrough
routes:
  - /projects/$projectId/periods
---

## Goal

Prove that a period proposes targets from the baseline, flags items behind target for a reason and a recovery action, freezes its figures at close, and gives a customer and an internal report from that frozen snapshot.

## Role

The project manager from [step 00](00-tester-setup.md) runs the period; the site engineer checks what their role sees.
Sign in with phone and one-time code as in step 00.
Start from the building project after [step 08](08-progress.md): a frozen baseline ([step 07](07-schedule-import.md)), quantities assigned to locations and some progress recorded.
The period rule is a setting: "Monthly, closing on the last day" unless Company settings or the project's "Settings" ("Period review" card) say otherwise.

## Actions

1. Open the project, then "Period reviews" in the project menu.
   The empty state reads "No periods yet" with "Monthly, closing on the last day, as set in Project settings."
2. In "Start from the period containing", pick a day in last month (the field does not take a future day), then click "Open first period".
3. Read the tiles and the table "Plan, target and achieved".
4. Change the "Target" of one row to something realistic and click "Save 1 target"; "Undo" drops unsaved edits.
5. Click "Behind (<n>)" to list the items short of target.
6. On a behind row click "Record reason": choose a "Reason", write a "Recovery action", pick an "Owner" and a "Due date", then "Save".
7. Click "Close <month>" in the header, read the dialog, then "Close and freeze".
8. In the "Period report" card click "Customer report", then "Internal report".
9. Open "Progress", click "Record progress update" and record work with a "Date of work" inside the closed month.
   Back in "Period reviews", download both reports again.
10. Click "Open <next month>".
11. Sign in as the owner of the recovery action and open "Tasks".
12. Sign in as the site engineer and open "Period reviews".

## What you should see

- After action 2 the toast "<month> opened with targets proposed from the plan" and the month in the period picker, marked "Open".
- Tiles "Plan", "Target" (with "Includes <amount> carried over" when earlier work was missed, else "<n>% of plan"), "Achieved" ("<n>% of target so far") and "Behind target".
- Each row shows its location and BOQ item, "Plan", "Carried over", "Target", "Achieved", "Variance", "Measured", "AI estimate" and "Status and review" ("Behind", "On target", "Ahead" or "Unplanned").
- After action 6 the toast "Recovery action saved as a task"; the row shows the reason, the action, the owner, the due date and the task status "Open".
- While the month has not ended, the close button is greyed out with "You can close <month> after <last day>"; a month already ended closes at once.
- After action 7 the toast "Period closed. Its figures are frozen."; the table is now "Variance review", "Frozen at close on <date>", and it opens on the "Behind" filter.
- The reports download as `period-report-customer.pdf` and `period-report-internal.pdf`.
- After action 10 the new month opens with a card "Recovery actions from the last review", "<n> of <m> done", with "Mark done" on each.
- In action 11 the owner has the notification "<project manager> gave you a task: <recovery action> (<item code> at <location>)" and the task under "My tasks".
  The owner defaults to a site engineer of the project; nobody is notified of a task they give themselves.

## Checks

- The "Plan" column matches what the baseline plans for the month; editing a target never changes the plan.
- A target above the work left is refused: "Target <n> is more than the <m> left to do at period start".
- "Record reason" is offered only on rows behind target by more than the threshold (10% unless set otherwise in "Behind target" in settings).
- The internal report has rates, amounts, budget cost and margin; the customer report has quantities, dates and percentages only.
- The reports of action 9 are identical to those of action 8: an update dated inside a closed month never changes its figures.
- The site engineer sees the review read only: no target inputs, no "Record reason", no close or open buttons, quantities instead of money in the tiles, and only "Customer report".
- A second period cannot open while one is open: "Close the open period (<start> to <end>) before opening the next".
- A period cannot start in the future, and the next one cannot open before its start day.

## Why

Plan comes from the frozen baseline and never changes in the period; the target is what the project manager commits to, and achieved is the sum of progress updates in the period ([domain model 12.6](../../domain-model.md#126-period-review)).
Closing freezes a snapshot per allocation and activity, so months compare honestly and a report can be printed again with the same figures ([ADR 0007](../../adr/0007-period-snapshots.md), [ADR 0017](../../adr/0017-period-report.md)).
A period closes only after its last day, so the snapshot holds all of its work.
The customer version never carries money because it goes outside the company; roles that do not see contract money get only that version ([ADR 0019](../../adr/0019-roles-and-field-visibility.md)).
A recovery action is a task so it has an owner and a due date, and it is checked at the next review.
The demo shows the same flow on seeded data in `docs/demo-script.md`, section 5.

## Known gaps

- Shortcut 32: crossing a threshold only flags it on screens and in the home attention list; no task or alert is created on its own ([shortcuts](../../shortcuts.md)).
- Shortcut 84: hindrances on the home screen are the open recovery actions with the reason "Hindrance", not a hindrance register ([shortcuts](../../shortcuts.md)).
