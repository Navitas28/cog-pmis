---
id: "30"
title: Act from the panel
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that progress, comments and tasks made from the panel are the same records as on the other screens, on the selected floor.

## Role

The admin or project manager from [step 29](29-floor-panel.md), with a floor selected.

## Actions

1. Click "Record progress" at the bottom of the panel.
2. Record a stage or a quantity on one item of the floor and save.
3. Click "Comment", write a comment and post it.
4. On the comment, click "Make task", fill it in and save.
5. Close the comments, then click "Task" at the bottom of the panel, fill in "New task" and save.

## What you should see

- "Record progress" opens the usual drawer with the floor already filled in.
- After saving, the floor's colour and the panel's figures change in place, without reloading the page.
- "Comment" opens the comment thread of the floor, and the address gains `thread=`.
- The comment count beside "Comment" goes up once the thread is closed.
- "Make task" and "Task" both create a task on the floor; the one from the comment is linked to it.
- The open task count shows on the "Tasks" tab.

## Checks

- Each saved row is a new progress entry with source `manual` on the "Progress" page; nothing was overwritten.
- The comment shows in the floor's comments under "Locations".
- Both tasks show on the "Tasks" page, linked to the floor.

## Why

The 3D view holds no business rules: the drawer, the thread and the task form are the same ones every screen uses ([domain model 18.2](../../domain-model.md#182-3d-space), "Node panel").
Progress is never overwritten; every update is a new entry with its source.

## Known gaps

- None known for this step.
