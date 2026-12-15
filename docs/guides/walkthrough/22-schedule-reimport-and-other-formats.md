---
id: "22"
title: Schedule re-import and other formats
track: project-import
routes:
  - /projects/$projectId/schedule
---

## Goal

Importing the same schedule file again changes nothing, and a Primavera P6 file imports into an existing project with its ids, codes, lags and calendar.

## Role

The project manager.

## Actions

1. On the project from [step 18](18-new-project-from-a-schedule-file.md), open "Schedule", click "Import schedule" and choose `docs/samples/project.mpp` again.
2. Wait while the converter reads it, check the matched columns and click "Check rows".
3. Close the wizard without importing.
4. On the Portfolio, click "New project", pick "Building", keep "Start empty", fill a name and code, and click "Create project".
5. In the new empty project, open "Schedule", click "Import schedule" and choose `services/schedule-converter/src/test/resources/p6/p6-sample.xer`.
6. Click "Check rows" and read the warnings and the calendar note.
7. Leave "Use the file's calendar for this project" unticked and click "Import N rows".
8. On the schedule, click the name of activity A1020 to open its details.

## What you should see

- The re-import of `project.mpp`: the "No change" tile reads 166, and the import button reads "Nothing to import".
- The P6 import: the P6 Activity IDs (A1000, A1010, A1020 and so on) as the activity codes, WBS nodes as summary activities with the activities under them, and the file's activity codes beside each activity, for example "Tower: B".
- Links keep their type and lag, for example "After A1010SS+2d" (start to start, 2 days).
- "3 warnings. Confirming imports these rows anyway, so check them first.", each saying a BOQ item "is not in the project yet" and that the activity "keeps it as pending linked work".
- The calendar note "The file's calendar is not this project's." with the file's and the project's working days, and the box "Use the file's calendar for this project".
- The details of an activity show "Activity ID" and "Unique ID" from the file, and the BOQ item it names with "Pending: links once this work is in the BOQ with a quantity assigned."

## Checks

- A1020 shows "3 days late" although it has not started.
- Import `p6-sample.xer` again: every row reads "No change".
- Ticking the calendar box is the only way an activity import changes the project calendar; leave it unticked here.

## Why

- Activities are matched by their key in the file (WBS or P6 Activity ID), so a re-import updates, never duplicates (ADR 0026, "Re-import into the project").
- Why "3 days late" on work not started (A1020): the file's own dates break its links (A1010 starts before its predecessor A1000 finishes), so the schedule pushes it (ADR 0014).
- Why the calendar notice matters: ticking "Use the file's calendar for this project" replaces the project calendar, holidays included.
- Facts: [demo script](../../demo-script.md) section 3a; ADR 0025 for the converter and the formats it reads.

## Known gaps

- Shortcut 86: P6 WBS summaries are keyed by the P6 database's WBS id, durations are read in calendar days, and lags in working days of the file's calendar ([shortcuts](../../shortcuts.md)).
- Shortcut 83: a one-day activity with no linked work counts as a milestone, as the import keeps no milestone flag ([shortcuts](../../shortcuts.md)).
- Shortcut 94: nothing is written back to MS Project or Primavera ([shortcuts](../../shortcuts.md)).
- Shortcut 95: one project per import, and P6 user baselines, steps, expenses and resource rates are not imported ([shortcuts](../../shortcuts.md)).
