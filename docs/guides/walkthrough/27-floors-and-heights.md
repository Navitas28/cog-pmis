---
id: "27"
title: Floors and heights, then build
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that the floor at ground level and three floor heights are enough to build a tower, with a live preview before saving.

## Role

The admin or project manager from [step 26](26-draw-footprint.md), on the "Floors" step of the setup card.

## Actions

1. In "Floor at ground level", choose the floor that sits at ground (Floor 0 on the hand-test project).
   The note under it names the floors that go below ground, or says "No floors below ground".
2. Read the three heights, prefilled: "Ground floor height" 3.6 m, "Typical floor height" 3.0 m and "Below-ground floor height" 3.3 m.
3. Change one of them with the "-" and "+" buttons, the arrow keys or by typing, and watch the preview.
4. Click "Save and build".

## What you should see

- The tiles above the preview update with each answer: the floor count, "Height", "Depth" and "Built-up area".
- The 3D preview and the elevation drawing beside it follow each answer; the drawing highlights the floors the focused field sets.
- A wrong answer turns the field red, the footer says "Fix the answers marked in red" and "Save and build" is disabled; with good answers it says "Ready to build".
- After "Save and build" a message says "<tower name> is in the model", and the camera flies in from above to the new tower.

## Checks

- Every floor sits on the one below with no gap.
- The ground floor uses the ground height; the floors above it use the typical height, and the floors below it the below-ground height.
- Floors below the chosen ground floor are drawn below ground.

## Why

The shapes are stored once per tower and floor, with the source `generated`, and are built again from the same answers when "Edit model" is used ([step 34](34-edit-model.md)).
See [domain model 18.2](../../domain-model.md#182-3d-space) ("Shapes per node") and the "Node shape" entry in the [glossary](../../domain-model.md#3-glossary).
Floors stack in location tree order, which is why the order under "Locations" decides which floor sits on which.

## Known gaps

- Shortcut 107: a floor is the smallest shape; units and zones under a floor have no shape ([shortcuts](../../shortcuts.md)).
- Shortcut 108: no CAD or BIM import; every floor of a tower shares the same outline ([shortcuts](../../shortcuts.md)).
