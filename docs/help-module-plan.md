# Help module plan

Status: in progress on branch `help-module` (started 15 December 2026).
Decisions: test companies (ADR 0028), one file per walkthrough step served by the API (ADR 0029).

## Purpose and audience

- The audience is internal testers only, always.
  Customer users never see the guides, the Help menu or anything else in this plan.
- English only.
  The guides are not translated and do not go through the label helper; they name screens and menus as a building company sees them by default.
- The goal is that a tester who has never seen the product can run the full customer flow on a fresh company, know what they should see at each step, and report what is wrong, without a developer next to them.

## Phase 1 - Guides in the repository

Markdown in git under `docs/guides/`, reviewed like code and later rendered by the app (Phase 2).

### Files

- `docs/guides/walkthrough/<id>-<slug>.md` - the customer walkthrough on a fresh company, one file per step, started from `docs/guides/_template.md` (ADR 0029).
- `docs/guides/director.md`, `docs/guides/project-manager.md`, `docs/guides/site-engineer.md` - role guides: what each role does day to day, which screens it uses and what it may and may not do.
- `docs/guides/known-gaps.md` - the gaps a tester will hit, each with its shortcut number and a link to `docs/shortcuts.md`, so a known gap is not reported as a bug.

### Shape of a walkthrough step

Every step has the same parts, in this order:

- **Goal** - what the step proves, in one sentence.
- **Role** - who does it, and how to sign in as them.
- **Actions** - numbered clicks and entries, with the exact menu and button names.
- **What you should see** - the expected screen state after the actions.
- **Checks** - what to compare or verify (totals, statuses, who can and cannot do what).
- **Why** - a short note on why the product works this way, so a tester can tell a design choice from a bug.
- **Known gaps** - limits of this step, by shortcut number.

### Walkthrough steps

As tested on a fresh company.
Menu and button names match the screens in December 2026; check them again when the guide is written.

- **0 - Tester setup and phone sign-in.**
  A test company made with `make tester-setup CODE=<code>` or `npm run tenant:create -- --test` (Phase 3 replaces this), people added with `npm run user:create`, the tester's phone number on a user, "Send code" and the one-time code, and the admin fallback "Company admin? Use email and password".
- **1-2 - Director first look at an empty company.**
  The Portfolio home with no projects and its empty states, then Company settings and its sections (General, Users, Roles, Parties, Integrations, Approvals, Home screens, Progress stages) before any project exists.
- **3 - Create a building project.**
  "New project" on the Portfolio, Building chosen; what the vertical choice decides.
  "Create from a schedule file" is the other path, covered by the project import track (steps 17 to 24).
- **4 - Location tree and Duplicate floors.**
  Site > Building > Tower > Floor in Locations; "Duplicate" on a floor copies it N times.
- **5 - BOQ Excel import wizard.**
  BOQ, Excel menu, "Import BOQ items" with `docs/samples/sample-building-boq.xlsx`: column matching, the check of every row before saving, and the Import log with revert.
- **6 - Assign quantities to locations.**
  Allowed before the BOQ is approved; approval fixes the money (quantities and rates), not where the work is.
- **6b - BOQ item categories and stage lists.**
  The category column of the BOQ picks an item's stages; Company settings > Progress stages lists every category with its stages and weights.
- **7 - Schedule import.**
  "Import schedule" (Excel or MS Project XML), the import warnings, linking work, "Freeze baseline", and why delays, critical activities and slack show the way they do.
- **8 - Progress.**
  "Record progress" by stage or by quantity, with photos; progress is never overwritten, every update is a new entry.
- **9 - API key and a camera observation.**
  Company settings > Integrations, "Create key"; post one observation with it; the AI observations review queue; accept, or reject with a reason.
- **10 - People and BOQ approval.**
  Company settings > Users, "Add user" with a role; "Submit for approval" on the BOQ; someone else approves, because nobody approves their own submission.
- **11 - Measurement book.**
  A measurement with Nos, Entry (dimensions or a quantity) and deduction rows (negative Nos); "Submit for checking"; why it counts as measured only once someone else approves it.
