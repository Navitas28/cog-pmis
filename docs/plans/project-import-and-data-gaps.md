# Plan: project from schedule file, and data gaps

## Context

Customers already plan in other tools.
The sample `docs/samples/project.mpp` (MS Project binary, 167 tasks, "MPP as per BoQ") has an outline that mirrors the BoQ: trade > BoQ item > Tower > sub-item for excavation, and item > floor-in-name for concrete.
It has links, a baseline and a 5-day calendar.
It has no quantities, rates, costs, custom fields or progress.

Today the schedule import reads only MS Project XML (`apps/api/src/imports/readers/msproject.reader.ts`) into an existing project.
Goals:

1. Accept MPP, Primavera P6 XER, P6 XML (PMXML) and MPX through one converter (MPXJ, Java), returning one neutral schedule format (`ScheduleDocument`).
   Native TypeScript readers for XER and PMXML are ruled out: the P6 semantics (calendars, hour-based durations, activity codes, UDFs, several projects per file, encodings) are what MPXJ already solves, and the npm options are immature.
2. Create a whole project skeleton from one schedule file: project, locations, draft BoQ items, activities, links, baseline, calendar.
3. Let the project stay incomplete, and show what is missing on every affected screen through one shared mechanism ("data gaps").
   Gaps block only the actions where wrong data would cause harm.

## Assumed defaults (confirm before wave 1)

These were open questions in the discussion.
The plan uses the defaults below; changing one only touches the item named.

| Decision | Default | Item |
|---|---|---|
| Name of the concept | "data gap" (glossary), rules are "gap rules" | D0 |
| Hard stops | BoQ submit for approval, bill create and submit, progress record, baseline save | B2 |
| Open gaps create tasks after N days | Not now, recorded as a shortcut | B6 (deferred) |
| Floor range task ("Ground floor to First Floor") | Located at the lower floor | C3 |
| Concrete items with no tower | Allocated at the project root location | C3 |
| Calendar from the file | Working days and holidays taken from the file; a gap warns when it has no holidays | C4, B1 |
| Converter hosting | Stateless Java HTTP service in `docker-compose.yml`, called from the import job (not the request); the same jar has a CLI entry point for other hosting later | A1 |
| Intermediate format | Our own versioned `ScheduleDocument` JSON, not MSPDI XML (MSPDI loses P6 Activity IDs, activity codes, secondary constraints, extra projects, and gives every P6 activity its parent WBS code) | S1 |
| Accepted formats | Allowlist: MPP, MPX, MSPDI, XER, PMXML; Asta and Phoenix only on request | A1 |
| Multi-project files | The user picks one project | A2, C4 |

## Recommended approach

- **Converter.** A small stateless Java service wraps MPXJ and maps its `ProjectFile` model into `ScheduleDocument` JSON, with no business rules.
  MPXJ's own Ruby gem uses the same pattern (Java writes JSON, the host language reads it).
- **One schedule format inside the API.** Plain MSPDI `.xml` uploads are still parsed in TypeScript (no Java needed), but into the same `ScheduleDocument`.
  One builder turns a `ScheduleDocument` into activity rows for the import engine, so every format shares one path.
- **Java is optional at runtime.** When the converter is down or not configured, `.xml` uploads still work; other formats get a clear message ("Schedule conversion is unavailable; upload MS Project XML") and the job retries.
  `npm test` uses committed JSON fixtures, so it needs no Java.
- **Project import.** An orchestrator reads the converted schedule, classifies outline levels into roles (BoQ group, BoQ item, sub-item, location, activity only), and builds tables per entity.
  It then runs those tables through the existing import adapters (`location-import.adapter.ts`, `boq-import.adapter.ts`, `activity-import.adapter.ts`) as normal child import batches.
  This reuses validation, dry run, jobs, import log and revert with no new write paths.
- **Allocations without quantities are not created.**
  Intended placement stays on `activities.link_location` and `activities.link_items`.
  When a quantity is entered later, the allocation is created and matching activities link automatically.
- **Data gaps.** One registry of gap rules in the API.
  Each rule has a key, severity, areas, a count query and a fix link.
  One service serves an endpoint, a server guard and the home widget.
  One web hook and one banner component serve every page.
  Nothing is stored: gaps are always computed from live data.

## Work items and dependencies

Each item is one agent in its own git worktree.
Set `TEST_DATABASE_NAME`, `E2E_*` ports, `E2E_DATABASE` and `E2E_BUCKET` per worktree (see `CLAUDE.md`).
Before wave 1, the uncommitted period work on `main` (migration `0036_period_target_review.sql`) must be committed, so worktrees branch from it and the next migration is `0037`.

