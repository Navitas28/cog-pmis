# ADR 0026 - Project import and data gaps

Date: 2026-12-13. Status: accepted.

## Context

A customer's first file is often a schedule, not a BOQ.
The sample MS Project file we studied (167 tasks, "MPP as per BoQ") has an outline that mirrors the BOQ: trade > BOQ item > tower > sub-item for excavation, and item > floor in the task name for concrete.
It has links, a baseline and a five-day calendar, but no quantities, rates, costs, custom fields or progress.
Today a project must be created by hand and filled entity by entity before anything is useful, and every screen assumes its data is complete: a BOQ item with no rate silently counts as zero in the money pages, and nothing says why a figure is low.

We want one file to create a whole project skeleton, and we want the project to be allowed to stay incomplete for a while, as real projects are, without wrong figures passing for right ones.
How the import writes data, and how incompleteness is modelled and enforced, touch every module and are expensive to change later.

The schedule file itself is read by the converter (ADR 0025) into a schedule document.

## Decision

### Project import

- **A project import creates one project from one schedule file:** the project, its location tree, draft BOQ items, activities with their links, the calendar and baseline 1.
  It is recorded in `project_imports` with the source file, the converted schedule document, the chosen outline roles, the calendar, a status (`uploaded`, `previewed`, `committing`, `committed`, `reverted`, `failed`) and a summary of what was created, skipped or inferred.
- **Over child import batches, with no new write paths.**
  The project import classifies the schedule document and builds one table per entity, then runs each table through the existing import adapters (locations, BOQ items, activities) as an ordinary import batch with `parent_import_id` set (ADR 0021).
  So every row is validated, dry-run, logged and revertable exactly as an Excel import would be, and the import log shows what each step did.
  The derived tables are stored as JSON in object storage and read by a table reader that is not offered in the upload picker.
- **Steps.** Upload (converted in a job), pick a project when the file holds several, preview, adjust outline roles, preview again, commit in a job.
  Commit creates the project with the same internals as creating one by hand, sets the calendar, then runs the child batches in order: locations, BOQ items (draft), activities.
- **Discard before the file is read.** `DELETE /project-imports/:id` removes an import whose file is not read yet (no converted schedule document): one waiting for the schedule converter, or one that failed before it was read.
  Only its uploader may; the import, its pending conversion job and its stored file go, and the deletion is audited, so the person can upload another file (such as MS Project XML) at once.
  An import whose file was read is never discarded: it is previewed, committed or reverted instead.
- **Baseline 1.** When the file has a baseline, its dates become baseline 1; otherwise the imported planned dates do, and the preview says so.
  At that point no allocations exist, so baseline 1 freezes dates and no cost loading (ADR 0005).
  Once quantities and rates are in, the project manager saves a new baseline, which carries the cost loading and becomes the active one.
  This is the import's own step, not the guarded "save baseline" action below.