- **12 - Running bill.**
  Payment terms, "New bill" and its claims, approval, "Record certification" with a short reason, "Record receipt".
- **13 - Variation after confirmation.**
  Editing a confirmed quantity offers "Raise variation"; original and current quantity after approval.
- **14 - Monthly period.**
  Targets, the review of items behind target with reasons and recovery actions, closing the period, and the customer and internal reports.
- **15 - Comments, mentions, tasks and notifications.**
  A comment with an @ mention, "Make task", the bell, and the email in Mailpit (http://localhost:8035 locally).
- **16 - Road project.**
  Chainage, "Split by length", layers, sides, progress over a chainage range and the map.

### Project import track

A second path to a working project: start from a schedule file instead of building the locations, BOQ and schedule by hand (steps 3 to 7).
Run it on its own fresh company, so the counts below hold.
As hand-tested on 14 December 2026 on a fresh company with an admin and a project manager; the counts are for `docs/samples/project.mpp` and the contract file `docs/samples/Mantri Flora - Finalised - JMC - 18.05.06.xls`.
Both are a real customer's files and gitignored: a guide may name them but never quotes their contents.
In git and safe to quote: `e2e/fixtures/tower-block-schedule.xml` and `services/schedule-converter/src/test/resources/p6/p6-sample.xer`.
Facts and rules live in ADR 0025 and ADR 0026, `docs/domain-model.md` section 20 (20.2 imports and revert, 20.5 data gaps) and `docs/demo-script.md` sections 2a, 3a, "BOQ import with pairing" and "Allocation and pending linked work"; the guide links to them and does not copy them.
Read the final screen texts from the code or the screens when the guide is written; several changed during the hand test.

- **17 - Fresh company and a project manager.**
  A test company made with `npm run tenant:create -- --test` (or `make test-company`), phone sign-in, the empty Portfolio.
  Company settings > Users, "Add user" with the Project manager role.
  Project access is given on the Users page (the number in the Projects column), not in project settings.
  Check: the project manager sees only the projects they belong to.
- **18 - New project from a schedule file.**
  "New project", Building, "Create from a schedule file" with `project.mpp`.
  What you should see: tiles 22 locations, 59 draft BOQ items, 166 activities with 126 links, 21 issues (14 range, 3 repeated names, 2 possible typos, 1 several locations, 1 merged names).
  Outline levels: 1 Activity only, 2 BOQ group, 3 BOQ item, 4 Location (22 of 92 lines name no known location), 5 Sub-item.
  Why: a schedule is a tree and a line's level is its indent depth.
  "Stands for" tells the import what each level makes (location, BOQ group, BOQ item, sub-item or activity only).
  Every line is still imported as an activity.
  "(suggested)" is a guess the person confirms, and the pencil changes one branch only.
  Nothing is created until "Create project".
- **19 - Project setup card and data gaps.**
  After "Create project": the Project setup card with blocking gaps (46 no rate, 46 no quantity, 46 no unit, a contract with no customer), warnings (123 activities waiting for work, no holidays, 20 locations with no allocations) and the checks passed.
  The "Setup incomplete" pill beside the project name scrolls to the card; the Portfolio shows the badge and a Needs attention line, for the project manager too.
  Banners on BOQ, Running bills, Cash forecast, Schedule and Progress; "Submit for approval" and "New bill" disabled with their reason.
  The fix links open filtered lists (`?missing=rate`, `?linked=pending`, `?allocations=none`); set the customer from the card.
  Why 46 and not 59 items: only leaf items need rate, quantity and unit, while groups and items with sub-items roll up.
  Why 20 and not 22 locations: the site and the building were added to complete the tree.
  Why 123 and not 166 activities: the 43 summaries never link to work, so the banner count differs from the Activities tile.
  Why the projected finish is later than the file's: a schedule that started before today is projected from today until progress is recorded (ADR 0014).
  Why a row looks blank under Rate: that is the empty Rate cell; the "₹0" beside it is the calculated Amount.
- **20 - BOQ Excel import with pairing.**
  BOQ, Excel menu, "Import BOQ items" with the contract file, its BOQ sheet picked by hand.
  What you should see: 21 pairs proposed and 33 rows tied; afterwards the gaps read 35 no rate, 51 no quantity, 35 no unit, and 88% of the value is placed.
  Why ties are never guessed: repeated names and near-equal matches need a hand choice, and an unpaired draft stays beside the contract item (example: "General Excavation" tied, so 1.1.1 stayed a draft and EXV-001 came in as a new item).
  Why more items lack a quantity than before: the contract file has rate-only rows that come in as new items.
- **21 - Allocation links pending work.**
  An item with no quantity shows "Add a quantity first" in its Assigned cell; give 1.1.1.1 a quantity, then spread it over every Tower.
  What you should see: 5 activities link themselves and the banner goes from 123 to 118.
  Why allocation needs a quantity: ADR 0026 "Pending linked work", domain model 20.5.
  Why spreading over every Floor links nothing here: in `project.mpp` towers and floors sit side by side under the building, not floors inside towers, and the activities name a Tower.
- **22 - Schedule re-import and other formats.**
  Schedule, "Import schedule" with `project.mpp` again: 166 "No change" and "Nothing to import".
  The P6 `.xer` sample into an empty project: Activity IDs, Unique IDs, WBS summaries, activity codes ("Tower: B"), lags ("A1010SS+2d"), 3 pending BOQ warnings and the calendar choice.
  Why "3 days late" on work not started (A1020): the file's own dates break its links (A1010 starts before its predecessor A1000 finishes), so the schedule pushes it.
  Why the calendar notice matters: ticking "Use the file's calendar for this project" replaces the project calendar, holidays included.
- **23 - Schedule converter down.**
  With `docker compose stop schedule-converter`, an `.mpp` file retries for about 5 minutes, then shows "The schedule converter is not running" with "Choose another file".
  An `.xml` file still works (`tower-block-schedule.xml`: 6 locations, 5 draft items, 13 activities, 1 warning).
  Start the converter again afterwards.
- **24 - Clear the gaps, then revert.**
  Fix every blocking gap on the small project: the gaps clear and "New bill" is enabled.
  "Revert" on a whole-project import (listed on the New project page): refused with the reason when records it created were edited since; on an untouched import the project is archived.
  What you should see after a revert: the project is hidden from lists, counts and the map, a direct link shows it archived and read only, and its code stays reserved.
  Where the logs are: BOQ > Excel > Import log, and Settings > Imports > Import log.
  Known gaps: shortcuts 83, 86 (P6 WBS keys and calendar-day durations), 90 to 100 (91 concrete pairing), backlog Phase G.

### 3D project space track

The 3D view of a project: every tower, floor and road layer drawn in place and coloured by the same progress, BOQ, schedule and AI figures as the other screens.
Shapes come from the location tree and a few setup questions, never from CAD (shortcut 108).
Run the building steps on a company with a building project whose tower and floors exist under Locations, BOQ items allocated to the floors and a schedule linked to them, but no 3D shapes yet; the road steps need a road project with an alignment.
Steps 25 to 33 were hand-tested on 15 December 2026 on such a company ("Cognecto Heights": one tower, Floor 0 to Floor 9); steps 34 to 37 follow `docs/demo-script.md` section 6a and are not yet hand-tested.
Facts and rules live in ADR 0027, `docs/domain-model.md` section 18.2 and its glossary, `docs/plans/3d-space-phase-a.md` ("Decisions taken during the build") and `docs/demo-script.md` section 6a; the guide links to them and does not copy them.
Read the final screen texts from the code or the screens when the guide is written.
Use Chrome on a laptop with a graphics chip; terrain and satellite need internet.
"?" on the 3D view lists every keyboard shortcut.

- **25 - Open the 3D view and the setup card.**
  "3D view" in the project menu (also "Open in 3D" on the overview's "Floors by tower" card, a tower name in that card, and "Open in 3D" on the road map).
  What you should see on a building with no shapes: the card "Build your model in 1 minute" opens by itself; with one tower it skips "Which tower?" and opens on the footprint step.
  Check: a project of another company is never listed (each company sees only its own projects).
- **26 - Draw the footprint.**
  The map opens framed on the project's site boundary; without one it opens on the whole country, so zoom in to building scale first.
  "Satellite" helps trace the roof.
  Click each corner, then the first corner again (or double-click) to close; drag a corner to adjust, drag a midpoint to add one; Backspace undoes.
  What you should see: Area in m², Perimeter in m and the corner count; "Continue" is enabled only once the outline is closed.
- **27 - Floors and heights, then build.**
  Choose the floor at ground level and the ground, typical and below-ground floor heights (prefilled 3.6 m, 3.0 m and 3.3 m); the 3D preview and the elevation drawing follow each answer.
  "Save and build": the camera flies in to the new tower.
  Checks: every floor sits on the one below with no gap, and the ground floor uses the ground height.
  Why: the shapes are stored once per tower and floor (source `generated`) and rebuilt from the same answers by "Edit model".
- **28 - Read the scene.**
  Each floor is coloured by progress weighted by value, with a pill label per tower and floor; the legend under the colour switch says what each colour means, and an amber dot marks a floor more than the company's delayed threshold behind plan (5 points unless changed).
  Camera: "3D Iso", "Top Plan", "South", "East" (keys 1 to 4); drag to orbit, scroll to zoom.
  "Explode" (key E) pulls the floors apart; double-click a tower or floor to show it alone; Esc steps back.
  Why some floor labels are missing: labels never overlap, so a lower-priority one hides; floors behind plan or with work done win; zoom in or explode to see the rest.
  Why a tower's percentage can jump when one floor moves: the tower is weighted by value, so a floor holding most of the tower's BOQ value moves it most (on Cognecto Heights, one floor at 50% holding 57% of the value took the tower from 2% to 31%).
- **29 - The floor panel.**
  Click a floor: after a short pause (so a double-click can isolate instead) the floor glows, the breadcrumb shows its place in the tree and the panel slides in.
  Tiles: "Reported" (value done of the value of the work), "Planned" by today, "Variance" in points and "AI estimate".
  Tabs: "BOQ" (allocated items with counts), "Schedule" (linked activities, dates and delay), "Photon" (AI observations), "Tasks".
  Check: the panel's figures match the BOQ, Schedule and Progress screens filtered to that floor.
- **30 - Act from the panel.**
  "Record progress" opens the usual drawer with the floor filled in; after saving, the floor's colour and the panel's figures change in place, and each saved row is a new progress entry with source `manual`.
  "Comment" opens a thread on the floor (the address gains `thread=`); "Task" (or "Make task" on a comment) creates a task on the floor, linked to the comment it came from.
  Check: the entry, the comment and the task show on the Progress page, the floor's comments and the Tasks page.
- **31 - Colour modes.**
  "Progress", "Variance" (ahead green, on plan lavender, behind amber), "Schedule" (not started, on track, delayed, done) and "AI vs reported" (floors without an observation show "No AI estimate").
  Check: the legend changes with the mode and the colours follow it.
- **32 - Time slider and replay.**
  Drag the slider or press play (Space); the arrow keys step a month; "Achieved", "Planned" and "Gap" beside the slider follow it.
  Past today the slider is hatched and says "Plan only": the plan moves on, work done stays as of today.
  Check: work recorded today appears only once the slider reaches today.
- **33 - Table, full screen and shareable link.**
  Table (key T) lists every location with reported, planned, variance and AI as of the slider's date; full screen (key F) hides the menu; each Esc steps back one level.
  Copy the address and open it in another tab or profile: it opens on the same floor, colour mode, date, camera view and explode.
  Why "mode" or "view" may be missing from the address: the defaults ("Progress", "3D Iso", today) are left out to keep links short.
  Check: browser Back steps through modes, views and selections, but slider drags do not fill the history.
- **34 - Edit the model.**
  "Edit model" (the pencil and ruler button) opens the same setup steps with the saved outline and heights filled in; change the typical height and "Save and build".
  Check: the floors' stored heights change, and progress colours stay.
- **35 - Road setup and scene.**
  On a road with an alignment, "Edit model" opens the cross-section editor: carriageway, median and shoulder per side and each layer's thickness, drawn live ("True scale" or "Exaggerated").
  A road with no alignment says so and links to the project map.
  The scene: the pavement as a stack of layers (subgrade, GSB, WMM, DBM, BC) on the terrain, each coloured where it is laid, per side; heights are exaggerated so a 40 mm course shows on a long road.
- **36 - Road tools.**
  "Peel" (key E) lifts the layers apart; layer chips hide a layer, Alt-click shows one alone; "Section" (key S) opens a cut drawn to scale with each layer "Done", "Behind plan" or "Not started", LHS and RHS; "Fly along" (key G) flies down the road, Esc stops it; the terrain and satellite buttons change the ground.
  On the seeded demo, a subgrade correction near 20+310 to 20+610 shows the stretch empty last month and relaid today (`docs/demo-script.md` section 6a).
- **37 - Roles and tablet width.**
  Sign in as a site engineer: tabs and figures a role may not see (money, schedule) show "Not available for your role", not an error.
  At tablet width (about 1024 px) the panel, the slider and the tools stay usable without overlap.
- Known gaps: shortcuts 103 to 111 (one cross-section per road, no structures, AI estimate not replayed by date, no documents tab, no zones under a floor, no CAD or BIM import, flat frame, no courtyards, sharp road bends), backlog Phase H.
  Open polish from the build: the panel's "Planned by today" does not follow the slider; the road legend in Progress mode; busy amber outlines; floor labels hidden in exploded view (`docs/plans/3d-space-phase-a-finish.md`, end).

### Not wanted

- One end-to-end test per guide step.
  The e2e suite already covers the flows; the guides are for people.
- A CLAUDE.md rule tying guides to flows.
  Guides are kept current when a tester finds them wrong, not by a rule on every change.

## Phase 2 - Help module in the app

- **Tester-only visibility.**
  Only testers see Help; customer users never do, and the API refuses guide and checklist requests from anyone else.
  Testers are the users of a company marked as a test company (ADR 0028).
- **Sidebar Help with search** across all guides.
- **Contextual `?` on each page**, opening the guide section for that page.
  The mapping from routes to guide sections lives in one place, so a renamed section breaks in one file.
- **Sample files downloadable** from the guide that uses them (`docs/samples`).
  Never the real customer files (`project.mpp`, the Mantri Flora contract file); they stay gitignored and out of the app.
- **Test checklist**: the walkthrough steps as a checklist with progress per tester, stored per company (tenant-scoped like every other table), and a test-lead view of every tester's progress.
- **Content serving.**
  The API serves the guides from `docs/guides/` behind the test-company guard (ADR 0029).

## Phase 3 - Self-serve instead of developer-only steps

- **Company onboarding in the app** for a platform admin, sharing its logic with `npm run tenant:create` (`apps/api/src/db/create-tenant.ts`), so both paths make the same company.
  The platform admin is not a tenant role; it needs its own ADR, and every action it takes is audited.
- **"Send a test observation"** in Company settings > Integrations, through the same ingest path as the public API: the `observationInput` contract, with `capturedAt` required.
  Demo companies already have `POST projects/:projectId/observations/sample` ("Simulate Photon"); this one works in any company a tester uses.
- **"Report a problem"** from any page: the route, the guide step, the tester's role, a text and a screenshot (stored through object storage).
  Reports are kept in the app with an open or fixed status; nothing is sent outside the product.

## Open questions

Settled on 15 December 2026:

- Tester visibility: a test company mark, not a person flag or a role permission (ADR 0028).
- Content serving: served from the API, one file per step (ADR 0029).

Still open:

- Platform admin design: how it signs in, what it may do, and how it is kept apart from tenant roles (Phase 3).
  Not part of the first round; `npm run tenant:create` and the Makefile stay the way companies are made.
- Where problem reports go: proposed in-app only (Phase 3).
