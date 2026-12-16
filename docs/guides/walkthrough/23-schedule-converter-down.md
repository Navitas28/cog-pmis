---
id: "23"
title: Schedule converter down
track: project-import
routes:
  - /project-imports/$importId
---

## Goal

With the schedule converter stopped, an `.mpp` upload says so and retries on its own, while an MS Project XML file still creates a project.

## Role

The project manager, plus a terminal on the machine running the local stack.

## Actions

1. In a terminal at the repo root, run `docker compose stop schedule-converter`.
2. On the Portfolio, click "New project", pick "Building", choose "Create from a schedule file", choose `neelvana-residency-p6.xer` (from "Sample files" on this guide), fill a new name and code, and click "Upload and check".
3. Watch the screen for a minute.
4. Either wait for the retries to run out, or click "Choose another file".
5. Back on "New project", choose "Create from a schedule file" with `tower-block-schedule.xml` (from "Sample files" on this guide), a new name and code, and click "Upload and check".
6. Click "Preview", then "Create project".
7. Run `docker compose start schedule-converter`.

## What you should see

- With the converter stopped: "The schedule converter is not running", a countdown such as "Trying again in 27 seconds (attempt 2 of 4).", the note "MS Project .mpp and .mpx and Primavera files need it. To go on now, upload an MS Project XML file instead." and "Choose another file".
- The job tries 4 times with growing waits (between about 3 and 7 minutes in all).
  Once the tries run out, the same title stays, with "MS Project .mpp and .mpx and Primavera files need it. Upload MS Project XML, or try again later." and "Upload another file".
- "Choose another file" discards the waiting import and returns to "New project".
- The `.xml` file is read without the converter: the tiles read 6 locations, 5 draft BOQ items, 13 activities and 1 warning.
- "Create project" lands on the new project's home; keep this small project for [step 24](24-clear-the-gaps-then-revert.md).

## Checks

- On "New project", "Projects from schedule files" shows the discarded `.xer` import gone, or marked "Failed" when the tries ran out.
- After starting the converter again, a `.xer` upload reads normally.

## Why

- The converter is optional at runtime: `.mpp`, `.mpx` and Primavera files need it, MS Project XML is parsed inside the API (ADR 0025, "Java is optional at runtime").
- A converter that is down is not a problem of the file, so the screen says what is wrong and retries on the normal job policy (ADR 0020) instead of calling the file unreadable.

## Known gaps

- Shortcut 96: the converter runs on a JVM, which suits a long-running container but not a function platform ([shortcuts](../../shortcuts.md)).
