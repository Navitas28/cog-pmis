---
id: "36"
title: Road tools
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that the road tools show what is laid under the surface, the layer stack at a chainage, and the road in its landscape.

## Role

The admin or project manager from [step 35](35-road-setup-and-scene.md), on a road with a cross-section and some recorded progress.
The seeded demo road (SH-17 Widening, `pm@navkar.demo`) has the correction described below.

## Actions

1. Click "Peel" (or press E), then again.
2. In the layer chips under the road tools, click "BC" to hide it and again to show it; Alt-click a chip to show that layer alone.
3. Click "Section" (or press S); step along with the arrows on the card or drag its chainage ruler; close it with Esc or its cross.
4. Click "Fly along" (or press G); stop it with Esc or the button.
5. Click the terrain button ("Terrain"), then the satellite button ("Satellite").
6. On the seeded demo, follow the subgrade correction near 20+310 to 20+610 as written in `docs/demo-script.md` section 6a ([demo script](../../demo-script.md)).

## What you should see

Run by script, not yet by hand (17 December 2026); report any difference.

- "Peel" lifts the layers apart; clicking it again puts them back.
- A chip hides and shows its layer; an Alt-click leaves that layer alone, and its chip is then greyed out with the hint "<layer> is the only layer shown". Click the other chips to show them again.
- "Section" opens the card "Section at <chainage>" with "As of <date>", the layer stack drawn to scale, and per layer its thickness in mm with a status for LHS and RHS; Esc or the cross closes it.
- "Fly along" reads "Flying" and shows a chainage bar with "Stop"; Esc or "Stop" ends it.
- The terrain and satellite buttons change the ground under the road.

## Checks

- "Peel" lifts the layers apart, so what is laid under the top course shows.
- The last layer shown cannot be hidden.
- The section card, "Section at <chainage>", draws the layer stack to scale, with each layer's status "Done", "Behind plan" or "Not started" for LHS and RHS at the slider's date.
- The section opens where there is something to see: within the selected stretch, else at the first stretch behind plan, else along the road.
- "Fly along" reads "Flying" while the camera flies down the road.
- "Terrain" switches between the real terrain and flat ground; "Satellite" lays the satellite image on the terrain.
- On the seeded demo, the correction stretch is empty on subgrade last month ("Behind plan" in the section) and relaid today ("Done").

## Why

What is under the surface is the costly part and is normally hidden once it is covered ([domain model 18.2](../../domain-model.md#182-3d-space), "Roads").
A failed test takes work back off the record with a new progress entry, never by deleting one, so the replay shows the rework.
The keys E, S and G work only on a road; "?" lists them ("Peel the layers", "Section cut", "Fly along").

## Known gaps

- Shortcut 103: one cross-section along the whole road ([shortcuts](../../shortcuts.md)).
- Shortcut 104: no structures in the section or the scene ([shortcuts](../../shortcuts.md)).
- Shortcut 111: on very sharp bends the peeled layers can look busy or folded (the U-turn near 2+000 on the seeded road) ([shortcuts](../../shortcuts.md)).
