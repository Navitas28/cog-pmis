# Demo script - First Working Model

A 25-minute walkthrough for a contractor audience, on the seeded demo data.
It follows the customer-facing flow in `flow-demo.html`, from login to period review, on both verticals.

## Before the demo

- Reset the demo database the morning of the demo, so seeded history ends today: `npm run db:reset` (for Supabase, set `CONFIRM_RESET` as the command asks).
- Start the app with `npm run dev` and open http://localhost:5180.
- Keep four browser profiles logged in: director (`admin@navkar.demo`), project manager (`pm@navkar.demo`), quantity surveyor (`qs@navkar.demo`, a second project manager on Whitefield Residences) and site engineer (`site@navkar.demo`), password `demo1234`.
- The seed leaves last month's period open and the month before closed and reviewed, so the period close can be shown live.

## 1. Director home (3 minutes) - `admin@navkar.demo`

- Portfolio: two projects, one building and one road, each with a status (on track, delayed, critical) from progress against the baseline plan.
- Point at the marker on each progress bar: where the baseline says the project should be today.
- Money position: contract value, billed, certified, due from customers, received, paid to vendors and net cash, from the same records as each project's cash flow.
- Needs attention, grouped by project: overdue recovery actions, periods waiting to close, delays, and places where the site reports more than the AI sees.

## 2. Building setup (4 minutes) - `pm@navkar.demo`, Whitefield Residences

- Locations: Site > Building > Towers > Floors; show "Duplicate" to copy a floor N times.
- BOQ: the item tree with roll-up totals and quantities assigned to towers and floors.
- BOQ approval: as `qs@navkar.demo`, the "External development" section is still Draft; click "Submit for approval" and add a note.
  The items wait for approval and are locked.
  As `pm@navkar.demo`, the approval is in "My tasks" on the home screen; open it with "Review" and approve: the items become Confirmed.
  The submitter cannot approve their own submission, and a rejection needs a comment, which stays in the approval history on the BOQ screen.
  Optional, as the director: Company settings > Approvals adds a director step from an amount, for example 1 crore.
- Mention the Excel import with column matching and a validation preview (sample file in `docs/samples`).
- Variations: in the BOQ, edit the quantity of a confirmed item: instead of saving, the screen offers "Raise variation" with the new quantity.
  Add a new item line (it is non-tendered), submit, and approve it as `qs@navkar.demo`: the current quantity changes, the original stays.
  The Variations screen shows original, approved, pending, rejected and revised contract value; V-001 is approved and V-002 (plaster to lift lobbies) waits for `pm@navkar.demo`.
  Item position: plaster shows "+2,400 pending" and "600 ahead of approval": work placed before the variation is approved, never billed until it is.
  Re-importing the BOQ after confirmation creates a draft variation instead of overwriting.

## 3. Schedule and progress (4 minutes)

- Schedule: imported programme, linked BOQ work, baseline frozen, planned S-curve.
- Cost loading curves: excavation is set front-loaded and finishes back-loaded (Settings, "Curve per category"), but the contract baseline was frozen linear.
  Freeze a revised baseline: the S-curve now follows the curves, and "Baseline shown" brings back the contract baseline unchanged.
  Open "Link work" on an activity to show the curve and, for work shared with another activity, the weight of each link.
- Projected finish and delay: each activity's projected bar against its baseline bar, days late, slack, and the critical activities ("Critical" tab).
  Actual dates come from recorded progress; work not started is projected from today on the company's six-day calendar.
- Progress: record progress at a floor by stage ("Slab cast") or by quantity, with a photo.
- Show that progress is never overwritten: every update is a new entry with its source.
- Back on the schedule, the activity just recorded and its successors have moved.
- Overview: floor stack coloured by progress, physical S-curve and cash flow (monthly, quarterly, yearly).

## 4. AI observations (4 minutes)

- AI observations: reported vs AI estimate per location; locations that differ by 10 points or more are flagged.
- Click "Simulate Photon" to receive observations through the public API rules.
  The button exists only in demo tenants, such as the seeded Navkar tenant.
- Accept one: progress moves, with source "AI accepted".
  Reject one with a reason: Photon gets it back as feedback.
- Key message: AI informs, people decide.

## 5. Period review (5 minutes) - the centre of the demo

- Period reviews: last month is open, with a target per item proposed from the baseline plan.
- Show plan, target and achieved side by side, weighted by value, and the items behind target.
- Adjust a target to show that the plan never changes.
- Click "Close <month>": figures are frozen.
  Late updates dated in that month will not change them.
- Switch to "Behind": record a reason from the configured list (hindrance, material, labour, design, customer) and a recovery action with owner and due date for one item.
  It becomes a task.
- Open the next period: the recovery actions from the last review appear at the top, with their status.
- On the home screen of the task owner, the task is in "My tasks"; mark it done.
- Optional: Settings in the project menu.
  Each threshold, the period and its close day (for example the 25th), and the reason list follow the company settings unless the project sets its own.
  A new close day applies from the next period; closed periods never change.

## 6. Road (4 minutes) - SH-17 Widening

- Locations: package split into stretches by chainage; layers (subgrade, GSB, WMM, DBM, BC).
- Progress: record a layer over a chainage range; a stretch reported twice counts once.
- Overview: the map along the alignment coloured by layer coverage per side.
- Period reviews: rows show layer and chainage; the closed period shows reasons such as utility shifting.

## 7. Close (1 minute)

- Everything shown comes from one set of records, so the dashboard, the period review and the reports always agree.
- Next on the roadmap: measurement book and running bills, approved through the same approval engine and billed on approved quantities only.

## Known limits to mention if asked

See `shortcuts.md`.
The ones most likely to come up: tasks have no notifications (28), and the director home has no approvals waiting yet (29).
