# Demo script - First Working Model

A 25-minute walkthrough for a contractor audience, on the seeded demo data.
It follows the customer-facing flow in `flow-demo.html`, from login to period review, on both verticals.
Sections 2a (a new project from the customer's own schedule file, 8 minutes) and 3a (a schedule from MS Project or Primavera into an existing project, 3 minutes) are optional; show them to a customer who plans in one of those tools.
Section 6a (the 3D view, 7 minutes) fits after the road, or replaces sections 3 and 6 for a short first meeting.

## Before the demo

- Reset the demo database the morning of the demo, so seeded history ends today: `npm run db:reset` (for Supabase, set `CONFIRM_RESET` as the command asks).
- Start the local services with `docker compose up -d`: besides the database, storage and Mailpit, it starts the schedule converter on port 9095, which reads MS Project `.mpp` and `.mpx` files and Primavera P6 `.xer` and `.xml` files (ADR 0025).
  The first run builds the converter's image, which takes a few minutes; do it the day before.
  `npm run dev` finds the converter at http://localhost:9095 by itself.
  Without it, MS Project XML still imports, and every other schedule format says "Schedule conversion is unavailable; upload MS Project XML".
- Start the app with `npm run dev` and open http://localhost:5180.
- For sections 2a and 3a, get the customer sample files from the product owner and copy them into `docs/samples/`: the MS Project file `project.mpp` and the BOQ Excel `Mantri Flora - Finalised - JMC - 18.05.06.xls`.
  They are a real customer's files, so git ignores them (only the generated `sample-*` files are committed); never commit them or show them to another customer.
  Rehearse 2a once on the day: the counts below are from `project.mpp`, and the pairing counts depend on the BOQ file.
  The Primavera P6 samples for 3a are in git: `services/schedule-converter/src/test/resources/p6/p6-sample.xer` and `p6-sample.pmxml`.
- Keep four browser profiles logged in: director (`admin@navkar.demo`), project manager (`pm@navkar.demo`), quantity surveyor (`qs@navkar.demo`, a second project manager on Whitefield Residences) and site engineer (`site@navkar.demo`).
- Sign in with the phone number, as site staff do (ADR 0016): director `90000 00001`, project manager `90000 00002`, site engineer `90000 00003`, quantity surveyor `90000 00004`, planning engineer `90000 00005`.
  In development, the demo users above the form fill the number in.
  Click "Send code": the Navkar tenant is a demo tenant, so no SMS is sent and the code shows on the screen; "Use code" fills it in.
  `npm run dev` turns this on (`SMS_PROVIDER=development` and `DEMO_LOGIN_CODES=true`, unless the repo-root `.env` says otherwise).
  On a hosted demo, set `DEMO_LOGIN_CODES=true` and an SMS provider, or demo users cannot sign in by phone (ADR 0016).
- The director can also use "Company admin? Use email and password" with `admin@navkar.demo` and password `demo1234`; other users have no password.
- The seed leaves last month's period open and the month before closed and reviewed, so the period close can be shown live.

## 1. Director home (3 minutes) - `admin@navkar.demo`

- Portfolio: two projects, one building and one road, each with a status (on track, delayed, critical) from progress against the baseline plan.
- Point at the marker on each progress bar: where the baseline says the project should be today.
- Money position: contract value, billed, certified, due from customers, retention held, received, paid to vendors and net cash, from the running bills and receipts behind each project's cash flow.
- Needs attention, grouped by project: overdue recovery actions, periods waiting to close, delays, and places where the site and the AI estimate differ by the variance threshold or more.
- Approvals waiting: road variation V-001 (granular sub-base for widened shoulders, about 1.2 crore) passed the project manager and waits for the director, because the company's variation workflow adds a director step from 1 crore. "Review" opens it.
  The card also lists the project managers' pending checks (variation V-002 and the measurements), since a director may decide any step; only V-001 is asked of the director as a task.
- Cash flow vs budget: cash received and paid on every project, cumulative, against the baseline's planned value and budget cost.
- Cost overrun risk: the road's costs run above the budget cost of the work done; the building is within budget.
- Company settings > Home screens: move a widget up or hide one; every user's home follows the company layout. "Use the default" puts it back.

## 1b. Project manager home (2 minutes) - `pm@navkar.demo`, SH-17

- The S-curve's target line: each period's targets on top of what was achieved before it, next to plan and achieved.
- Milestones: utility shifting cleared 46 days late, subgrade complete projected late, open to traffic on time.
- Hindrances: the open recovery action for the utility shifting, overdue.
- My tasks: only the project manager's own, here the measurements waiting for their check.

## 2. Building setup (4 minutes) - `pm@navkar.demo`, Whitefield Residences

- Locations: Site > Building > Towers > Floors; show "Duplicate" to copy a floor N times.
- BOQ: the item tree with roll-up totals and quantities assigned to towers and floors.
- BOQ approval: as `qs@navkar.demo`, the "External development" section is still Draft; click "Submit for approval" and add a note.
  The items wait for approval and are locked.
  As `pm@navkar.demo`, the approval is in "Approvals waiting" on the home screen; open it with "Review" and approve: the items become Confirmed.
  The submitter cannot approve their own submission, and a rejection needs a comment, which stays in the approval history on the BOQ screen.
  Optional, as the director: Company settings > Approvals adds a director step from an amount, for example 1 crore.
- Mention the Excel import (BOQ page, Excel menu, "Import BOQ items"): columns matched by their headers and remembered per person, quantity columns per tower matched to the locations by name, a check of every row (new, update, no change, errors, and notes such as a total row left out) before anything is saved, and the import log, where an import can be reverted as a whole (sample files in `docs/guides/files`; `docs/samples/sample-tower-boq.xls` shows the messy layouts it reads).
- Variations: in the BOQ, edit the quantity of a confirmed item: instead of saving, the screen offers "Raise variation" with the new quantity.
  The form keeps the variation (title, reason, customer reference) apart from its first line, shows the edited item read-only, and spells out the effect as you type ("520 m3 to 560 m3 (+40 m3, +₹2,24,000)").
  Add a new item line (it is non-tendered), submit, and approve it as `qs@navkar.demo`: the current quantity changes, the original stays.
  The Variations screen shows original, approved, pending, rejected and revised contract value; V-001 is approved and V-002 (plaster to lift lobbies) waits for `pm@navkar.demo`.
  Item position: plaster shows "+2,400 pending" and "600 ahead of approval": work placed before the variation is approved, never billed until it is.
  Re-importing the BOQ after confirmation creates a draft variation instead of overwriting: each row of the check says which change goes to the variation.

## 2a. New project from a schedule file (8 minutes, optional) - `pm@navkar.demo`

The customer already planned the job in MS Project.
Instead of building locations, BOQ and schedule by hand, the project is created from that file, and the product says what is still missing until it is filled in (ADR 0026).
Files: `docs/samples/project.mpp` and the BOQ Excel (see "Before the demo").

- Upload: Portfolio, "New project", pick "Building", then the "Create from a schedule file" tab.
  Give a name and code (for example "Flora residency", `FLR`), leave the customer empty (it is set later, to show a gap closing), choose `project.mpp` and click "Upload and check".
  The file goes to the schedule converter in the background; it takes a few seconds, and the screen follows it.
  Say: the planner keeps working in MS Project or Primavera; we read the file as they saved it, `.mpp`, `.mpx`, `.xml`, `.xer`.
- Outline roles: the four tiles count what will be created: 22 locations, 59 draft BOQ items, 166 activities with 126 links, and the issues to check.
  "Outline levels" says what each level of the file stands for, each one marked "(suggested)": level 1 the project ("Activity only"), level 2 EXCAVATION and CONCRETE as BOQ groups, level 3 the BOQ items, level 4 Tower A to E as locations, level 5 "upto 1.5 m depth" and the like as sub-items.
  Say: we suggest from the outline and the names, using the building words (tower, floor, basement, terrace); the person decides.
  Point at the note on level 4: some lines there name no known location, so they are taken as lines of the item above them.
  "Outline" below shows every line with its role; the pencil on a line changes that line, or a level under it in that branch only ("As its level" by default).
  Say: use a branch override where one part of the file is laid out differently from the rest of its level, for example one trade with its towers one level deeper.
  Every line is imported as an activity whatever its role, so the schedule still matches the file.
  Nothing is created until "Create project".
- Preview: "Locations to create" shows the tree: the site and building marked "Added" to complete it, then Basement, Ground floor up to Terrace and LMR, and Tower A to E.
  "Issues found" lists what to check, each once with every line it applies to:
  - Possible typos: "Tird floor" was placed at Third floor, because another line names Third floor; "Eleven floor" in "Tenth floor to Eleven floor" may mean "Eleventh floor", and both ends of a range are checked.
  - Ranges: a task named for a span of floors ("Ground floor to First Floor") is placed at the lower floor.
  - Repeated names: two BOQ items are named "Columns & around columns - M40", two "Beams - M20", two "Slabs"; they are kept apart, and they come back in the BOQ pairing below.
  - Names taken as one: "Terrace" and "Terrace floor" are one location.
  Say: nothing is fixed silently; fix the file and upload it again, or carry on and fix it in the product.
  "What the import assumes" lists what was read from the file or decided: baseline 1 takes the file's baseline dates, without cost loading (a new baseline is saved once quantities and rates are in); the calendar comes from the file (five days, no holidays); the project's start and finish come from the file.
  When the file's schedule starts before today, it also says that activities with no progress are projected from today, so the projected finish can be later than the file's.
- Create: "Create project" runs in the background and lands on the project home with "Project created from project.mpp".
  Each part (locations, BOQ items, activities) is an ordinary import in the import log, and the whole project import can be reverted while nothing else was added to the project.
- Project setup widget, on the project home: three counts, "4 to fix before BOQ approval, running bills, progress updates and a new baseline", "3 warnings" and "1 check passed", over a bar reading "1 of 8 checks passed", then the open items grouped by where each is fixed.
  Blocking: 46 BOQ items have no rate, no quantity, no unit (the leaf items: groups and items with sub-items roll up), and 1 contract has no customer; each line says what it blocks, such as "create a running bill".
  Warnings: activities that name work with no allocation yet, the calendar has no holidays, locations with no allocations.
  Each line has its fix button ("Add rates", "Set the customer", "Allocate the work", "Add holidays").
  The passed check closes the list: "The project has a baseline", saved from the file by the import.
  Whether the baseline carries the planned value is not counted yet, neither passed nor open, as nothing carries value for it to carry; the bar counts 8 checks, not 9.
  Once rates are in and work is assigned to locations, a new warning appears on the schedule: "Baseline 1 has no value", with "Save a baseline"; save one and the project status leaves "No value yet".
  The "Projected finish" tile shows the projected finish with the planned finish from the file beneath it; the schedule is forecast from today (the site day), so work not started can run a few days past the file's dates.
- Banners and the disabled "New bill": open BOQ: the same gaps as a banner on top, the totals marked "partial", and "Submit for approval" disabled.
  Open Running bills: the banner lists the four blocking gaps and "New bill" is disabled; hover it for the reason ("To create a running bill, first fix these: ...").
  Cash forecast shows the same banner.
  Say: an incomplete project is still usable; only the actions where missing data would do harm wait (BOQ approval, bills, progress on an item with no unit or quantity, a new baseline), and the server refuses them too, so no import or integration gets round it.
- Fix links and filters: on BOQ, "Add rates" opens the grid filtered to the 46 items with no rate, each under its parents ("46 BOQ items have no rate" above the grid); "Remove filter" shows everything again.
  On Schedule, "Allocate the work" filters to the activities waiting for work.
- Set the customer: on Running bills, "Set the customer" opens the project settings at the customer card ("Not set").
  Pick a customer, or "+ Add new customer" and a name, and save: "... is now the customer"; back on Running bills the customer line is gone and the three BOQ lines stay.
- BOQ import with pairing: BOQ, Excel menu, "Import BOQ items", choose the BOQ Excel and "Check rows".
  The contract BOQ numbers its items its own way (EXV-1, CON-4), not by the schedule's outline (1.1.1), so a panel says "... draft BOQ items have codes the file does not use" with counts: confirmed, proposed, rows that tie, not paired.
  "Review pairs" lists each draft item with the row proposed for it, a match score and why ("Names match: 4 of 4 words. Parents paired: EXV-1 with 1.1.1").
  Say: a paired draft keeps its code and name, so the activities stay linked, and takes the row's unit, quantity and rate.
  Ties are not guessed: the repeated "Columns & around columns - M40", "Beams - M20" and "Slabs" lines show "Tie"; pick their rows by hand in the "Row in the file" list, and the line says "Your choice".
  The gate: "Import ... rows" stays disabled while proposed pairs are not confirmed, and a note says what importing without them does (the rows become new BOQ items beside their drafts); "Import without pairing" is there for that choice.
  Click "Confirm ... pairs": the rows above now show as updates of their drafts.
  Pairing a group can propose new pairs under it (with the "Slabs" group paired, the ground floor slab row is proposed for the "Slabs" item); confirm again until nothing is proposed.
  Import: the drafts now have unit, quantity and rate, rows with no draft (such as "Carting away") are new items, and the gap counts drop.
  A draft left unpaired (the file has one row for the two M40 column items) keeps its gaps; price it in the grid from "Add rates" until "Nothing left to fix here".
  A draft BOQ item never submitted can also be deleted; its activities keep its name and wait as pending linked work.
- Allocation and pending linked work: note the count on Schedule ("... activities name work that has no allocation yet").
  On BOQ, open the "Assigned" cell of 1.1.1.1 (upto 1.5 m depth), choose the project under "Under", "Spread over every" Tower and "Spread": "Spread over 5 towers", "Fully assigned".
  1.1.1.1 needs its quantity first: when the BOQ file left it unpaired, its "Assigned" cell says "Add a quantity first" and opens the quantity (or pair 1.1.1 with the file's general excavation row by hand in "Review pairs").
  Back on Schedule the count is 5 lower: the five activities that named that item at Tower A to E linked themselves to the new allocations, with the default weight.
  Say: the schedule can come before the BOQ; activities remember what they were meant for and link as soon as the work exists.
  The schedule's "Allocate the work" filter lists the activities still waiting.
- Bills allowed: on Running bills, once every item has rate, quantity and unit and the customer is set, the banner is gone and "New bill" is enabled.
  The warnings (activities still to link, holidays, locations with no allocations) stay on the project home until they are done, and block nothing.

## 3. Schedule and progress (4 minutes)

- Schedule: imported programme, linked BOQ work, baseline frozen, planned S-curve.
  "Import schedule" takes Excel, MS Project (`.mpp`, `.mpx` or XML) and Primavera P6 (`.xer` or P6 XML) through the same import wizard as every other list (section 3a); importing the same file again shows every row as "No change", and the import log reverts a batch.
- Cost loading curves: excavation is set front-loaded and finishes back-loaded (Project settings, "Curve per category"), but the contract baseline was frozen linear.
  Freeze a revised baseline: the S-curve now follows the curves, and "Baseline shown" brings back the contract baseline unchanged.
  Open "Link work" on an activity to show the curve and, for work shared with another activity, the weight of each link.
- Projected finish and delay: each activity's projected bar against its baseline bar, days late, slack, and the critical activities ("Critical" tab).
  Actual dates come from recorded progress; work not started is projected from today on the company's six-day calendar.
- Progress: record progress at a floor by quantity, with a photo; the form shows what is left to report.
  Photon reports by stage; the stages come from the item's category, set in the BOQ's Category column (earthwork has none, so it offers Started / Completed); Company settings, Progress stages lists every category with its stages and weights.
- Show that progress is never overwritten: every update is a new entry with its source.
- Back on the schedule, the activity just recorded and its successors have moved.
- Overview: floor stack coloured by progress, physical S-curve and cash flow (monthly, quarterly, yearly).

## 3a. Schedule from MS Project or Primavera into an existing project (3 minutes, optional)

- Formats: on a project's Schedule, "Import schedule" takes Excel, MS Project (`.mpp`, `.mpx`, `.xml`) and Primavera P6 (`.xer` or P6 XML); the upload box lists them.
  Files other than Excel and MS Project XML are read by the schedule converter in the background ("First rows of the file" shows when it is done).
  Use a new empty project for the demo, so the seeded schedules stay as they are.
- Project picker: a P6 file can hold several projects; the wizard then says "This file holds 2 projects. Choose the one to import." and imports only that one.
- Activity IDs and codes: import `p6-sample.xer`.
  The P6 Activity IDs (A1010, A1020) are the activity codes on the schedule, WBS nodes become summary activities with the activities under them, and the file's activity codes show beside each activity ("Tower: B", "Floor: GF").
  Re-importing a re-exported file matches activities by Activity ID, so a moved activity is updated, not duplicated, and an unchanged file shows "No change".
- Lags: links keep their type and lag in working days, for example "After A1010SS+2d" (start to start, 2 days) and "After A1020, A1040FF+1d".
- Activity detail: "Details of" an activity shows its ids in the file (Activity ID, Unique ID), its dates and predecessors, its activity codes and user-defined fields (such as "Planned Quantity"), and the BOQ items it names.
  Here its BOQ item 2.1 is not in the project yet: the import warned and kept it ("Pending: links once this work is in the BOQ with a quantity assigned"), and it links itself once that item has work assigned.
- `project.mpp` imports the same way into an existing project: 166 activities, and importing it again shows all 166 as "No change".

## 4. AI observations (4 minutes)

- AI observations: reported vs AI estimate per location; locations that differ by 10 points or more are flagged.
  Each difference says where the site stands against the AI ("Site 31.5 pts below AI", "Matches AI"); amber means it needs a check, in either direction.
- Click "Simulate Photon" to receive observations through the public API rules.
  The button exists only in demo tenants, such as the seeded Navkar tenant.
- Accept one: progress moves, with source "AI accepted".
  Reject one with a reason: Photon gets it back as feedback.
- On SH-17, two observations at the edge of the reported work on one layer see the last 250 m the site reported as not done, and the next 250 m, not reported yet, as done.
  The queue says what accepting does ("Accepting removes coverage ..."); accept both and that layer's coverage on the road map moves with them, and the history shows the range correction with source "AI accepted".
- Overview: AI observations sit on the site map where the camera took the frame; on SH-17 they sit on the road map, one placed by GPS alone and others along the stretch they saw.
  Click one for the AI and site figures and a link to the review queue.
- Key message: AI informs, people decide.

## 5. Period review (5 minutes) - the centre of the demo

- Period reviews: last month is open, with a target per item proposed from the baseline plan.
- Show plan, target and achieved side by side, weighted by value, and the items behind target.
  Work planned before the month and not done is carried over into its target, and work done with nothing planned shows as unplanned.
  A reason can be recorded on a behind item right away, while the month still runs.
- Adjust a target to show that the plan never changes.
- Click "Close <month>": figures are frozen.
  Late updates dated in that month will not change them.
- Download the "Customer report" and the "Internal report": a PDF of the closed month with progress by activity and by item, measured quantities and the items behind target.
  The customer version has quantities, dates and percentages only; the internal version adds rates, amounts, budget cost and margin.
  Download it again after recording a late update: the figures are the same.
- Switch to "Behind": record a reason from the configured list (hindrance, material, labour, design, customer) and a recovery action with owner and due date for one item.
  It becomes a task.
- Open the next period: the recovery actions from the last review appear at the top, with their status.
- On the home screen of the task owner, the task is in "My tasks"; mark it done.
- Comments and tasks: as `site@navkar.demo`, the bell at the top right shows a mention from the project manager on BOQ item 2.4; open it to see the thread.
  Write a comment there, type @ and pick a person: they get it on their bell and by email.
  "Make task" on a comment turns it into a task with a title, assignee and due date filled in.
  "Tasks" in the menu lists your tasks and everyone's, open or done, overdue only and by project; the seeded cube results task is overdue, and its assignee is reminded once a day until it is done.
- Optional: Project settings in the project menu.
  Each threshold, the period and its close day (for example the 25th), and the reason list follow the company settings unless the project sets its own.
  A new close day applies from the next period; closed periods never change.

## 5a. Measurement and billing (5 minutes)

- Measurement book, as `site@navkar.demo`: record a measurement on a floor with a quantity row and a negative row for an opening; the total is computed, and it cannot go above what is reported there.
  Submit it for checking: it counts as measured only once someone else approves it.
  As `pm@navkar.demo`, three measurements already wait in "Approvals waiting"; approve one.
- Running bills: every month's work was measured and billed; the tiles show claimed, certified, received, due from the customer and retention held.
  Payment terms (credit days, retention and its release, mobilisation advance on the road) are copied to each bill, so editing them changes only later bills.
- Open the bill before last: one line was certified short ("Not jointly measured"), and the last bill claims that quantity again.
- Open the last bill ("Sent"): "Record certification", lower one line, pick a reason ("Other" asks for a comment), save.
  The net payable, due date (certification plus credit days) and the short quantity show; record a receipt against it.
- "New bill": the next bill claims what is measured up to the date, carries the uncertified quantity forward, and never claims quantity waiting on a variation (plaster, V-002).
  Submit it; `qs@navkar.demo` approves it before it goes to the customer.
- Item position: measured, claimed and certified columns; slabs at Tower 1, Floor 1 were re-measured after certification and show "Above measured".
- Director home: billed, certified, due from customers and retention held now come from the bills; the cash flow's actual inflow defaults to money received.
- Overview, cash flow: "Still expected" splits the forecast into certified, billed, measured not billed and planned; the table shows the same split per month.
- Cash forecast: every line with its expected date, basis, bill or activity, terms, retention and advance recovery.
  Edit the payment terms on Running bills and raise the credit days: bills not made yet move by that many days, bills already made keep their dates.

## 5b. Roles and who sees money (2 minutes) - `admin@navkar.demo`, then `planner@navkar.demo`

- Company settings, Roles: the three system roles and a custom "Planning engineer".
  Open it: what it may do per area (view, create, edit, delete, approve, reject, export) and which amounts it sees; it sees none.
- Company settings, Users: every member with a role picker; a change applies on their next screen.
- Sign in as the planning engineer (`90000 00005`): the BOQ shows quantities without rate, amount or budget columns, "Export Excel" in the Excel menu gives a file without them, running bills and the cash forecast are not in the menu, and the period report offers the customer version only.
  The API leaves the amounts out, so no screen, export or report can show them (ADR 0019).
- Back as the director, open the project manager role and untick "Approve" on BOQ: that role is no longer asked to approve BOQs, while variations still go to it.
  Tick it again before going on.

## 5c. Snags before handover (3 minutes) - `site@navkar.demo`, then `pm@navkar.demo`, Whitefield Residences

- Snags: the tiles filter the list by open, fixed and waiting for a check, closed and overdue; "Cracked tile in the lobby" is overdue.
- "Raise snag": say what is wrong, pick the floor, add a photo (the camera on a phone), choose the company and an assignee; the assignee gets a task and a notification.
- "Mark fixed" needs a photo of the fix and remarks. The person who recorded the fix cannot close it.
- As `pm@navkar.demo`: close it, or send it back with what is still wrong. The history keeps every step.
- "PDF report": counts, then each snag with the photos of the defect beside the photos of the fix, to send to the customer. "Excel" gives the list.

## 5d. Design files and the freeze (3 minutes) - `pm@navkar.demo`, then `qs@navkar.demo`, Whitefield Residences

1. As the project manager open Design. The tabs (Drawings, Specifications, Models) are there, empty; "Working drawings" is a sub-folder of Drawings. Upload any PDF into Drawings and give it a type.
2. The file opens in the viewer as V1, draft. Upload a second PDF as a new version; the version list shows V2 and V1. The project manager cannot approve it: someone else has to.
3. Sign in as Meera Iyer (`qs@navkar.demo`). Her task list has "Review DSG-001 V2". Reject it with a reason (the uploader gets a rework task), then approve the version that follows, or approve it straight away to move on.
4. On the Design list the file shows V2 and Approved; the V2 badge opens the previous versions. Freeze the design: the status chip turns to Design frozen and uploads and folder changes disappear. Reopen it with a reason and open History to see both entries.

## 6. Road (4 minutes) - SH-17 Widening

- Locations: package split into stretches by chainage; layers (subgrade, GSB, WMM, DBM, BC).
- Progress: record a layer over a chainage range; a stretch reported twice counts once.
  Record WMM 2+000 to 3+000, then record 2+500 to 3+000 again with "Change: Remove (correction)" and a reason such as a failed density test.
  The history keeps both entries, the removal marked "Range correction"; the stretch quantity and the map show only 2+000 to 2+500 done.
- Overview: the map along the alignment coloured by layer coverage per side.
- Period reviews: rows show layer and chainage; the closed period shows reasons such as utility shifting.

## 6a. 3D view (7 minutes) - `pm@navkar.demo`

The same records as every other screen, shown in place: each tower, floor and road layer carries its progress, BOQ, schedule and AI figures.
Nothing is drawn in CAD; the shapes come from the location tree and a few questions (section 18 of `domain-model.md`, ADR 0027).
Use a laptop with a graphics chip and Chrome; terrain and satellite need internet.
Open the 3D view of each project once before the demo, so the first load is not on screen.
Press "?" at any time for the keyboard shortcuts.

Building, Whitefield Residences (4 minutes):

- Open: project overview, the "Floors by tower" card, "Open in 3D" at its top right (clicking a tower in the card opens it focused on that tower; "3D view" in the project menu does the same).
  Say: one click from the dashboard, no plug-in, no model file to maintain.
- The scene: two towers of Floor 1 to Floor 12, each floor coloured by progress weighted by value, with a pill label per tower and floor.
  The legend under the colour switch says what each colour means; a floor more than the delayed threshold behind plan carries an amber dot.
  Point at Tower 2: it is visibly lower in colour than Tower 1, and more of its floors carry the amber dot (its top floors have not started).
  Say: where the job stands, at a glance, without reading a single table.
- Camera: "3D Iso", "Top Plan", "South" and "East" at the top right (keys 1 to 4); drag to orbit, scroll to zoom.
- Explode: "Explode" (key E) pulls the floors apart, so every floor and its label can be seen.
  Double-click a tower to show it alone; Esc steps back.
- Select a floor behind plan on Tower 2: the panel slides in from the right.
  Four tiles: "Reported" (with the value done of the value of the work), "Planned" by today, "Variance" in points ("behind plan" in amber) and "AI estimate"; the bar under them shows reported, the plan marker and the AI dot.
  Tabs: "BOQ" (the items allocated to this floor: allocated, done, left, value), "Schedule" (its activities with dates, delay and critical marks), "Photon" (open AI observations), "Tasks" (tasks, recovery actions, comments).
  Say: these are the same numbers as the progress, BOQ and schedule screens, filtered to this floor; a role that may not see money or the schedule does not see it here either.
- Colour modes: switch "Progress" to "Variance" (ahead green, on plan lavender, behind amber), then "Schedule" (not started, on track, delayed, done), then "AI vs reported".
  In "AI vs reported", the strongest violet and the AI mark on the label show where Photon and the site differ by the AI threshold or more; the seeded observations sit on Floors 1, 3, 5, 6, 9 and 12, and floors without one show as "No AI estimate" in the legend.
  Say: four questions about the same building, answered by colour; the table view gives the same answers in words.
- 4D replay: press play on the time slider at the bottom (Space).
  The building fills month by month from the start of the job to today, and "Achieved", "Planned" and "Gap" beside the slider follow it; Tower 2 falls behind as the months pass.
  Past today the slider is hatched and says "Plan only": the plan moves on, work done stays as of today.
  The arrow keys step a month; drag the slider back to "Today".
  Say: the progress meeting, replayed in thirty seconds; where the slip started is visible, not argued.
- Record progress from the panel: on the selected floor, "Record progress" at the bottom of the panel opens the usual drawer with the floor filled in.
  Record a quantity and save: the floor's colour and the panel's figures change in place.
  Say: the site engineer updates from where the work is; it is the same progress entry as everywhere else, with its source.
- Full screen: the full screen button (key F) hides the menu for a wall screen or a customer meeting; F again, or "Leave full screen", brings it back.
- Table view: the table button (key T) lists every location with reported, planned, variance and AI, as of the slider's date.
  Say: colour is never the only signal; the table is there for anyone who cannot rely on colour, and for screen readers.
- Shareable link: copy the browser address and open it in another profile, such as the director's.
  It opens on the same floor, colour mode, date, camera view and explode.
  Say: "look at this" becomes a link in a message, not a screenshot.

Road, SH-17 Widening (2 minutes):

- Open: project overview, "Open in 3D" on the road map.
  The view opens along the road, on the terrain, with the pavement drawn as a sandwich of layers (subgrade, GSB, WMM, DBM, BC), each coloured where it is laid, per side.
  Heights are exaggerated so a 40 mm course can be seen next to a 24 km road.
- Peel: "Peel" (key E) lifts the layers apart, so what is laid under the top course shows.
  Say: what is under the surface is the costly part, and normally invisible after it is covered.
- Layer chips under the road tools, top course first: click "BC" to hide it, click again to show it; Alt-click a chip shows that layer alone.
- Section cut: "Section" (key S) opens the cut where there is something to see: a little into the first stretch behind plan at the slider's date, within the selected stretch when one is selected, else along the whole road.
  The card above the time slider draws the layer stack to scale: each layer and its thickness, LHS and RHS, "Done", "Behind plan" or "Not started".
  Close it again (Esc or the cross) for the next step.
- The seeded correction on subgrade, at about 20+310 to 20+610 (the exact stretch follows the seed date; its two entries are in the subgrade progress history): scrub to last month on the time slider, select "Stretch 20+000 to 24+000" (in the table, key T, or on the road), then "Section" (key S).
  The cut opens on the correction: the 300 m stretch is empty on subgrade and the section shows it "Behind plan".
  The entry says why: "Compaction test failed over this stretch: taken out for rework".
  Drag the time slider back to "Today": the stretch is relaid and the section shows it "Done".
  Say: a failed test takes work back off the record without deleting anything; the replay shows the rework honestly.
- Fly along: "Fly along" (key G) flies the camera down the road at a steady speed; Esc or the button again stops it.
- Ground: the terrain button switches the ground between the real terrain and flat ground; the satellite button lays the satellite image on the terrain.
  Say: the corridor in its real landscape, for the client and for planning access and drainage.

Setup in a minute (1 minute, optional):

- Building: on a new building project with a tower and its floors under Locations, open "3D view": the setup card "Build your model in 1 minute" opens by itself.
  Pick the tower ("Which tower?"), trace the footprint on the map ("Click each corner of the outline in turn", or "Start from the site boundary" and drag its corners in), "Continue".
  On the floors step, choose the floor at ground level and the ground, typical and below-ground floor heights; the 3D preview and the elevation diagram follow each answer.
  "Save and build": the camera flies in from above to the new tower.
  Without a new project, "Edit model" (the pencil and ruler button) on Whitefield opens the same steps for the selected tower; close it with the cross at the top right, without saving.
- Road: on SH-17, "Edit model" opens the cross-section editor: carriageway per side, median and shoulder per side, and each layer's thickness, with the section drawn live ("True scale" or "Exaggerated") and the full width and pavement depth beside it.
  Change a width to show the drawing follow, then "Undo changes" and close the card.
  A new road project needs its alignment first; the card says so and links to it.
  Say: no CAD team needed to get started; the model comes from what the project already holds.

What comes next: 2D DWG/DXF floor plans and road drawings import first, so the shapes come from the customer's own drawings, and IFC models next for customers who have them (backlog H1 and H2).

## 7. Close (1 minute)

- Everything shown comes from one set of records, so the dashboard, the period review and the reports always agree.

## Known limits to mention if asked

See `shortcuts.md`.
The ones most likely to come up: notifications go in the app and by email but not yet by WhatsApp (79), the home screens have no NCR or snag risks yet (82), vendors and customers do not sign in to snags (132, 134), and milestones are inferred from one-day activities without linked work (83).
