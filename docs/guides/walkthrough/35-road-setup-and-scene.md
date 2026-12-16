---
id: "35"
title: Road setup and scene
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that a road's cross-section is set up in one card and that the road is drawn as a stack of pavement layers on the terrain.

## Role

The admin or a project manager of a road project with an alignment, signed in by phone as in [step 00](00-tester-setup.md).
For the "no alignment" check, a second road project without one.

## Actions

1. On the road project's "Overview", click "Open in 3D" on the road map (or "3D view" in the project menu).
2. If the model is not set up, the card "Build your model in 1 minute" opens by itself; otherwise click "Edit model".
3. Under "Widths", set "Carriageway per side", "Median" (0 for an undivided road) and "Shoulder per side".
4. Under "Layers, top down", untick a layer or change a thickness in mm.
5. Switch the drawing between "True scale" and "Exaggerated".
6. Click "Save and build".
7. Open the 3D view of the road project without an alignment.

## What you should see

Run by script, not yet by hand (17 December 2026); report any difference.

- On a road with a cross-section, "Edit model" opens the card titled "Cross-section of <alignment name>, <length>, the same all along", with the saved widths and thicknesses.
- The tiles read "Full width", "Pavement depth" and "Carriageway total", and the drawing switches between "True scale" and "Exaggerated" ("Depth x5").
- After "Save and build", a message says "Cross-section saved" and the scene is drawn again.
- On a road without an alignment, the card says "No alignment line yet: the model is drawn along it once it is imported." with the link "Import the alignment on the project map".

## Checks

- The section drawing ("Section, looking along the chainage") and the tiles "Full width", "Pavement depth" and "Carriageway total" follow each answer.
- After saving, a message says "Cross-section saved" and the road is drawn as a stack of layers (Subgrade, GSB, WMM, DBM, BC) on the terrain, each coloured where it is laid, per side (LHS and RHS).
- A 40 mm course can be seen on a long road, because heights are exaggerated.
- On the road without an alignment the card says "No alignment line yet: the model is drawn along it once it is imported." with the link "Import the alignment on the project map".
- The seeded demo road (SH-17 Widening) matches `docs/demo-script.md` section 6a ([demo script](../../demo-script.md)).

## Why

A road has one cross-section template per alignment, swept along it ([glossary](../../domain-model.md#3-glossary), "Cross-section template").
Each ribbon is coloured by its own coverage, so how far each layer has reached shows at a glance ([domain model 18.2](../../domain-model.md#182-3d-space), "Roads").
The median is drawn as a neutral strip and carries no progress ([3D space plan, decisions](../../plans/3d-space-phase-a.md#decisions-taken-during-the-build)).

## Known gaps

- Shortcut 103: one cross-section per road, the same along its whole length ([shortcuts](../../shortcuts.md)).
- Shortcut 104: culverts, bridges and junctions are not drawn ([shortcuts](../../shortcuts.md)).
- Shortcut 109: the 3D space is flat, so a very long road drifts slightly from its map position ([shortcuts](../../shortcuts.md)).
- Shortcut 111: very sharp bends can narrow or fold the ribbons ([shortcuts](../../shortcuts.md)).
- Open polish from the build: in "Progress" mode the legend shows the violet progress scale while the layers draw in their own colours ([finish plan](../../plans/3d-space-phase-a-finish.md), end).
- Backlog Phase H3 deepens the road corridor ([backlog](../../backlog-shortcuts.md#h3-road-corridor-depth)).