### Wave 0 (blocks everything)

**D0. Docs and decisions** - no dependencies.
- New ADR `docs/adr/0025-schedule-converter.md`: MPXJ service, formats, hosting, LGPL note, failure modes.
- New ADR `docs/adr/0026-project-import-and-data-gaps.md`: project import over child batches, outline roles, pending linked work, gap rules, severities, guards.
- ADR 0025 also records: `ScheduleDocument` as the intermediate format and why not MSPDI or MPXJ JSON, the format allowlist, the security controls (see A1), the decision against native P6 readers, the MPXJ bus-factor risk (one maintainer) and its mitigation (pinned version, golden-file tests, LGPL allows a fork), and GraalVM native image as a later option.
- `docs/domain-model.md`: glossary terms (data gap, gap rule, project import, outline role, pending linked work, schedule document, Activity ID, activity code, UDF); a section under schedule import and one under section 20.
- `docs/shortcuts.md`: new rows for deferred parts (B6 tasks, C7 fuzzy merge limits, any classifier limits).
- `docs/roadmap.md`: entry with acceptance checks from the Verification section.

### Wave 1 (all parallel after D0)

**S1. `ScheduleDocument` contract** - depends on D0. Blocks A1 (mapper), A2 and C3; small, do it first in wave 1.
- `packages/shared/src/schedule-document.ts`: versioned types and zod schema (`version: 1`).
- Holds: source format and file name; projects (a file may hold several); WBS nodes (id, parent, code, name); activities (UID, GUID, Activity ID, WBS node, outline number and level, name, summary flag, activity type, planned start and finish, durations in hours, calendar, primary and secondary constraints, percent complete and its type, actual dates); activity codes, their values and assignments; UDF definitions (with type) and values; relationships (type, lag in hours, lag calendar); calendars (working week, hours per day, exceptions); resources and assignments; baselines; reader warnings.
- Durations and lags stay in hours with each calendar's hours per day, so the API converts to working days once (pays back part of shortcut 86).
- Unit tests for the schema on hand-written samples.

**A1. Schedule converter service** - depends on S1 (for the mapper; the HTTP shell can start on D0).
- New `services/schedule-converter/`: Java 21, MPXJ pinned (16.12.x), JDK `HttpServer`, no framework.
- `POST /convert` takes the raw file, returns `ScheduleDocument` JSON; `?format=mspdi` returns MSPDI for debugging only; `GET /health`.
  Errors: 415 for a format outside the allowlist, 422 for an unreadable file, both with a message for people.
- Reads with `readAll` so every project in an XER or PMXML comes through; reader warnings (`getIgnoredErrors()`) go into the document.
- Mapper from MPXJ `ProjectFile` to `ScheduleDocument`, with contract tests against the zod schema (shared JSON Schema exported from S1).
- CLI entry point in the same jar (`convert <in> <out>`), so it can later run as a child process, on Lambda or on Cloud Run without new code.
- Security controls:
  - format allowlist checked with `getProjectReaderProxy()` before reading (keeps SQLite, MDB and zip-based readers out);
  - upload size cap (50 MB) and output size cap;
  - `-Xmx` plus `-XX:+ExitOnOutOfMemoryError` and a restart policy, so a hostile file kills the converter, not the API;
  - wall-clock timeout per request, at most 2 conversions at a time per instance;
  - non-root user, read-only filesystem, no outbound network, files kept in memory or tmpfs and never stored;
  - fuzz tests with truncated and garbage files.
- Dockerfile (multi-stage, jlink runtime); service `schedule-converter` in `docker-compose.yml` on port 9095 with a healthcheck.
- JUnit tests:
  - `docs/samples/project.mpp`: 167 tasks, 126 links, 3 calendars, baseline present;
  - a public MPXJ test XER and PMXML (from the MPXJ repo `junit/data`): Activity IDs, codes, UDFs and SS lags kept;
  - a synthetic 20,000-activity XER converts in under 5 s with `-Xmx256m`.
- Commit fixtures for API tests that must run without Java: `apps/api/test/fixtures/project-from-mpp.json` and a P6 fixture `p6-sample.json`.

