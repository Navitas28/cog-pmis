---
id: "07"
title: Schedule import and baseline
track: walkthrough
routes:
  - /projects/$projectId/schedule
---

## Goal

Prove that a schedule file imports with its links to BOQ work, that freezing a baseline gives the planned curve, and that delay, critical activities and slack read the way the schedule calculation says.

## Role

The admin from [step 00](00-tester-setup.md).
The project manager on the project can do the same; the site engineer sees the "Schedule" page but has no "Import schedule" or "Freeze baseline" button.
Start from the building project of [step 03](03-create-building-project.md) to [step 06](06-assign-quantities.md): "Tower 1" with "Floor 1" to "Floor 5" under it ([step 04](04-locations.md)), and BOQ items assigned to those floors ([step 06](06-assign-quantities.md)).

## Actions

1. Open the project and click "Schedule" in the project menu.
2. On the empty page ("No schedule yet"), click "Import schedule".
3. In the wizard, click "Choose file" and pick `sample-building-schedule.xlsx`, downloaded from "Sample files" on this guide.
4. On "2. Match columns", check that the file's columns are matched: "WBS", "Activity", "Planned start", "Planned finish", "Predecessors", "Owner", "Location" and "BOQ items".
5. Click "Check rows".
6. On "3. Check and import", read the tiles and the warnings box, then click "Import 21 rows".
7. Click an activity name in the "Activities" table to open its detail, then close it.
8. On an activity whose row says "Link work", click "Link work", tick one row of work, and click "Save links".
9. Click "Freeze baseline", keep the name "Contract baseline" and click "Freeze".
10. In the "Activities" card, switch between "All" and "Critical".
11. Click "Import schedule" again and import the same file a second time, up to the check step.

### Without a schedule file

A project with BOQ items and no activities can also build its schedule from the BOQ.
Try it on another project, or before the import above.

1. On the empty "Schedule" page click "Build from BOQ" (it is also offered on "BOQ" after an import, as "Build schedule").
2. Give "Tentative start" and "Tentative end", prefilled from the project's dates, and click "Preview".
3. Change the dates of an item, or of a group, which fills every item under it, and click "Save N activities".

The activities have the BOQ's groups and codes, and a note says "These dates are tentative." until a baseline is frozen or a schedule is imported.
"Import log" lists it as "Schedule from BOQ", where it can be reverted.
Once the project has activities, "Build from BOQ" is gone.

### Importing over a schedule

When the project already has activities, "3. Check and import" asks what the import should do.

1. Change a date, delete a row and add a row in a copy of the file, and import it up to the check step.
2. Click "Override" to remove every activity and use only the file, or "Rebase" to settle each difference.
3. For "Rebase", choose "Keep" or "Remove" for each activity under "Missing in file", "Use file" or "Keep old" under "Updates", and "Add" or "Leave out" under "New"; the buttons on the right choose for all.
4. Click the save button, which says what will happen. "Override" asks once more.

An activity that is in a baseline, or has progress, actual dates or comments, is never removed: "Override" is then not possible and says why, and "Rebase" keeps the activity.
"Revert" in "Import log" brings removed activities back.

### Changing dates

On any schedule, click "Edit dates" above the activities, change the planned start or end of an activity, or of a summary for everything under it, and click "Save N activities".
A frozen baseline keeps its dates.
An import cannot be reverted while dates it wrote are changed.

## What you should see

- The wizard is titled "Import activities from Excel, MS Project, Primavera P6 or MPX" and opens on "Drop your schedule file here".
- The wizard finds the header row itself (the file has a title above it) and shows "First rows of the file" under the column choices.
- The check step shows the tiles "New activities" 21, "Updates" 0, "No change" 0 and "Errors" 0 ("Every row can be imported").
- The warnings box lists rows whose work is not assigned yet, for example "Row N: BOQ items 3.1 and 3.2 have no quantity assigned at Tower 1 > Floor 1 yet, so activity 3.1 has no value."; which rows appear depends on what [step 06](06-assign-quantities.md) assigned.
- After the import a toast says "Imported: 21 new, 0 updated".
- The tile "Activities" reads 17 "plus 4 summaries", with "N linked to BOQ work" under it.
- Before the freeze, the tile "Baseline" reads "Not frozen" ("Freeze to measure delay") and the S-curve card says "No baseline yet".
- After the freeze, a toast says "Contract baseline frozen: ₹... planned", the "Baseline" tile shows "Contract baseline" with "Frozen" and today's date, and the "Planned S-curve" card draws the curve.
- Each activity row shows its WBS code and name, a note line such as "After 2.1 · Manoj Pillai", "Projected dates", a timeline bar (red when critical), "Delay" and "Done vs planned".
- Activities planned to start before today and not started read "N days late"; one pushed by its predecessor says "Pushed by" and that predecessor's code under the delay.
- "Critical" rows carry a red "Critical" badge; the others show "Slack N days".
- Rows with no linked work read "Not linked · Planned N% by time".
- The second import shows "No change" 21, and its button reads "Nothing to import".

