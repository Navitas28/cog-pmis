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

1. On the project from [step 18](18-new-project-from-a-schedule-file.md), open "Schedule", click "Import schedule" and choose `tamarind-grove-programme.xml` (from "Sample files" on this guide) again.
2. Check the matched columns and click "Check rows".
3. Close the wizard without importing.
4. On the Portfolio, click "New project", pick "Building", keep "Start empty", fill a name and code, and click "Create project".
5. In the new empty project, open "Schedule", click "Import schedule" and choose `neelvana-residency-p6.xer` (from "Sample files" on this guide), an invented Primavera P6 schedule.
   Wait while the schedule converter reads it.
6. Click "Check rows" and read the warnings and the calendar note.
7. Leave "Use the file's calendar for this project" unticked and click "Import 18 rows".
8. On the schedule, click the name of activity A1020 to open its details.

## What you should see

- The re-import of `tamarind-grove-programme.xml`: the "No change" tile reads 65, and the import button reads "Nothing to import".
- The P6 check: 18 "New activities" and 0 "Errors".
- "13 warnings. Confirming imports these rows anyway, so check them first.", each saying a location and BOQ items "are not in the project yet" and that the activity "keeps them as pending linked work", for example 'Row 5: Location "Block A" and BOQ item 2.1 are not in the project yet.'.
- The calendar note "The file's calendar is not this project's." with the file's "Site calendar - six day week" (8 hours a day, with 1 holiday) and the project's "Six-day week", and the box "Use the file's calendar for this project".
- After the import, the tiles read "15 plus 3 summaries" and "0 linked to BOQ work", and the banner "13 activities name work that has no allocation yet".
- The P6 Activity IDs (A1000, A1010, A1020 and so on) as the activity codes, WBS nodes as summary activities (NR-P6.SUB "Substructure", NR-P6.STR "Tower 1 structure" ...) with the activities under them, and the file's activity codes beside each activity, for example "Floor: F1 · Tower: 1".
- Links keep their type and lag, for example "After A1010SS+2d" (start to start, 2 days) on A1020.
- The details of A1020 "PCC below footings" show "Activity ID" A1020 and "Unique ID" 7002 from the file, and the location and BOQ item it names (Block A, 2.1) with "Pending: links once this work is in the BOQ with a quantity assigned."

## Checks

- A1020 reads "Pushed by A1010": it waits for its predecessor, and like every activity it reads late, as its planned dates are in the past and work not started is projected from today.
- Import `neelvana-residency-p6.xer` again: all 18 rows read "No change".
- Ticking the calendar box is the only way an activity import changes the project calendar; leave it unticked here.

## Why

- Activities are matched by their key in the file (WBS or P6 Activity ID), so a re-import updates, never duplicates (ADR 0026, "Re-import into the project"); a file that differs asks whether to override or rebase the schedule (ADR 0047).
- Why work not started reads late: an activity that has not started is projected from today, after its predecessors, so it moves later than its planned dates (ADR 0014).
- Why the calendar notice matters: ticking "Use the file's calendar for this project" replaces the project calendar, holidays included.
- Facts: [demo script](../../demo-script.md) section 3a; ADR 0025 for the converter and the formats it reads.

## Known gaps

- Shortcut 86: P6 WBS summaries are keyed by the P6 database's WBS id, durations are read in calendar days, and lags in working days of the file's calendar ([shortcuts](../../shortcuts.md)).
- Shortcut 83: a one-day activity with no linked work counts as a milestone, as the import keeps no milestone flag ([shortcuts](../../shortcuts.md)).
- Shortcut 94: nothing is written back to MS Project or Primavera ([shortcuts](../../shortcuts.md)).
- Shortcut 95: one project per import, and P6 user baselines, steps, expenses and resource rates are not imported ([shortcuts](../../shortcuts.md)).