**B1. Data gap core** - depends on D0.
- `packages/shared`: `GapSeverity`, `GapArea`, `DataGap` view type, zod schema, message keys with label placeholders.
- `apps/api/src/gaps/`: `gap-rule.ts` (rule interface), `rules/*.ts` (one file per rule, discovered like import adapters with a `RegisterGapRule` decorator), `gaps.service.ts` (`check(ctx, projectId, area?)`, `require(ctx, projectId, action)`), `gaps.controller.ts` (`GET /api/v1/projects/:projectId/gaps?area=`), `gaps.module.ts`.
- First rules: BoQ items with no rate; no quantity or unit; activities with pending linked work; no customer on the upstream contract; no baseline; calendar with no holidays; locations with no allocations.
- Every count filters by `tenant_id` and project.
  A rule about money fields is skipped when the role cannot see them (`can(ctx.access, ...)`, ADR 0019).
- `require` throws a `ConflictException` carrying the blocking gaps, so the web can list them.
- Tests: unit per rule, API test on the seeded projects.

**C1. Derived child batches in the import engine** - depends on D0.
- `apps/api/src/imports/readers/table-json.reader.ts`: reads a JSON file of named tables (rows of cells); not shown in the upload picker.
- `ImportsService.createDerivedBatch(ctx, { entity, projectId, tables, mapping, parentImportId })`: stores the JSON in object storage and creates a batch with the mapping preset, then runs the normal dry run and commit.
- Tests in `apps/api/src/imports/engine.test.ts` style.

**C2. Schema for project imports** - depends on D0. Only item that writes a migration.
- Table `project_imports`: id, tenant_id, project_id (null until commit), source file key, name and reader, converted file key, outline roles (jsonb), calendar (jsonb), status (`uploaded`, `previewed`, `committing`, `committed`, `reverted`, `failed`), summary (jsonb), timestamps, created_by.
- Column `import_batches.parent_import_id` referencing it.
- Migration `0037_project_imports.sql` via drizzle; update `apps/api/src/db/schema.ts`.

**C3. Outline classifier (pure function)** - depends on S1.
- `apps/api/src/project-imports/classify.ts`: input is a `ScheduleDocument` project, the vertical pack (location node types and words) and role overrides.
  Role signals: outline levels, WBS nodes, and activity codes (for example a "Tower" or "Floor" code in P6 files), alongside task names.
  Output: planned location tree, planned BoQ tree (codes from outline numbers, names only), activities with link text, and issues (duplicate group names, near-duplicate location names, tasks that look like BoQ-only lines).
- Location words come only from the vertical pack, never from core code.
- Defaults from the table above for floor ranges and tower-less items.
- Unit tests on the `project.mpp` fixture.
  If A1 has not landed yet, hand-write a reduced fixture that satisfies the S1 schema and replace it once A1 commits the real one.

**C6. Auto-link pending linked work** - depends on D0.
- First read `apps/api/src/schedule/activity-links.ts` to reuse how link text is resolved today.
- When an allocation is created (`apps/api/src/boq/allocations.service.ts` `create`, and `allocation-import.adapter.ts`), link activities whose `link_location` and `link_items` resolve to it, with default weights.
- Audited; reverting the allocation batch removes the links it made.
- API tests.

### Wave 2

**A2. API converter client and reader** - depends on S1 and A1's HTTP contract (can start in wave 1 against a stub).
- `apps/api/src/imports/readers/schedule-converter.client.ts`: `SCHEDULE_CONVERTER_URL` in `apps/api/src/env.ts`, timeout, response validated with the S1 zod schema, clear error when the service is down or not configured.
- `MsProjectReader` parses MSPDI into a `ScheduleDocument` (TypeScript, no Java).
- One builder `scheduleDocumentToActivityTable(doc, projectId)` produces the activity table for the engine.
  New columns: Activity ID, and one column per activity code and UDF.
  Predecessors are keyed by Activity ID, or by UID when there is none, never by a WBS code that many P6 activities share.
  Durations and lags converted from hours to working days with the calendar's hours per day.
- `ConvertedScheduleReader` (`@RegisterImportReader()`, entities `activity`): accepts MPP and other OLE files (`D0CF11E0`), XER (`ERMHDR`), PMXML (`<APIBusinessObjects`) and MPX; converts through the client, then uses the same builder.
- A file with several projects asks the user to pick one (the wizard gets a project step when the document has more than one).
- When the converter is unavailable: `.xml` still works; other formats fail with "Schedule conversion is unavailable; upload MS Project XML" and the job retries.
- API tests use a stub converter and the committed JSON fixtures; one integration test runs against the real service when available.

