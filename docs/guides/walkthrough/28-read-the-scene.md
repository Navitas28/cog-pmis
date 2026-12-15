---
id: "28"
title: Read the scene
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that the scene shows each floor's progress by colour and label, and that the camera, explode and isolate controls work.

## Role

The admin or project manager from [step 27](27-floors-and-heights.md), on the 3D view of the built tower.

## Actions

1. Read the colours, the pill labels and the legend under the colour switch ("Progress" is chosen).
2. Click "3D Iso", "Top Plan", "South" and "East" at the top right, then press the keys 1 to 4.
3. Drag to orbit and scroll to zoom.
4. Click "Explode" (or press E), then again to put the floors back.
5. Double-click a tower, then a floor, to show it alone.
6. Press Esc to step back, one level at a time.

## What you should see

- Each floor is coloured by its progress, weighted by value, with a pill label per tower and floor.
- The legend reads "Not started", "1-25%", "26-50%", "51-75%", "76-99%", "Done" and "Over 5 pts behind plan".
- An amber dot marks a floor more than the company's delayed threshold behind plan (5 points unless changed in Company settings).
- The camera flies to each view; the chosen view is highlighted.
- "Explode" pulls the floors apart so each floor and its label can be seen.
- A double-clicked tower or floor shows alone; Esc brings the rest back.

## Checks

- A tower's percentage on its label matches the "Floors by tower" card on the overview.
- On Cognecto Heights, one floor at 50% holding 57% of the tower's BOQ value took the tower from 2% to 31%.
- Esc steps back one level each time: out of isolation first, then from a floor to its tower, then to the whole model.

## Why

Labels never overlap, so a lower-priority label hides when it would cover another; floors behind plan or with work done win.
Zoom in or explode to see the rest.
A tower's percentage can jump when one floor moves, because the tower is weighted by value: a floor holding most of the tower's BOQ value moves it most.
The colours use the same scale as the other screens ([domain model 18.2](../../domain-model.md#182-3d-space), "Colour modes").

## Known gaps

- Open polish from the build: amber behind-plan outlines can make the building look busy, and in the exploded view some floor labels stay hidden by the overlap rule ([finish plan](../../plans/3d-space-phase-a-finish.md), end).
- Shortcut 107: zones under a floor are not drawn ([shortcuts](../../shortcuts.md)).