- **Revert.** Reverting a project import reverts its child batches in reverse order, under the normal revert rules, then archives the project when nothing else was added to it.
  When something else was added, the revert stops with the reason, as a batch revert does.
  The same holds when a record a step created was changed since (a draft BOQ item given a rate, an activity's dates moved): each batch compares its created records with what its commit left in them, and one refusal leaves every step and baseline 1 in place, as the revert runs in one transaction.
  Changes to the project row itself (customer, calendar, settings) do not block: the project is archived, not deleted, so nothing on it is lost.
- **Re-import into the project.** Importing the same file into the schedule later matches activities by their business key and shows unchanged rows as "No change".
  Activities from P6 are matched by Activity ID, never by WBS code, because many P6 activities share their WBS node's code.
- **Multi-project files.** An XER or PMXML may hold several projects; the user picks one, both for a project import and for a schedule import into an existing project.
- **Calendar.** The working days and holidays come from the file's project calendar.
  A calendar with no holidays is accepted, with a warning gap (below).
  A schedule imported into an existing project keeps the project's calendar by default.
  When the file's calendar has other working days or holidays, the check step says so and offers "Use the file's calendar for this project", which on commit sets it the same way a project import does (a matching company calendar is reused, else one is added), in the import's transaction, audited as a settings change.
  It needs the right to edit the project.

### Outline roles

- **Each outline level, or a branch of it, has one outline role:** BOQ group, BOQ item, sub-item, location, or activity only.
  The classifier proposes roles from outline levels, WBS nodes, activity codes (for example a "Tower" or "Floor" code in a P6 file) and task names; the user can change the role per level and override it per branch.
  The classifier is a pure function of the schedule document, the vertical pack and the overrides; it writes nothing.
- **Location words come only from the vertical pack** (node types and their words), never from core code.
  A task whose name holds a location ("Footing - Ground floor") is placed at that location.
- **Defaults** (decided with the product owner):
  - A floor range in a name ("Ground floor to First Floor") is placed at the lower floor (shortcut 93).
  - A BOQ item with no tower in its branch (for example concrete by floor only) is placed at the project's root location.
  - The import keeps the file's dates exactly: on the file's start day the forecast gives every activity its finish in the file.
    A file whose schedule starts before today is still forecast by ADR 0014, so work with no progress recorded runs from today and the projected finish can be later than the file's; the preview says so.
    The product owner confirmed this on 14 Dec 2026: ADR 0014 stays as it is, and an imported schedule does not follow the file's plan until its first progress is recorded.
- **BOQ items get codes from outline numbers and names only.** Unit, quantity and rate stay empty, and the item stays draft.
- **Issues are shown, and fixed only where the fix is certain enough:** duplicate group names, near-duplicate location names ("Ground floor" and "Ground Floor" merged), and tasks that look like BOQ-only lines (a staging line with no work of its own).
  A likely typo such as "Tird floor" is placed at the location it likely means ("Third floor") when that location is created from another line at the same place in the tree, so no misspelt location is created; otherwise it is kept as written.
  Either way it is flagged, saying where it was placed, and both ends of a range are checked.
  Each issue is given once, with every line it applies to.
- **Every task becomes an activity**, whatever the role of its level, so the schedule matches the file; roles decide what else is created from it.

### Pending linked work

- **Allocations without quantities are not created.**
  An allocation is the unit of progress and money, and an allocation with no quantity would put zeros into every roll-up.
- **The intended link is kept on the activity instead:** its location and BOQ item text (`link_location`, `link_items`), the same columns an Excel schedule import fills.
  While that text names locations and items that have no allocation yet, the activity has pending linked work.
  This includes names the project does not have at all yet: a schedule import keeps them with a warning instead of stopping the row, so a schedule can come before its BOQ.
- **Auto-link.** When an allocation is created, by hand or by import, the activities whose location and item text resolve to it are linked to it with default weights, using the same resolution as the schedule import.
  The link is audited; reverting the allocation batch removes the links it made.

### Data gaps

- **A data gap is a fact about missing data in one project that makes some figure or action wrong or incomplete,** such as BOQ items with no rate.
  Gaps are always computed from live data and never stored, so they cannot go stale and need no clean-up.
- **Gap rules.** One registry of gap rules in the API (`apps/api/src/gaps`), one file per rule, discovered like import adapters.
  Each rule has a key, a severity, the areas it affects, a count query, the actions it blocks (if any) and a fix link to the screen and filter where it is fixed.
  Every count filters by `tenant_id` and project.
  Messages use label keys, never hardcoded domain words.
  A project-wide rule about one named record (the active baseline) also gives that record's name for its message ("Baseline 1 has no value"); labels are filled around the name, never inside it.
- **Severities.**
  - Blocking: wrong data would cause harm if a guarded action went ahead; the rule names the actions it blocks.
  - Warning: a figure is incomplete or an assumption was made; nothing is blocked.
- **First rules.**

  | Rule | Severity | Blocks |
  |---|---|---|
  | BOQ items with no rate | Blocking | BOQ submit for approval, bill create and submit, baseline save |
  | BOQ items with no quantity | Blocking | BOQ submit for approval, bill create and submit, progress record on those items |
  | BOQ items with no unit | Blocking | BOQ submit for approval, bill create and submit, progress record on those items |
  | No customer on the upstream contract | Blocking | Bill create and submit |
  | Activities with pending linked work | Warning | - |
  | No baseline | Warning | - |
  | Calendar with no holidays | Warning | - |
  | Leaf locations with no allocations | Warning | - |
  | Active baseline with no value while allocations carry value (added later) | Warning | - |

- **Hard stops.** Only four actions are guarded: BOQ submit for approval, bill create and submit, progress record, and baseline save.
  Everything else stays allowed with a banner, so an incomplete project is still usable.
  A rule may narrow its stop to the records the action touches: progress on an item with a unit is never stopped because another item lacks one.
- **Server guards.** Each guarded service method calls `gaps.require(ctx, projectId, action)`, which throws a conflict (409) carrying the blocking gaps, so the web lists them.
  The guard is in the service, so the public API and adapters get the same answer as the screens.
  The guarded methods: `BoqService.submitForApproval` (whole project), `BillsService.create` and `submit` (whole project), `ScheduleService.freeze` (whole project), and two that record progress, `ProgressService.record` and `ObservationsService.accept` (accepting an AI observation), narrowed to the BOQ items of the work they touch.
  The guard reads committed data before the action's transaction opens; a gap opened in the moment between is caught by the next guarded action.
  The project import saves baseline 1 through `ScheduleService.freezeImportBaseline`, which has no guard; nothing else calls it.
- **Money gaps and field visibility.** A rule about money fields is skipped for a role that cannot see them (ADR 0019): someone who cannot see rates is never told rates are missing.
  The guard still applies to them.
- **One service, three views.** `GapsService.check(ctx, projectId, area?)` serves the endpoint `GET /api/v1/projects/:projectId/gaps?area=`, the server guards and the "Project setup" home widget (ADR 0023); the portfolio marks projects with blocking gaps in its attention list.
  The widget groups gaps by their rule's first area (where the gap is fixed), counts as done the visible rules with nothing open, and hides once nothing is missing.
  The portfolio cannot afford one `check` per project, so every blocking rule also counts many projects in one grouped query (`countByProject`, required at start), and `GapsService.blockingCounts` marks the portfolio at a fixed cost per rule.
- **One banner on the web.** One hook and one banner component serve every affected page (BOQ, billing, cash flow, position, schedule, progress, periods), with buttons for blocked actions disabled and a tooltip that names the gap.
  Money totals show a "partial" marker while money gaps are open.
  Every mutation that can close a gap refreshes the gaps.
- **No tasks from gaps yet.** An open gap does not become a task for anyone, however long it stays open (shortcut 90).

## Assumed defaults

The plan for this work (`docs/plans/project-import-and-data-gaps.md`) listed these as open; they are decided as below.

| Decision | Decided |
|---|---|
| Name of the concept | Data gap; its rules are gap rules. |
| Hard stops | BOQ submit for approval, bill create and submit, progress record, baseline save. |
| Open gaps create tasks after some days | Not now (shortcut 90). |
| Floor range task | Placed at the lower floor (shortcut 93). |
| Concrete items with no tower | Placed at the project's root location. |
| Calendar from the file | Working days and holidays from the file; a warning gap when it has no holidays. |
| Converter hosting | Stateless Java service in `docker-compose.yml`, called from the import job (ADR 0025). |
| Intermediate format | Our own versioned `ScheduleDocument` (ADR 0025). |
| Accepted formats | MPP, MPX, MSPDI, XER, PMXML; Asta and Phoenix on request (ADR 0025). |
| Multi-project files | The user picks one project. |

## Consequences

- A customer can go from a schedule file to a project with locations, draft BOQ, activities and a baseline in one step, then fill money and quantities in any order.
- No figure passes as complete while its inputs are missing: the banner says what is missing on the page that shows it, and harmful actions are refused with the list of gaps.
- New incompleteness is one new rule file; it appears on the endpoint, the banner, the guard and the widget at once.
- Counting every rule on every page load costs a few queries per project; rules must stay cheap counts, and the web caches them until a change.
- A seeded or real project with blocking gaps cannot bill until they are fixed; the demo seed must have none.
- The import reuses the adapters' validation, so a schedule a person could not import by hand cannot be imported this way either.
- A BOQ Excel imported after a project import matches the draft items by code, then by name similarity with manual pairing for the rest; matched items get unit, quantity and rate, and their gaps close (limits in shortcut 91).
- Not done yet: classifier limits (shortcut 92), the floor range default (shortcut 93), and the schedule fidelity shortcuts 83 and 86, which still apply to imported activities.

## Acceptance

Status as merged on the `project-import` branch (plan items up to E1 and the P3 polish).
Checked items are proven by the tests named; open items say what is left.
The customer walkthrough is `docs/demo-script.md`, sections 2a and 3a.

- [x] `npm run check` passes.
  Passed on the final branch with every work item merged (754 API, 66 web and 14 shared tests), and the full `npm run e2e` passed (87 tests) with the schedule converter running.
- [x] Converter: with `docker compose up -d`, `curl --data-binary @docs/samples/project.mpp localhost:9095/convert` returns a schedule document with 166 activities (167 tasks less the project summary task) that passes the zod schema.
  Proven by `services/schedule-converter/src/test/java/com/cognecto/pmis/converter/SchedulePipelineTest.java` (166 activities, 126 links, 3 calendars, a baseline, checked against the shared JSON Schema), by `apps/api/test/schedule-fixtures.test.ts` (the committed `project-from-mpp.json` parses with the zod schema) and by `apps/api/test/schedule-converter-live.test.ts` against the running service.
- [x] P6: the sample XER keeps Activity IDs, activity codes, UDFs and start-to-start lags through to the schedule screen.
  Proven by `P6ConversionTest.java`, `apps/api/test/schedule-converter-import.test.ts` and, on screen, `e2e/schedule-import.spec.ts` ("project manager imports a Primavera P6 XER": A1020 with "After A1010SS+2d", "Tower: B", and the activity detail with Activity ID and the "Planned Quantity" UDF).
- [x] Converter stopped: an `.xml` import still works, and an `.mpp` upload shows "Schedule conversion is unavailable; upload MS Project XML".
  Proven by `apps/api/test/project-imports.test.ts` ("reads MS Project XML without the converter ...") and `apps/api/test/schedule-converter-import.test.ts` (retries while the converter is down, then the message after the last attempt); the e2e journey on MS Project XML (`e2e/project-import.spec.ts`, second test) needs no converter.
- [x] The classifier on the sample file gives towers A to E and floors from Basement to Terrace and LMR as locations, 59 draft BOQ items with no rate (2 trades, 26 items, 31 sub-items; floor lines are locations, not items), 166 activities and 126 links.
  Proven by `apps/api/src/project-imports/classify.test.ts` ("classifies the sample project.mpp as converted") and the preview in `apps/api/test/project-imports.test.ts`.
- [x] The gaps endpoint on that project lists "BOQ items with no rate" as blocking, and creating a bill returns 409 with the gap list.
  Proven by `apps/api/test/project-imports.test.ts` ("commits the sample": 46 leaf items with no rate, blocking, and a bill refused with 409 and `boq_item_no_rate`), with every guard in `apps/api/test/gap-guards.test.ts` and the rules in `apps/api/test/gaps.test.ts`.
- [x] End to end: create a project from `project.mpp`; the money page shows the banner and "Create bill" is disabled; import the BOQ Excel and enter allocation quantities; the banner clears and bills are allowed.
  Proven by `e2e/project-import.spec.ts` ("customer journey on project.mpp"; the button is "New bill"), with the BOQ Excel as a reduced copy of the customer's BOQ (`floraBoq` in `e2e/boq-fixtures.ts`).
  It needs the converter and `docs/samples/project.mpp`, which is kept out of git, and skips without them; the second test runs the same journey on MS Project XML everywhere.
- [x] Importing `project.mpp` again into the project shows every activity as "No change".
  Proven by `e2e/schedule-import.spec.ts` ("imports an MS Project .mpp schedule, and importing it again changes nothing") imports it into an existing project twice, all 166 "No change" the second time.
  Into the project its own project import created, checked by hand in plan item F1: 166 "No change", 0 new, 0 updates (`docs/plans/project-mpp-import-report.md`).
- [x] Reverting the project import archives the project and leaves nothing behind.
  Proven by `apps/api/test/project-imports.test.ts` ("reverts the commit ...", "refuses to revert once something else was added ..." and "refuses to revert once a BOQ item it created was edited ...") and on screen by `e2e/project-import-wizard.spec.ts` ("creates a project from a schedule file, then reverts it", which first sees the revert refused while a draft item holds a rate set in the grid).
- [x] By hand in the browser: create a project from `project.mpp`, check every page banner and the setup widget for pixel issues, fill the gaps and watch them clear.
  Done in plan item F1 on the merged branch; the report is `docs/plans/project-mpp-import-report.md` (not in `docs/samples/`, which is gitignored), and its fixes are follow-up item P4.