**B2. Server guards** - depends on B1.
- Call `gaps.require(...)` in `BoqService.submitForApproval` (`apps/api/src/boq/boq.service.ts`), `BillsService.create` and `submit` (`apps/api/src/billing/bills.service.ts`), `ProgressService.record` (`apps/api/src/progress/progress.service.ts`), and baseline save (`apps/api/src/schedule/baseline.ts`).
- API tests: each action refused with gaps, allowed once fixed.
- Seed data must have no blocking gaps (check `npm run db:seed`).

**B3. Web banner and hook** - depends on B1 shared types.
- `apps/web/src/features/gaps/`: `useDataGaps(area)` (TanStack Query key `["gaps", projectId, area]`), `DataGapBanner`, `useGapBlocked(action)` for disabling buttons with a tooltip.
- Banner styles per severity, following the UI theme memory (pastel tiles, violet accent, pill buttons).
- Mutation hooks invalidate the `gaps` key (one helper in `apps/web/src/lib/api.ts`).
- Place the banner on BoQ, billing, cash flow, position, schedule, progress and periods pages; add a "partial" marker on money totals while money gaps are open.
- All words through the label helper (`apps/web/src/lib/labels.tsx`).

**B4. Project setup widget and portfolio badge** - depends on B1.
- New home widget "Project setup" (ADR 0023, `apps/api/src/home/project-home.service.ts`, `apps/web/src/features/project/ManagerWidgets.tsx`): gaps grouped by area, done count, fix links.
- Portfolio list: badge on projects with blocking gaps, reusing the existing "attention" list in `apps/api/src/home/home.service.ts`.

**B5. Fix-link filters** - depends on B1 rule keys.
- BoQ grid filter `missing=rate|quantity|unit`; schedule filter `linked=pending`; locations filter `allocations=none`.
- Routes read the filter from search params (TanStack Router).

### Wave 3

**A4. MPP, XER and PMXML into an existing project** - depends on A2.
- Schedule page import accepts the new extensions (formats come from the readers, `ImportWizard.tsx`), with a project picker for multi-project files.
- e2e: import `project.mpp` into a seeded project; re-import shows every row as "No change".
- e2e: import the P6 sample XER; Activity IDs, activity codes and SS lags show on the schedule.

**C4. Project import orchestrator** - depends on A2, C1, C2, C3.
- `apps/api/src/project-imports/` module.
- `POST /api/v1/project-imports` (file plus project code, name, vertical, optional customer): convert in a job, store the `ScheduleDocument`, classify, return preview.
  A multi-project file returns the project list first; the user picks one.
- `PUT /api/v1/project-imports/:id/roles`: change outline roles per level or branch, return a new preview.
- `POST /api/v1/project-imports/:id/commit`: in a job, create the project by reusing the internals of `ProjectsService.create` (`apps/api/src/projects/projects.service.ts`), set the calendar, then run child batches in order: locations, BoQ items (draft), activities.
  Then save the file's baseline as baseline 1 when the file has one; otherwise the current dates become baseline 1 and the preview says so.
- `POST /api/v1/project-imports/:id/revert`: revert child batches in reverse order, then archive the project when nothing else was added to it.
- The summary stores what was created, skipped or inferred.
- API tests on the fixture.

### Wave 4

**C5. Web wizard "New project from schedule file"** - depends on C4; B4 for the landing widget.
- Entry on `apps/web/src/features/project/NewProjectPage.tsx`.
- Steps: upload, outline roles (tree with a role picker per level, overrides per branch), preview (locations, BoQ items, activities, issues), commit with job progress, land on project home showing the setup widget.

**C7. BoQ Excel merge** - depends on C4.
- A BoQ Excel imported after a project import matches draft items by code.
- When codes differ, a match step pairs items by name similarity, with manual pairing for the rest.
- Matched items get unit, quantity and rate; the related gaps clear.

### Wave 5

**E1. End-to-end flow** - depends on A4, B2-B5, C5, C7.
- `e2e/project-import.spec.ts`: create a project from `project.mpp`; check the money page banner and a disabled "Create bill"; import the BoQ Excel; enter allocation quantities; check that the banner clears and bills are allowed.
- The e2e stack starts the converter service.

**E2. Demo and docs** - depends on E1.
- `docs/demo-script.md` walkthrough, `docs/flow-demo.html` step, `docs/roadmap.md` acceptance ticked.

### Wave 6 (last step, done by the main agent, not delegated)

