# Demo script - First Working Model

A 25-minute walkthrough for a contractor audience, on the seeded demo data.
It follows the customer-facing flow in `flow-demo.html`, from login to period review, on both verticals.

## Before the demo

- Reset the demo database the morning of the demo, so seeded history ends today: `npm run db:reset` (for Supabase, set `CONFIRM_RESET` as the command asks).
- Start the app with `npm run dev` and open http://localhost:5180.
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
- Mention the Excel import (BOQ page, Excel menu, "Import BOQ items"): columns matched by their headers and remembered per person, quantity columns per tower matched to the locations by name, a check of every row (new, update, no change, errors, and notes such as a total row left out) before anything is saved, and the import log, where an import can be reverted as a whole (sample files in `docs/samples`; `sample-tower-boq.xls` shows the messy layouts it reads).
- Variations: in the BOQ, edit the quantity of a confirmed item: instead of saving, the screen offers "Raise variation" with the new quantity.
  The form keeps the variation (title, reason, customer reference) apart from its first line, shows the edited item read-only, and spells out the effect as you type ("520 m3 to 560 m3 (+40 m3, +₹2,24,000)").
  Add a new item line (it is non-tendered), submit, and approve it as `qs@navkar.demo`: the current quantity changes, the original stays.
  The Variations screen shows original, approved, pending, rejected and revised contract value; V-001 is approved and V-002 (plaster to lift lobbies) waits for `pm@navkar.demo`.
  Item position: plaster shows "+2,400 pending" and "600 ahead of approval": work placed before the variation is approved, never billed until it is.
  Re-importing the BOQ after confirmation creates a draft variation instead of overwriting: each row of the check says which change goes to the variation.

## 3. Schedule and progress (4 minutes)

- Schedule: imported programme, linked BOQ work, baseline frozen, planned S-curve.
  "Import schedule" takes Excel or MS Project XML through the same import wizard as every other list; importing the same file again shows every row as "No change", and the import log reverts a batch.
- Cost loading curves: excavation is set front-loaded and finishes back-loaded (Settings, "Curve per category"), but the contract baseline was frozen linear.
  Freeze a revised baseline: the S-curve now follows the curves, and "Baseline shown" brings back the contract baseline unchanged.
  Open "Link work" on an activity to show the curve and, for work shared with another activity, the weight of each link.
- Projected finish and delay: each activity's projected bar against its baseline bar, days late, slack, and the critical activities ("Critical" tab).
  Actual dates come from recorded progress; work not started is projected from today on the company's six-day calendar.
- Progress: record progress at a floor by stage ("Slab cast") or by quantity, with a photo.
  The stages come from the item's category, set in the BOQ's Category column (earthwork has none, so it offers Started / Completed); Company settings, Progress stages lists every category with its stages and weights.
- Show that progress is never overwritten: every update is a new entry with its source.
- Back on the schedule, the activity just recorded and its successors have moved.
- Overview: floor stack coloured by progress, physical S-curve and cash flow (monthly, quarterly, yearly).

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
- Optional: Settings in the project menu.
  Each threshold, the period and its close day (for example the 25th), and the reason list follow the company settings unless the project sets its own.
  A new close day applies from the next period; closed periods never change.

## 5a. Measurement and billing (5 minutes)

- Measurement book, as `site@navkar.demo`: record a measurement on a floor with dimension rows (nos, length, breadth, height) and a deduction row with negative nos for an opening; the total is computed.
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

## 6. Road (4 minutes) - SH-17 Widening

- Locations: package split into stretches by chainage; layers (subgrade, GSB, WMM, DBM, BC).
- Progress: record a layer over a chainage range; a stretch reported twice counts once.
  Record WMM 2+000 to 3+000, then record 2+500 to 3+000 again with "Change: Remove (correction)" and a reason such as a failed density test.
  The history keeps both entries, the removal marked "Range correction"; the stretch quantity and the map show only 2+000 to 2+500 done.
- Overview: the map along the alignment coloured by layer coverage per side.
- Period reviews: rows show layer and chainage; the closed period shows reasons such as utility shifting.

## 7. Close (1 minute)

- Everything shown comes from one set of records, so the dashboard, the period review and the reports always agree.
- Next on the roadmap: measurement book and running bills, approved through the same approval engine and billed on approved quantities only.

## Known limits to mention if asked

See `shortcuts.md`.
The ones most likely to come up: notifications go in the app and by email but not yet by WhatsApp (79), the home screens have no NCR or snag risks yet (82), and milestones are inferred from one-day activities without linked work (83).
