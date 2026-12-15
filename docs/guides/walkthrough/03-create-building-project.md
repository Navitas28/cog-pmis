---
id: "03"
title: Create a building project
track: walkthrough
routes:
  - /projects/new
  - /projects/$projectId
---

## Goal

A new, empty building project exists with its customer, and the people who work on it can open it.

## Role

The admin from [step 00](00-tester-setup.md), or the project manager; both may create projects.
The site engineer may not.

## Actions

1. On the "Portfolio", click "New project".
2. Under "1. Project type", click the "Building" card.
   Read its three points; the "Road" card beside it lists what a road project does instead.
3. Under "2. Details", leave "Start empty" chosen.
   "Create from a schedule file" is the other path, covered by the project import track ([step 17](17-fresh-company-and-project-manager.md) to [step 24](24-clear-the-gaps-then-revert.md)).
4. Fill in "Project name" and "Project code" (a short unique code, for example `TST-01`).
5. Under "Customer", choose "+ Add new customer" and type a name in "New customer name".
6. Optionally fill in "City", "Start date" and "Finish date".
7. Click "Create project".
8. Sign in as the admin, open "Company settings" > "Users" and click the number in the "Projects" column of the project manager.
   Tick the new project and click "Save".
   Do the same for the site engineer.

## What you should see

- The message "Project created. Next, set up its locations." and the project's "Locations" screen, empty, with "No locations yet".
- The project in the sidebar's project switcher, and its menu: "Overview", "Locations", "3D view", "BOQ", "Variations", "Schedule", "Progress", "AI observations", "Measurement book", "Running bills", "Item position", "Cash forecast", "Period reviews" and "Project settings", with group headers "Plan", "Execution" and "Commercial".
  Clicking a group header closes or opens that group; the sidebar remembers it.
- "Overview" shows the project name as the title and the code, "Building" and "Customer:" with the customer's name under it.
- Back on the "Portfolio", the "Projects" tile reads 1 and the project has a card with the "No plan" status.
- After action 8, the "Users" list shows 1 in the "Projects" column of both people, and the message reads that the person "is on 1 project".

## Checks

- "Create project" with an empty name or code marks the field "Required".
- A second project with the same code is refused: `Project code "TST-01" is already used`.
- The new customer is listed under "Company settings" > "Parties" and is offered under "Customer" the next time you create a project.
- Sign in as the project manager and as the site engineer: each sees the project only after action 8.
  Before it, their Portfolio says "No projects yet".
- The site engineer has no "New project" button.
- If you skip the customer, the project carries a blocking gap: "1 contract has no customer", shown as "Setup incomplete" beside the project name; set the customer under "Project settings" to clear it.

## Why

- The type chosen first is the vertical: it decides the location types (site, building, tower, floor, unit, zone), how progress is recorded (by stage for buildings, by layer over a chainage range for roads) and the views (the floor stack and 3D for buildings, the map along the alignment for roads); it cannot be changed later ([domain model](../../domain-model.md), section 9).
- A building project starts with no locations; a road project made with a length starts with an alignment and "Package 1".
- Every project gets a main contract with its customer, so running bills have somewhere to go; a contract without a customer blocks billing until it is set ([ADR 0026](../../adr/0026-project-import-and-data-gaps.md)).
- The status is "No plan" until a schedule baseline exists ([domain model](../../domain-model.md), section 19).
- The person who creates a project is on it; the admin sees every project anyway, while project managers and site engineers see only the projects ticked for them ([ADR 0019](../../adr/0019-roles-and-field-visibility.md)).

## Known gaps

- Shortcut 76: a customer is added here or by Excel import only; its details cannot be edited on screen ([shortcuts](../../shortcuts.md)).
- Shortcut 90: an open data gap, such as a contract with no customer, never creates a task or a reminder ([shortcuts](../../shortcuts.md)).