**F1. Hands-on import of the sample file** - depends on E2 (everything merged on one branch).
- Fresh stack: `docker compose up -d`, `npm run db:migrate`, `npm run db:seed`, `npm run dev` against the local database.
- In the browser, as a company admin, create a project from `docs/samples/project.mpp` through the wizard, the way a customer would.
- Walk every step and record what happens:
  - Upload: time taken, converter errors, messages shown.
  - Outline roles: whether the default roles are right for both branches (excavation with Tower levels, concrete with floors in names); which overrides were needed.
  - Preview: location tree (Tower A-E, Basement to Terrace, LMR), merged duplicates ("Ground floor" vs "Ground Floor"), typos flagged ("Tird floor", "Eleven floor"), the staging line flagged as BoQ-only, counts of BoQ items, activities and links.
  - Commit: job progress, the result on project home, setup widget contents.
  - Every page: banner text, disabled actions, "partial" markers, fix links landing on the right filtered screen.
  - Schedule: dates, outline and links match MS Project (spot-check 10 tasks against the MPXJ dump), calendar and baseline.
- Also import the P6 sample XER into a second project and check Activity IDs, codes, calendars and lags against the MPXJ output.
- Then import `docs/samples/Mantri Flora - Finalised - JMC - 18.05.06.xls` as the BoQ, enter a few allocation quantities, and check that gaps clear and activities link.
- Re-import the same `project.mpp` into the project: every activity shows "No change".
- Revert the project import: the project is archived and nothing is left behind.
- Output: `docs/samples/project-mpp-import-report.md` with what worked, what looked wrong (including pixel-level UI issues), screenshots of key steps, and a list of fixes.
  Fix small issues on the spot; larger ones become backlog entries in `docs/backlog-shortcuts.md`.

### Dependency summary

```
D0 -> S1, B1, C1, C2, C6
S1 -> A1 (mapper), A2, C3
A1 -> A2 -> A4
B1 -> B2, B3, B4, B5
A2 + C1 + C2 + C3 -> C4 -> C5, C7
A4 + B2..B5 + C5 + C7 -> E1 -> E2 -> F1
```

Most parallel point: wave 1 runs seven agents (S1, A1, B1, C1, C2, C3, C6); S1 is small and lands first, A1 starts its HTTP shell and security controls meanwhile, C3 starts on a hand-written fixture.

### Shared file ownership (to avoid merge clashes)

- `apps/api/src/db/schema.ts` and `apps/api/drizzle/`: C2 only.
- `apps/api/src/imports/imports.service.ts`: C1 only. `apps/api/src/imports/readers/msproject.reader.ts`: A2 only.
- `apps/api/src/app.module.ts`: B1 and C4 each add one import line.
- `docker-compose.yml`: A1 only. `apps/api/src/env.ts`: A2 only.
- `packages/shared`: S1 owns `schedule-document.ts`; B1 owns the gap types; C4 adds project import types in a separate file.
- `services/schedule-converter/`: A1 only.

## Out of scope (recorded as shortcuts in D0)

- Durations and lags in working days of the project calendar, and outline from outline numbers for non-dotted WBS (shortcut 86).
- Milestone flag from MS Project (shortcut 83).
- Two-way sync back to MS Project or Primavera (MPXJ writes MSPDI, XER and PMXML but never MPP; a later `POST /export` on the same service fits).
- P6 user baselines BL1 to BL3 (never exported to XER or PMXML), activity steps, expenses, resource rates and cross-project links.
- GraalVM native image of the converter (works in principle, but reflection config must be redone on every MPXJ upgrade).
- Tasks for open gaps after N days (B6).

## Verification

- `npm run check` passes in every worktree before merge.
- Converter: `docker compose up -d`, then `curl --data-binary @docs/samples/project.mpp localhost:9095/convert` returns a `ScheduleDocument` with 166 activities (167 tasks less the project summary task) that passes the zod schema.
- XER check: the P6 sample keeps Activity IDs, activity codes, UDFs and SS lags through to the schedule screen.
- Converter stopped: `.xml` import still works, an `.mpp` upload shows the "conversion unavailable" message.
- API tests: classifier on the fixture gives Tower A-E and floors from Basement to Terrace and LMR as locations, 59 draft BoQ items with no rate (2 trades, 26 items, 31 sub-items; floor lines are locations, not items), 166 activities and 126 links.
- Gap endpoint on that project lists "BoQ items with no rate" as blocking; `POST` bill create returns 409 with the gap list.
- `npm run e2e` runs E1 green, and A4 shows "No change" on re-import.
- Manual pass in the browser at `npm run dev`: create a project from `project.mpp`, check every page banner and the setup widget for pixel issues, fill gaps and watch them clear.
