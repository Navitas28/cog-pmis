# Guides for testers

These guides walk an internal tester through the product, step by step, and say what to check at each step.
They are for internal testers only, never for customers.
They show in the product's Help module only to users of a test company, a company marked as one from the command line ([ADR 0028](../adr/0028-test-companies.md)).
Each walkthrough step is one file, and its id is the key that checklist progress is stored under ([ADR 0029](../adr/0029-help-guides.md)).

## How to start

Start with [step 00](walkthrough/00-tester-setup.md): it makes your own test company with an admin, a project manager and a site engineer (`make tester-setup CODE=<code>`), and signs you in as each of them.
Every later step says which of those people does it.
Testers see each role exactly as a customer would: there is no tester role, so half of what you check is what a role may not do.

Each step has the same sections: Goal, Role, Actions, What you should see, Checks, Why and Known gaps.
"Why" says why the product works this way, so you can tell a design choice from a bug.
"Known gaps" lists deliberate shortcuts you will hit; they are not bugs.

## Reading order

### Walkthrough (steps 00 to 16)

One test company, one building project from empty to billed, then a road project.
Run the steps in order: each starts from where the one before it ended.

| Step | Title |
|---|---|
| 00 | [Tester setup and phone sign-in](walkthrough/00-tester-setup.md) |
| 01 | [Director first look at an empty company](walkthrough/01-empty-company.md) |
| 03 | [Create a building project](walkthrough/03-create-building-project.md) |
| 04 | [Location tree and Duplicate floors](walkthrough/04-locations.md) |
| 05 | [BOQ Excel import wizard](walkthrough/05-boq-import.md) |
| 06 | [Assign quantities to locations](walkthrough/06-assign-quantities.md) |
| 06b | [BOQ item categories and stage lists](walkthrough/06b-categories-and-stages.md) |
| 07 | [Schedule import and baseline](walkthrough/07-schedule-import.md) |
| 08 | [Record progress](walkthrough/08-progress.md) |
| 09 | [API key and a camera observation](walkthrough/09-api-key-and-observation.md) |
| 10 | [People and BOQ approval](walkthrough/10-people-and-boq-approval.md) |
| 11 | [Measurement book](walkthrough/11-measurement-book.md) |
| 12 | [Running bill](walkthrough/12-running-bill.md) |
| 13 | [Variation after confirmation](walkthrough/13-variation-after-confirmation.md) |
| 14 | [Monthly period - targets, review, close and reports](walkthrough/14-monthly-period.md) |
| 15 | [Comments, mentions, tasks and notifications](walkthrough/15-comments-tasks-notifications.md) |
| 16 | [Road project - chainage, layers, sides and the map](walkthrough/16-road-project.md) |

There is no step 02.

### Project import (steps 17 to 24)

A project made from a customer's schedule file, its data gaps, and a revert.
Run this track on its own fresh company, made in step 17 with `make test-company`, so the counts in its steps hold.
Steps 18 to 23 use the invented files of an invented project, "Tamarind Grove": its MS Project programme `tamarind-grove-programme.xml` and its contract BOQ `tamarind-grove-contract-boq.xlsx`, with the Primavera P6 schedule `neelvana-residency-p6.xer` (all under "Sample files" on each step).

| Step | Title |
|---|---|
| 17 | [Fresh company and a project manager](walkthrough/17-fresh-company-and-project-manager.md) |
| 18 | [New project from a schedule file](walkthrough/18-new-project-from-a-schedule-file.md) |
| 19 | [Project setup card and data gaps](walkthrough/19-project-setup-and-data-gaps.md) |
| 20 | [BOQ Excel import with pairing](walkthrough/20-boq-import-with-pairing.md) |
| 21 | [Allocation links pending work](walkthrough/21-allocation-links-pending-work.md) |
| 22 | [Schedule re-import and other formats](walkthrough/22-schedule-reimport-and-other-formats.md) |
| 23 | [Schedule converter down](walkthrough/23-schedule-converter-down.md) |
| 24 | [Clear the gaps, then revert](walkthrough/24-clear-the-gaps-then-revert.md) |

### 3D space (steps 25 to 37)

The 3D view of a building and of a road.
Steps 25 to 34 and 37 need a building project with locations, BOQ, schedule and progress, such as the one from the walkthrough; steps 35 and 36 need a road project with an alignment, such as the one from step 16.

| Step | Title |
|---|---|
| 25 | [Open the 3D view and the setup card](walkthrough/25-open-3d-view.md) |
| 26 | [Draw the footprint](walkthrough/26-draw-footprint.md) |
| 27 | [Floors and heights, then build](walkthrough/27-floors-and-heights.md) |
| 28 | [Read the scene](walkthrough/28-read-the-scene.md) |
| 29 | [The floor panel](walkthrough/29-floor-panel.md) |
| 30 | [Act from the panel](walkthrough/30-act-from-panel.md) |
| 31 | [Colour modes](walkthrough/31-colour-modes.md) |
| 32 | [Time slider and replay](walkthrough/32-time-slider.md) |
| 33 | [Table, full screen and shareable link](walkthrough/33-table-full-screen-link.md) |
| 34 | [Edit the model](walkthrough/34-edit-model.md) |
| 35 | [Road setup and scene](walkthrough/35-road-setup-and-scene.md) |
| 36 | [Road tools](walkthrough/36-road-tools.md) |
| 37 | [Roles and tablet width](walkthrough/37-roles-and-tablet.md) |

## Role guides

What each role does, sees and may not do, with the checks that prove it:

- [Director](director.md) - the company admin; the role shows as "Admin".
- [Project manager](project-manager.md).
- [Site engineer](site-engineer.md) - also called the supervisor on many sites.

## Known gaps

[Known gaps](known-gaps.md) lists every deliberate shortcut the steps name, grouped by area, with the steps where you meet it.

## Reporting a problem

For now, tell the product owner directly, with:

- the step id (for example `05`) and the action number,
- the role you were signed in as,
- what you saw, and what the step says you should see,
- a screenshot.

Check [known gaps](known-gaps.md) first: a gap behaving as described there is not a problem.
A screen text that differs from the guide is worth reporting too; the guide or the screen is wrong.
