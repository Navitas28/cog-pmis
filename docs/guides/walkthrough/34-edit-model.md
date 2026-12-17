---
id: "34"
title: Edit the model
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that "Edit model" reopens the setup with the saved answers and rebuilds the tower without losing its progress.

## Role

The admin or project manager from [step 33](33-table-full-screen-link.md).
Roles that may not edit locations do not get the "Edit model" button.

## Actions

1. Select the tower (or one of its floors).
2. Click "Edit model", the pencil and ruler button at the top right (its name shows on hover).
3. Check the footprint step shows the saved outline, then click "Continue".
4. Change "Typical floor height" (for example from 3.0 m to 3.2 m).
5. Click "Save and build".
6. Open "Edit model" again and close it with the cross ("Close setup") without saving.

## What you should see

Run by script, not yet by hand (17 December 2026); report any difference.

- "Edit model" opens "Build your model in 1 minute" on the footprint step of the selected tower, with its saved outline drawn and "Closed outline" under "Area".
- After "Continue", "Typical floor height" and the other answers show the values last saved.
- After "Save and build", a message says "<tower name> is in the model", the tower is taller and its panel keeps the same "Reported" figure.
- Closing with the cross leaves the model as it was.

## Checks

- The setup opens on the selected tower with its saved outline and heights filled in; with nothing selected it opens on the only tower, or on "Which tower?" when there are several.
- After saving, the floors above the ground floor are taller and still sit on each other with no gap.
- The progress colours, labels and panel figures are the same as before.
- Closing without saving leaves the model as it was.

## Why

The shapes are rebuilt from the same answers each time, with the source `generated` ([domain model 18.2](../../domain-model.md#182-3d-space), "Shapes per node").
Shapes only place the floors; progress hangs off the location nodes, so rebuilding a shape never touches it.
A tower whose shape came from a CAD or BIM file cannot be reshaped from the questions ([3D space plan, decisions](../../plans/3d-space-phase-a.md#decisions-taken-during-the-build)); none can be imported yet.

## Known gaps

- Shortcut 108: shapes come only from the setup questions ([shortcuts](../../shortcuts.md)).
- Shortcut 110: the outline is a single ring, so a courtyard cannot be added while editing ([shortcuts](../../shortcuts.md)).
