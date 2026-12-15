---
id: "25"
title: Open the 3D view and the setup card
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that the 3D view opens from every entry point and that a building with no shapes yet starts the setup card by itself.

## Role

The test company's admin or a project manager of the project, signed in by phone as in [step 00](00-tester-setup.md).
Building the model needs a role that may edit locations; a site engineer sees the view but not the setup ([step 37](37-roles-and-tablet.md)).

Before you start:

- Use Chrome on a laptop with a graphics chip.
  The 3D view draws with the graphics chip, and a laptop without one is slow or blank.
- Be online: the map, terrain and satellite images come from the internet.
- Use a building project whose tower and floors exist under "Locations", with BOQ items allocated to the floors and a schedule linked to them, but no 3D shapes yet.
  The walkthrough from [step 03](03-create-building-project.md) to [step 08](08-progress.md) on the same company makes one.
  The hand test ran on "Cognecto Heights": one tower with Floor 0 to Floor 9.
- Press "?" on the 3D view at any time for the list of keyboard shortcuts.

## Actions

1. Open the project and click "3D view" in the project menu.
2. Go back to the project's "Overview" and find the "Floors by tower" card.
   Note its "Open in 3D" button at the top right, and that each tower name under its stack is a link too.
3. Click "Open in 3D" on the card, then go back and click the tower name.
4. On a road project with an alignment, note "Open in 3D" on the road map of the overview (used again in [step 35](35-road-setup-and-scene.md)).

## What you should see

- Every entry point opens the same page, at `/projects/<project>/space`.
  The tower name opens it with that tower selected.
- On a building with no shapes the card "Build your model in 1 minute" opens by itself, with the steps "Tower", "Footprint" and "Floors" at the top.
- With one tower the card skips "Which tower?" and opens on the footprint step: a map on the left and "Outline of <tower name>" on the right.
- With several towers it opens on "Which tower?", each tower marked "Not shaped yet" or "Shaped".
- Closing the card with the cross ("Close setup") shows "The 3D model is not set up yet" with a "Build the 3D model" button that opens it again.

## Checks

- A project of another company is never listed and never opens: each company sees only its own projects.
- A tower with no floors under "Locations" says so on the floors step and links back to "Locations".
- A project with no tower at all shows "No towers yet" with "Go to Locations".

## Why

The 3D view is a view of the location tree, not a second source of truth, so it needs the tower and its floors to exist first ([domain model 18.2](../../domain-model.md#182-3d-space), [ADR 0027](../../adr/0027-3d-space.md)).
Shapes come from a few setup questions, never from a drawing file, which is why the setup card is the first thing a new project shows.
The 3D code loads only when this page opens, so the first load can take a few seconds; the other screens stay fast.

## Known gaps

- Shortcut 108: shapes come only from the setup questions; no CAD drawing or BIM model can be imported (backlog Phase H) ([shortcuts](../../shortcuts.md), [backlog](../../backlog-shortcuts.md#phase-h---3d-space-beyond-the-questions)).
