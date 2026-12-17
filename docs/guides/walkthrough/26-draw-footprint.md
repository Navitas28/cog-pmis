---
id: "26"
title: Draw the footprint
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that a tower's outline can be traced on the map, adjusted and undone, with its area and perimeter shown as you draw.

## Role

The admin or project manager from [step 25](25-open-3d-view.md), on the footprint step of "Build your model in 1 minute".

## Actions

1. Look where the map opens.
   If it shows the whole country, zoom in to building scale first.
2. Click "Satellite" in the base map switch at the top left of the map ("Map", "Streets", "Satellite"); the satellite image helps trace the roof.
3. Click each corner of the building in turn.
4. Close the outline: click the first corner again, or double-click (Enter also closes it).
5. Drag a corner to move it; drag the midpoint of an edge to add a corner there.
6. Press Backspace (or click "Undo") to take the last change back; "Start again" clears the outline.
7. If the project has a site boundary, try "Start from the site boundary" and drag its corners in to the walls.
8. Click "Continue" (or press Enter once the outline is closed).

## What you should see

- The map opens framed on the project's site boundary, drawn dashed; without one it opens on the whole country.
- The side panel lists the three tips ("Click each corner of the outline in turn", "Click the first corner, or double-click, to close it", "Drag a corner to adjust; drag a midpoint to add one"), each ticked as it is done.
- "Area" in m² and "Perimeter" in m update with each click, with the corner count under "Perimeter" ("4 corners").
  Before the outline is closed "Area" reads "If closed now"; after, "Closed outline".
- The footer says "Draw the outline to continue", then "Close the outline to continue", then "Looks good".
- "Continue" is enabled only once the outline is closed.
- An outline that crosses itself turns red and says "The outline crosses itself. Drag a corner to untangle it, or undo."

## Checks

- "Continue" stays disabled with an open or self-crossing outline.
- After "Continue" the "Footprint" step in the header shows a tick and the area, and clicking it brings the outline back unchanged.
- Other towers already shaped show on the map in grey with a white edge, named "Other towers" in the legend under the map, so a second tower is drawn beside them, not on top.

## Why

The footprint is the outline of a tower on the ground; its floors stack on it ([glossary](../../domain-model.md#3-glossary), "Footprint").
It is drawn on the same map as the rest of the product, so it sits in its real place beside the site and the other towers.

## Known gaps

- Shortcut 110: a footprint is one outer ring; courtyards and light wells cannot be drawn ([shortcuts](../../shortcuts.md)).
- Shortcut 108: there is no way to import the outline from a CAD drawing ([shortcuts](../../shortcuts.md)).
