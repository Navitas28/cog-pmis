# Help module plan

Status: planned, not started.
Written down now so the decisions are not lost; other work comes first (`roadmap.md`, `backlog-shortcuts.md`).

## Purpose and audience

- The audience is internal testers only, always.
  Customer users never see the guides, the Help menu or anything else in this plan.
- English only.
  The guides are not translated and do not go through the label helper; they name screens and menus as a building company sees them by default.
- The goal is that a tester who has never seen the product can run the full customer flow on a fresh company, know what they should see at each step, and report what is wrong, without a developer next to them.

## Phase 1 - Guides in the repository

Markdown in git under `docs/guides/`, reviewed like code and later rendered by the app (Phase 2).

### Files

- `docs/guides/walkthrough.md` - the customer walkthrough on a fresh company, one section per step.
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
  A company made with `npm run tenant:create` (Phase 3 replaces this), the tester's phone number on a user, "Send code" and the one-time code, and the admin fallback "Company admin? Use email and password".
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
  A company made with `npm run tenant:create`, phone sign-in, the empty Portfolio.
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

### Not wanted

- One end-to-end test per guide step.
  The e2e suite already covers the flows; the guides are for people.
- A CLAUDE.md rule tying guides to flows.
  Guides are kept current when a tester finds them wrong, not by a rule on every change.

## Phase 2 - Help module in the app

- **Tester-only visibility.**
  Only testers see Help; customer users never do, and the API refuses guide and checklist requests from anyone else.
  Decide between an identity flag (a person is a tester in every company) and a permission on a role (tenant data, ADR 0019), and record it in an ADR.
- **Sidebar Help with search** across all guides.
- **Contextual `?` on each page**, opening the guide section for that page.
  The mapping from routes to guide sections lives in one place, so a renamed section breaks in one file.
- **Sample files downloadable** from the guide that uses them (`docs/samples`).
  Never the real customer files (`project.mpp`, the Mantri Flora contract file); they stay gitignored and out of the app.
- **Test checklist**: the walkthrough steps as a checklist with progress per tester, stored per company (tenant-scoped like every other table), and a test-lead view of every tester's progress.
- **Open choice: content serving.**
  Bundle the Markdown into the web build (simple, versioned with the screens) or serve it from the API (can be restricted to testers on the server, updated without a web build).

## Phase 3 - Self-serve instead of developer-only steps

- **Company onboarding in the app** for a platform admin, sharing its logic with `npm run tenant:create` (`apps/api/src/db/create-tenant.ts`), so both paths make the same company.
  The platform admin is not a tenant role; it needs its own ADR, and every action it takes is audited.
- **"Send a test observation"** in Company settings > Integrations, through the same ingest path as the public API: the `observationInput` contract, with `capturedAt` required.
  Demo companies already have `POST projects/:projectId/observations/sample` ("Simulate Photon"); this one works in any company a tester uses.
- **"Report a problem"** from any page: the route, the guide step, the tester's role, a text and a screenshot (stored through object storage).
  Reports are kept in the app with an open or fixed status; nothing is sent outside the product.

## Open questions

Settle these when the work starts:

- Tester flag design: identity flag or role permission (Phase 2).
- Platform admin design: how it signs in, what it may do, and how it is kept apart from tenant roles (Phase 3).
- Content serving: bundled in the web build or served from the API (Phase 2).
- Where problem reports go: proposed in-app only (Phase 3).