## Checks

- 21 rows are 17 activities and 4 summaries (WBS 1, 2, 3 and 4); summaries have no "Link work" button.
- The activity detail shows "Schedule" (planned dates, "Predecessors") and "Linked BOQ work"; an activity whose work is not in the project yet shows "Pending: links once this work is in the BOQ with a quantity assigned."
- After "Save links" the toast reads the activity name and "N linked", and the button changes to "N linked".
- The freeze dialog warns "N activities have no linked BOQ work, so they add no value to the planned curve." when some are not linked.
- Freezing again offers the name "Revised baseline 1", lists "Earlier baselines are kept for comparison", and a "Baseline shown" choice appears above the S-curve.
- While a BOQ item has no rate, "Freeze baseline" is disabled and its tooltip says why (the data gap banner names the gap).
- "Critical N" in the switch matches the number of rows with the "Critical" badge.
- Signed in as the site engineer (on the project since [step 03](03-create-building-project.md)), the page has no "Import schedule" and no "Freeze baseline".

## Why

- The data date is today at the site, so work planned for September 2026 that has not started is projected from today and shows late ([ADR 0014](../../adr/0014-schedule-calculation.md)).
  That is the calculation, not a bug; recording progress ([step 08](08-progress.md)) moves it.
- Delay is measured against the active baseline; before a freeze it is measured against the planned dates.
- Slack is in working days of the project calendar, and "Critical" means no slack ([domain model 11](../../domain-model.md#11-schedule)).
- "Done vs planned" is weighted by the value of linked work; an activity with no linked value falls back to the share of its dates gone by and says "by time".
- A location or BOQ item the project does not have yet is a warning, not an error: the activity keeps it as pending linked work and links itself once the work is assigned ([domain model 11](../../domain-model.md#11-schedule), [ADR 0026](../../adr/0026-project-import-and-data-gaps.md)).
- A frozen baseline never moves when the schedule changes; links and cost loading curves count from the next freeze ([ADR 0005](../../adr/0005-frozen-cost-loading.md)).
- Rows are matched by WBS code, so importing the same file again changes nothing, and a different file is compared with what is there ([ADR 0047](../../adr/0047-replacing-a-schedule-on-import.md)).

## Known gaps

- Shortcut 55: activities with no linked work get actual dates only from the database, so they keep being projected from today ([shortcuts](../../shortcuts.md)).
- Shortcut 56: the only constraint is "start no earlier than" the planned start, so slack is never negative ([shortcuts](../../shortcuts.md)).
- Shortcut 57: one working calendar per project, and lags are always working days ([shortcuts](../../shortcuts.md)).
- Shortcut 58: a start-to-start link from a summary waits for the latest start under it ([shortcuts](../../shortcuts.md)).
- Shortcut 65: cost loading spreads value over calendar days, so Sundays and holidays carry planned value ([shortcuts](../../shortcuts.md)).
- Shortcut 66: link weights are set on screen only ([shortcuts](../../shortcuts.md)).
- Shortcut 83: milestones are inferred; the import keeps no milestone flag ([shortcuts](../../shortcuts.md)).
- Shortcut 86: a "Duration" column is read in calendar days ([shortcuts](../../shortcuts.md)).
- Shortcut 94: nothing is written back to MS Project or Primavera ([shortcuts](../../shortcuts.md)).
- Shortcut 180: a schedule built from the BOQ does not take items added later ([shortcuts](../../shortcuts.md)).
- Shortcut 181: the import log counts the activities an import removed but does not list them ([shortcuts](../../shortcuts.md)).
