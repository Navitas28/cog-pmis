---
id: "37"
title: Roles and tablet width
track: 3d-space
routes:
  - /projects/$projectId/space
---

## Goal

Prove that the 3D view shows each role only what it may see elsewhere, and stays usable at tablet width.

## Role

A site engineer of the building project from [step 25](25-open-3d-view.md) to [step 34](34-edit-model.md), signed in by phone as in [step 00](00-tester-setup.md).
For the "Not available for your role" check, a user with a role made under "Company settings" > "Roles" that may view progress but not the schedule.
Make the role on screen as the admin, then the user from the command line with `make user ROLE=<role key> COMPANY=<code> NAME="<name>" EMAIL=<email> PHONE=<phone> PROJECTS="<project code>"` ([step 00](00-tester-setup.md)).

## Actions

1. As the site engineer, open "3D view" on the building project and select a floor.
2. Open each tab of the panel.
3. Try "Record progress" on the floor.
4. As the user with the custom role, select the same floor and open "Schedule".
5. Make the browser window about 1024 px wide (or use the browser's device toolbar), select a floor and use the slider, the colour switch and the tools.

## What you should see

Not yet hand-tested; report any difference.

## Checks

- The site engineer has no "Edit model" button; on a project not set up yet they see "The 3D model is not set up yet" with "Someone who can edit locations builds it in a minute from this page."
- The site engineer sees no money: the "Reported" tile says "weighted by value" instead of amounts, and "BOQ" says "Amounts are hidden for your role."
- "Record progress" works for the site engineer.
- For the custom role the "Schedule" tab shows "Not available for your role", not an error and not zero work.
- At tablet width the panel, the slider, the colour switch and the tools stay usable without overlap.

## Why

The panel shows only what the role sees on the other screens, so a hidden section says so rather than looking empty ([3D space plan, decisions](../../plans/3d-space-phase-a.md#decisions-taken-during-the-build)).
The built-in site engineer may view the BOQ and the schedule but not money, which is why its tabs show rows and only the amounts are hidden.
Building or editing the model changes the locations, so it needs a role that may edit them.

## Known gaps

- None known for this step.
