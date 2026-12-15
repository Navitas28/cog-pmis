---
id: "29"
title: The floor panel
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that selecting a floor opens a panel whose figures match the BOQ, Schedule and Progress screens for that floor.

## Role

The admin or project manager from [step 28](28-read-the-scene.md).

## Actions

1. Click one floor once and wait.
2. Read the breadcrumb at the top left and the four tiles at the top of the panel.
3. Open each tab: "Progress", "BOQ", "Schedule", "Photon" and "Tasks".
4. Click another floor, then click the tower name in the breadcrumb.
5. Close the panel with the cross ("Close panel") or Esc.

## What you should see

- After a short pause the floor glows, the breadcrumb shows its place in the tree and the panel slides in from the right.
- The panel header shows the floor name, its type ("Floor") and its code.
- Tiles: "Reported" (the value done of the value of the work under it), "Planned" ("by today"), "Variance" in points with "behind plan", "ahead of plan" or "on plan", and "AI estimate" ("No estimate yet" without one).
- The bar under the tiles shows reported, the plan marker and, with an AI estimate, the AI dot.
- "Progress" (the tab the panel opens on) holds the value figures and the AI estimate details.
- "BOQ" lists the items allocated to the floor with their counts and amounts, "Schedule" the linked activities with dates and delay, "Photon" the open AI observations, "Tasks" the tasks, recovery actions and comments.
- Tabs with rows show their count.

## Checks

- The panel's figures match the BOQ, Schedule and Progress screens filtered to that floor.
- The tower's panel adds up the floors under it.

## Why

The click waits about a quarter of a second so a double-click can isolate instead of selecting.
The panel is a reader: its figures come from the same services as the other screens, and heavy editing stays in the grids ([domain model 18.2](../../domain-model.md#182-3d-space), "Node panel").
Each tab shows only what the role may see elsewhere ([3D space plan, decisions](../../plans/3d-space-phase-a.md#decisions-taken-during-the-build)); see [step 37](37-roles-and-tablet.md).

## Known gaps

- Shortcut 106: there is no documents tab ([shortcuts](../../shortcuts.md)).
- Open polish from the build: "Planned" says "by today" and stays at today while the time slider is in the past ([step 32](32-time-slider.md)) ([finish plan](../../plans/3d-space-phase-a-finish.md), end).
