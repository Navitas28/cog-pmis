# Backlog - Paying back the shortcuts

Plan for paying back the remaining entries in `shortcuts.md`, in order.
`shortcuts.md` stays the source of truth for what each shortcut is; this file says when and how each one is paid back.
When an item is done, remove the paid-back rows from `shortcuts.md` and tick the item here.

Ordering rules:

- Items marked **Must-have before the first customer** come before every item that is not, whatever their phase.
- Items that need no product decision and remove risk come first.
- Shared foundations (settings, approval engine) come before the features that use them.
- Within the money track, records come before the reports that read them.
- An item does not start until its dependencies are done and its decisions are answered.

Each item lists the shortcuts it pays back, its dependencies, the decisions it needs from the product owner, and acceptance checks in the style of `roadmap.md`.

## Phase A - Infrastructure, security and quick wins

No product decisions, except where noted.

### A1. Verified TLS to the database

Done.
Pays back 9.

- Ship the Supabase root CA certificate in the repo (it is public) and verify the server certificate.
- The certificate path is a setting, so another managed Postgres can be used later.

Acceptance:
- The API connects to Supabase with `rejectUnauthorized: true` and the pinned CA.
- Pointing the API at the same host with a wrong CA fails to connect with a clear error.

### A2. Dedicated end-to-end stack

Done.
Pays back 7.

- `npm run e2e` creates a fresh `pmis_e2e` database on the local Postgres, migrates and seeds it, and starts its own API and web servers on separate ports (Playwright `webServer`).
- Photos go to the local S3 server, never to the production bucket.
- `db:clean-tests` and the E2E-, E2R-, E2T- project code convention are removed.

Acceptance:
- `npm run e2e` passes with no dev server running and writes nothing to Supabase or the `cog-pmis` bucket.
- Two consecutive runs pass without manual cleanup.

### A3. Demo-only tools

Done.
Pays back 24.

- Tenants get a `demo` flag.
- "Simulate Photon" is shown and accepted by the API only for demo tenants; other tenants get 404.

Acceptance:
- As a project manager in the demo tenant, "Simulate Photon" works.
- In a non-demo tenant the button is absent and `POST .../observations/sample` returns 404.

### A4. Demo photos

Pays back 30.

- The seed uploads a small set of geotagged site photos into object storage, attached to progress entries on both demo projects.

Decision: photo source (product owner's own site photos, or licensed stock images).

Acceptance:
- After `npm run db:seed`, both demo maps show photo pins with thumbnails that open the full image.

### A5. Licensed satellite imagery

Pays back 23.

- Configuration only: set `VITE_MAPTILER_KEY` in the production `.env`.

Decision: MapTiler account and key (or another licensed provider).

Acceptance:
- With the key set, the satellite base map loads from MapTiler and the attribution shows MapTiler.

### A6. Production safety before the first customer

**Must-have before the first customer.**
Pays back 114, 115, 118, 119.

- A `pg_advisory_lock` on a fixed key around the whole migration run, on the direct connection (114).
- Security headers on everything the API serves (content security policy, `X-Content-Type-Options`, `Referrer-Policy`, frame protection, HSTS), and compression chosen after measuring transfer sizes (115).
- The API refuses to start in production without `DATABASE_URL`, `S3_BUCKET` and the S3 credentials (118).
- `keepAliveTimeout` 65 seconds and `headersTimeout` 66 seconds on the HTTP server (119).

Acceptance:
- Two migration runs started together: the second waits, then reports nothing to apply.
- The served `index.html` has a CSP that blocks an inline script injected for the test, and the app, its maps and photo uploads still work.
- With `NODE_ENV=production` and no `S3_BUCKET`, the API stops at start with a message naming the variable.
- A load test through Railway's domain with idle gaps between requests shows no 502.

### A7. Image upkeep and converter isolation

Pays back 113, 116, 117, 120, 121, 122.

- Node 24 in the images and for development before 2027-04-30 (116).
- Renovate or Dependabot for base images and npm; a CI image build with SBOM, provenance and a vulnerability scan (120).
- Memory measured under photo load; jemalloc only if it grows; sharp's extra builds removed once npm filters them (117).
- The converter's container hardening restored on a platform that allows it, or an egress block on Railway when offered (113).
- A production environment with its own Supabase project and bucket in Singapore (`ap-southeast-1`), next to the app in Railway's Singapore region (121).
- An explicit `DATABASE_TLS=disable` opt-in for a Postgres on a private network without TLS, refused for Supabase hosts (122).

Depends on the first deployment (ADR 0030).

Decided 2026-12-15: the converter's weaker isolation on Railway (113) is accepted until customers who are not fully trusted are onboarded or a security review asks; then the converter moves to Fly.io machines or Cloud Run with a read-only root and network locks, called over HTTPS with a shared key.

Acceptance:
- The images build and pass the end-to-end run on Node 24.
- A pull request bumping a base image digest is opened automatically, and the CI image build fails on a fixable critical finding.
- The converter, run with the hardening flags, converts the sample `.mpp`, and a file that tries to write outside `/tmp` or open a socket fails.
- In the production environment the app, database and bucket are all in Singapore, and none of them is shared with development.
- With `DATABASE_TLS=disable` the API connects to a Postgres on a private host without TLS, and the same setting with a Supabase host stops the API at start.

## Phase B - Settings

One settings model and one settings screen pay back several shortcuts.

### B1. Tenant and project settings

Done (ADR 0010).
Pays back 21, 25, 26 and 16.

- A typed settings model with tenant defaults and project overrides, validated by zod schemas in `packages/shared`.
- Settings screen for admins (tenant) and project managers (project).
- Settings moved out of constants and columns:
  - AI variance threshold and AI confidence threshold (21).
  - Period kind and close day (25), applied from the next period; closed periods never change.
  - Behind-target threshold, project status thresholds and the variance reason list (26).
  - Date format for text dates in schedule imports (16), with the import preview showing how each date was read.
- Every settings change is in the audit log.

Acceptance:
- Change the AI variance threshold on one project; the variance flag on that project follows it, other projects keep the tenant default.
- Set a monthly period with close day 25; the next open period ends on the 25th, and closed periods are unchanged.
- Add a variance reason; it appears in the period review.
- Import a schedule with month-first text dates after setting that format; the preview shows the dates read correctly.

### B2. Integrations screen

Done.
Pays back 22.

- Admins list, create and revoke API keys in the settings screen.
- The secret is shown once at creation; the list shows prefix, name, created and last used.

Acceptance:
- Create a key in the screen, post an observation with it, see "last used" update, revoke it, and the next post returns 401.

### B3. Company item categories and stage lists

**Must-have before the first customer.**
Decided by the product owner after the first real customer test: fixed lists do not fit real BOQs.
The masonry list includes plaster, but plaster is often a BOQ item of its own; tiling and waterproofing have no list at all; road work has none either.
Pays back 89.

- Item categories, their stage lists and the stage weights become company settings per vertical (ADR 0010), validated by zod schemas in `packages/shared`.
  The vertical pack lists stay as the defaults a new company starts with.
- Each category has a key, a label and an ordered stage list; each stage has a key, a label and a weight, and the weights of a list sum to 100%.
  Each vertical keeps a default list for items without a category; road work gets categories and lists too.
- A category or stage that an item or a progress entry uses is retired, not deleted, like variance reasons, so recorded entries keep their names.
- Frozen per project: a project follows its company's lists until its first progress entry by stage; then the lists are copied to the project and frozen there, so recorded stages keep their meaning and percents never move after the fact.
  Company changes apply to projects without stage progress; a frozen project shows that it is frozen and since when.
- Company settings, Progress stages becomes editable for admins: add, rename, reorder, reweight and retire categories and stages, per vertical, with the weight check shown as you type.
- Validated import: the BOQ import and the item editor match a category against the company list (key or label, ignoring case); the dry run lists unknown categories and saves nothing until each is mapped to one or added in settings.
  BOQ templates and exports list the company's categories.
- Cost loading curves per category (`costCurvesByCategory`) and the stage lists name the same categories.
- Every change is in the audit log; the domain model (9.2, 12.3) and ADR 0010 are revised, or a new ADR is written for the per-project freeze.

Depends on B1 and F1 (both done).
Decisions: see the table at the end (B3).

Acceptance:
- As an admin, add a "Tiling" category with stages Bedding 40%, Tiles laid 50%, Grouting 10%; a BOQ import with "Tiling" in the category column assigns it, and progress by stage on a tiling item converts to percent by those weights.
- Take plaster out of masonry (Blockwork 100%) and add a Plaster category; a project with no stage progress follows the new lists, a project with stage progress keeps the old ones and none of its percents change.
- A list whose weights do not sum to 100% cannot be saved, and the message says by how much it is off.
- Add a "Drain" category with its own stages for road work; a road item in it records progress by those stages instead of Started / Completed.
- An import naming an unknown category shows it in the dry run and saves nothing until it is mapped or added.
- Retire a category that items use; those items keep it and show it as retired, and new items cannot pick it.
- Another company's lists are unchanged.

## Phase C - Money track

Roadmap stretch 1 to 3, reordered so the approval engine comes first, because variations, bills and BOQ confirmation all need it.
Read ADR 0004 first.
New terms (variation, running bill, measurement book entry, approval) go into the glossary before code, and the engine gets an ADR.

### C1. Approval engine

Done (ADR 0011).
Pays back 4; adds shortcut 40 for hold, delegate, parallel steps, escalation timers and withdrawing.

- One generic engine for every approvable record (domain model 17): workflow definitions per tenant and record type, sequential steps, approver by role or person, amount thresholds.
- Actions: approve, reject, request changes.
  Hold, delegate, parallel steps and escalation timers come later and are recorded as shortcuts if left out.
- Each pending step creates a task for its approvers, so approvals show in "My tasks".
- BOQ confirmation goes through the engine instead of the direct status change.

Decision: default workflow for BOQ confirmation (one step by project manager, or two steps with director).

Acceptance:
- Submit the building BOQ for confirmation; the approver sees it in "My tasks", approves it, and the items become Confirmed.
- A rejection with a comment returns the BOQ to Draft and the comment is in the history.
- The person who submitted cannot approve their own submission.

### C2. Variations

Done (ADR 0012).
Pays back 10, 11, 12 and 8; adds shortcuts 45 to 47 for the variation reason list, downstream variations and the valuation of rate changes.
Decision taken: allocations and progress may run ahead on lines of a submitted variation, flagged "ahead of approval"; nothing on a pending line is billed until approved.

- Original and current quantity and rate on BOQ items; current is original plus approved variation lines.
- Migration: each existing item's quantity and rate become its original values; no history variations are created.
- Variation with lines (quantity change, rate change with effective date, new non-tendered item), going through the approval engine, with proposed and approved values kept.
- Confirmed items cannot be edited, deleted or set back to draft; they change or are cancelled only through a variation.
- BOQ re-import on a confirmed BOQ produces a draft variation instead of overwriting; on a draft BOQ, an explicit "replace" mode creates a revision record.
- Reports: original, approved, pending, rejected and revised contract value.

Depends on C1.
Decision: whether allocations and progress may run ahead on a submitted variation (open question 11).

Acceptance:
- Edit quantity on a confirmed item: the screen offers "raise variation" instead of saving.
- Raise a variation with a quantity change and a new item, approve it; current quantity, revised contract value and the item position view update, and the original values are unchanged.
- Cancel a confirmed item through a variation; it shows as Cancelled and is never deleted.
- Re-import the BOQ with changed quantities after confirmation; a draft variation with those lines is created.

### C3. Measurement book and running bills

Done (ADR 0013).
Pays back 13 and part of 27 (measured quantity); adds shortcuts 50 to 53 for tax on bills, vendor bills, photos on measurements and lump-sum billing.
Decisions taken: the default certification reasons list (a tenant setting), and received for inflow and paid for outflow as the default actual cash basis (open question 9).

- Measurement book entries per allocation with dimensions, maker-checker approval through the engine.
- Payment terms on contracts (credit days, retention and release, advance and recovery), copied to each bill.
- Cumulative running bills from approved measurements: up-to-previous, this bill, up-to-date; claimed and certified quantity per line with a reason.
- Receipts and payments link to the bill they settle.
- Seed: measurements, two bills and receipts on both demo projects.

Depends on C1 and C2.
Decision: default reasons list for short certification, and the default actual cash basis (open question 9).

Acceptance:
- Record and approve measurements, create bill 1, certify less than claimed on one line with a reason; bill 2 carries the uncertified quantity forward.
- Record a receipt against bill 1; receivable and the money position update.
- Reported, measured and certified columns in the item position view match the records, and "certified more than measured" is flagged.

### C4. Schedule calculation

Done (ADR 0014).
Pays back 15.
Placed here because the cash forecast (C5) needs projected dates.

- Forward and backward pass over all four dependency types with lag, on working calendars (Gantt-quality calculation in the API, unit tested against known networks).
- Activity actual start and finish set from progress; projected dates and delay per activity; slack and critical path.
- The schedule screen shows projected bars against baseline, delay and critical activities.
- ADR for the calculation (calendars, constraints, how actuals override planned dates).

Decision: working calendar defaults (six-day week, holidays per tenant).

Acceptance:
- Record progress late on an activity; its projected finish and every successor's projected dates move, and project projected finish and delay update.
- A known test network gives the expected slack and critical path.

### C5. Cash forecast from terms and projected dates

Done (ADR 0015).
Pays back 20; adds shortcuts 60 to 62 for outflow without vendor terms, the monthly billing cycle and retention releases without receipts.
Payment terms gain certification days (default 14).

- Forecast from projected dates (C4) and payment terms per bill (C3), with the basis per line (certified, billed, measured not billed, planned).
- Retention deducted per bill and released on its release dates.

Depends on C3 and C4.

Acceptance:
- Raise credit days on the contract for future bills; the forecast inflow shifts by that many days, past bills do not change.
- Delay a schedule activity; its remaining inflow moves to the projected months.
- Every forecast line shows its basis.

### C6. Cost loading curves

Done (ADR 0005 addendum).
Pays back 14.

- Front-loaded, back-loaded and S-shaped curves per activity or item category, and a weight per allocation-activity link.
- Takes effect at the next baseline freeze; frozen baselines never change (ADR 0005).

Acceptance:
- Set a front-loaded curve on an activity and freeze a new baseline; its planned value is front-loaded, the earlier baseline's curve is unchanged.

### C7. Period snapshots and report

Done (ADR 0017).
Pays back the rest of 27.

- Activity snapshots next to allocation snapshots, with measured quantity from the measurement book.
- Period report generated from the snapshot as PDF, in an internal version and a customer version without cost data.

Depends on C3 and C4.

Acceptance:
- Close a period; download both report versions; the customer version contains no rates, amounts or margins.
- Regenerating the report of a closed period gives the same figures after new entries are recorded.

## Phase D - Progress and AI

### D1. Range corrections

Done (ADR 0018).
Pays back 17.

- A correction can remove coverage over a chainage range and layer, with a reason; coverage is computed from additions minus removals.

Acceptance:
- Record 2+000 to 3+000, then remove 2+500 to 3+000 with a reason; the map and quantity show only 2+000 to 2+500 covered, and both entries stay in the history.

### D2. Range-aware and placed AI observations

Done (ADR 0006 revisions 1 and 2).
Pays back 19 and 31.

- Observation contract (ADR 0006 revised): optional observed range, optional `activityId`, optional GPS position of the frame.
- Accepting an observation on linear work adds or removes coverage over the observed range (uses D1).
- Observation overlay on the road and building site maps from GPS, falling back to chainage.

Depends on D1.
Decision: agreement with the Photon team on the new optional fields.

Acceptance:
- Post a range observation that disagrees with site coverage, accept it; coverage over that range changes with source "AI accepted".
- An observation with GPS and no chainage shows on both map types at its position.

## Phase E - Identity and access

### E1. Phone OTP

Done (ADR 0016).
Pays back 1; adds shortcut 68 for people management (phones and admin passwords are set by the seed or in the database).

- Phone OTP login through an SMS provider adapter (MSG91); password login stays for tenant admins only, as a fallback.
- Rate limits on OTP requests and verification, kept in the database.
- No single sign-on: Google and Microsoft sign-in are not wanted.

Decisions: SMS provider MSG91 with DLT registration; no SSO; password login for tenant admins only.

Acceptance:
- Log in with phone and OTP; a wrong OTP five times locks the attempt.

### E2. Configurable roles and field visibility

Pays back 2.

- Roles as data: module actions (view, create, edit, delete, approve, reject, export) and field visibility from metadata sensitivity tags (domain model 5).
- Seeded roles reproduce today's three roles exactly.
- Field visibility is enforced in the API, so screens, exports and reports follow it.

Depended on F1 for field sensitivity tags; built ahead of it with a small sensitivity registry in `packages/shared` that F1's entity definitions absorb (ADR 0019).

Acceptance:
- Create a role without cost access; a user with it sees no rates or amounts in screens, Excel exports or reports.
- Remove "approve" from the project manager role; that user no longer gets BOQ approvals.

Done (ADR 0019).

## Phase F - Breadth

### F0. Background jobs and email

Pays back 71.

- pg-boss jobs inside the API process, with the `pgboss` schema installed by `db:migrate` and locked down for Supabase.
- An email port with SMTP (nodemailer) and development adapters; Mailpit for development and tests.
- One-time code SMS sent as a job, with the code sealed by AES-256-GCM under `JOBS_ENCRYPTION_KEY`; sends survive restarts and retries stop once the code is used, expired or replaced.

Shared foundation for F1 (background imports) and F3 (email and reminders).

Done (ADR 0020, ADR 0016 revised). Shortcut 72 added (no admin view or alerts for failed jobs).

### F1. Metadata-driven Excel import and export

Pays back 5.

- Entity definitions (domain model 20.1) drive import, export and templates for BOQ items, allocations, activities, locations and parties.
- Business-key matching, dry-run summary, background jobs for large files, import log with batch revert.
- The current BOQ and schedule importers are rebuilt on it, with no behaviour lost.
- Field sensitivity tags move onto the entity definitions, replacing the registry E2 built (`packages/shared/src/sensitivity.ts`, ADR 0019), and every export, including the E2 BOQ export, is built from them (pays back 70).

Acceptance:
- Import, re-import (updates, no duplicates) and export each entity; a batch revert removes an unused import.

Done (ADR 0021 and its addendum): entity definitions, exports and templates for all five entities, the import engine with saved mappings, dry run, background jobs, import log and batch revert, and the BOQ and schedule importers rebuilt on it (MS Project XML included). Shortcuts 74-77 and 85-86 added; the grid editor of domain model 20.4 is recorded as shortcut 87.

### F2. BOQ tree grid

Pays back 6.

- Real tree rows with expand and collapse, roll-up totals and virtualised rendering for 10,000 rows.

Decided: custom tree grid on AG Grid Community, no Enterprise licence (ADR 0001 addendum).

Acceptance:
- A 10,000-row BOQ expands, collapses and scrolls smoothly; parent totals equal the sum of children.

Done (ADR 0001 addendum). Shortcut 78 added (every edit refetches the whole BOQ).

### F3. Tasks, comments and notifications

Pays back 28.

- Tasks and comments on any entity, with mentions; reminders until a task closes; in-app and email notifications.
- Task screen with filters (mine, overdue, by project).

Decided: v1 channels are in-app and email; email goes through a provider-agnostic port with an SMTP adapter (ADR 0020). WhatsApp is shortcut 79.

Acceptance:
- Comment on a BOQ item mentioning a user; they get an in-app and email notification and can turn the comment into a task.
- An overdue task sends a reminder.

Done (ADR 0022). Shortcuts 79 (no WhatsApp), 80 (plain-text comments) and 81 (fixed daily reminders) added.

### F4. Full home screens

Pays back 29, once the records it reads exist.

- Director: approvals waiting (C1), portfolio cash flow vs budget and money position from bills (C3, C5), cost overrun risk.
- Project manager: target line on the S-curve, milestones, my tasks only, hindrances.
- Widgets as configuration (domain model 19).
- NCR and snag risks need the quality and snag modules (roadmap stretch 6 and 10); until then they stay a recorded shortcut.

Depends on C1, C3, C5 and F3.

Acceptance:
- Each home screen figure matches the corresponding report for the same date.

Done (ADR 0023). Shortcuts 82 (NCR and snag risks), 83 (milestones inferred from one-day activities) and 84 (no hindrance register) added.

### F5. Site engineer home screen

Pays back 112.

- A third home screen in the widget catalogue for the site engineer: today's work list for their assigned locations, pending inspections and their tasks (domain model 19).
- A site engineer lands on it instead of the Portfolio.
- Pending inspections need the quality module (roadmap stretch 6); until then the widget is left out of the catalogue.

Depends on F4.

Acceptance:
- A site engineer signs in and lands on their work list, which shows the work planned today on their locations and their open tasks.
- The director and the project manager still land on their own home screens.

## Phase G - Schedule files and incomplete projects

Follows the project import and data gaps work (`docs/plans/project-import-and-data-gaps.md`, ADR 0025 and ADR 0026), which added shortcuts 90-102.
Read both ADRs first.

### G1. Schedule fidelity

Pays back 83 and 86 (part of 86 is paid by the schedule document, which carries durations and lags in hours with each calendar's hours per day).

- A milestone flag on activities, read from MS Project's `Milestone` field, P6's milestone activity types and an Excel column, and set on the schedule screen; home milestones use the flag.
- Durations and lags in working days of the project calendar for every format, and the outline from outline numbers when WBS codes are not dotted.

Depends on the converter and the schedule document (ADR 0025).

Acceptance:
- A one-day task without linked work is not a milestone unless flagged; a zero-length MS Project milestone and a P6 finish milestone import as milestones.
- An MS Project file on a five-day, 8-hour calendar and a P6 file on a 10-hour calendar give the same working-day durations and lags as their own tools.
- An MS Project file with custom WBS codes that are not dotted imports with its outline.

### G2. Better project import classification

Pays back 92 and 93.

- Location words in every label language of the vertical pack and the tenant.
- Suggested corrections for near-duplicate locations and typos, accepted or rejected in the preview.
- Role suggestions learnt from the company's earlier project imports.
- A floor range task links to every floor in the range, split by link weight; the preview asks where BOQ items with no tower go.

Depends on the project import (ADR 0026) and first feedback from real customer files.
Decision: whether role suggestions may learn across projects of one company (proposed: yes, never across companies).

Acceptance:
- "Ground floor to Second floor" links to three floors with equal weights.
- "Tird floor" shows "Third floor" as a suggested correction, and accepting it merges the node.
- A second import of a file shaped like an earlier one starts with the roles the user chose then.

### G3. BOQ merge by context

Pays back 91.

- Pairing of Excel items with draft items uses the parent and location context, not the item name alone.
- One draft item can pair with several Excel items, or several draft items with one.
- Pairings are remembered per project, so a revised BOQ merges without pairing again.

Depends on the BOQ Excel merge after a project import.

Acceptance:
- Two Excel items named "PCC 1:4:8" under different parents pair with the matching draft items without manual pairing.
- A revised BOQ Excel imported into the same project needs no manual pairing for items paired before.

### G4. Tasks for open gaps

Pays back 90.

- A setting per gap rule: days a gap may stay open before it becomes a task, and the role it goes to.
- The task closes by itself when the gap clears; reminders follow the task rules (ADR 0022).

Depends on F3 (done) and the data gaps (ADR 0026).
Decision: default days and roles per rule.

Acceptance:
- A project with BOQ items with no rate for longer than the set days gets one task for the role set on the rule, and entering the rates closes it.

### G5. Schedule export and P6 depth

Pays back 94, 95 and 96, in that order, each when a customer needs it.

- `POST /export` on the schedule converter writing MSPDI, XER or PMXML from the project's schedule, and sync adapters with declared field ownership (domain model 21).
- A P6 adapter on its API for user baselines BL1 to BL3; activity steps as stage lists, expenses as cost, resources with rates and assignments, cross-project links; several projects of one file imported together.
- A GraalVM native image of the converter, once it runs on a function platform.

Depends on the converter (ADR 0025).
Decision: which customer drives which part, and whether two-way sync is wanted at all.

Acceptance:
- A schedule exported as XER opens in P6 with the same activities, links and dates; importing it back shows every activity as "No change".
- The native image converts the golden files to the same output as the JVM service.

### G6. Archived projects and building floors

Pays back 99 and 100.

- Reverting a project import clears the archived project's schedule calendar override, and the company settings check skips archived projects.
- The "Floors by tower" widget also draws floors that sit directly under a building.

Depends on the project import (ADR 0026).

Acceptance:
- After a revert, removing the company calendar the import added names no archived project.
- A project created from `project.mpp` shows its floors in the widget.

### G7. Revert guard for batches committed before migration 0039

Pays back 101.

- At deployment, fill `committed_values` of the create rows of committed batches from their records as they are, so every revert compares every input field.

Depends on the revert guard for created records (domain model 20.2).

Acceptance:
- A batch committed before migration 0039 whose draft BOQ item was given a rate after the backfill refuses its revert, naming the item.

## Phase H - 3D space beyond the questions

Follows 3D space Phase A (`docs/plans/3d-space-phase-a.md`, ADR 0027), which added shortcuts 103-111.
Read ADR 0027 and domain model 18.2 first.
Order: H1 before H2, because customers hold mostly 2D drawings; H3 to H5 when a customer needs them.

### H1. 2D CAD plans (DWG and DXF)

Pays back 107, 110 and the DWG and DXF part of 108.

- Upload a DWG or DXF as the customer has it; DWG is converted to DXF server-side in a background job (ADR 0020), so nobody exports anything.
- One plan per floor, or one typical plan applied to a range of floors.
- The user picks the drawing units and two reference points (for example grids A1 and D4) so every floor lines up on the same origin.
- Closed polylines and hatches become zones, named from text labels; a mapping screen links layers and zones to location nodes, and unmapped layers stay as reference.
- Zones write `node_shapes` with source `dxf`; the plan lines are drawn on their floor slab in the 3D space.
- Footprints with holes (courtyards, light wells) from the plans, and from the setup drawing, are extruded with their holes.
- The files are stored as documents with a model mapping (CAD layer or zone to node).

Depends on Phase A, background jobs (F0, done) and object storage (ADR 0008).
Decision: the DWG converter (ODA File Converter or LibreDWG), after a licence check, recorded in an ADR.

Acceptance:
- A floor plan DWG uploaded for floors 1 to 9 shows its zones on every one of those floors, lined up with the tower footprint.
- A zone mapped to a unit node is selectable in 3D and its panel shows that unit's allocations.
- Answering the building questions again leaves `dxf` shapes unchanged.

### H2. 3D models (IFC), optional

Pays back the IFC part of 108.

- Import an IFC model: storeys map to floor nodes, spaces to zones, by name with a confirm step; elements carry quantities for later BOQ checks.
- An IFC file can create the location tree for a new project, through the project import (ADR 0026).
- Shapes are written with source `ifc`; the model is stored as a document with a mapping from IFC GUIDs to nodes.

Depends on H1 (model mapping and the documents it uses).
Decision: which customer drives it, and whether elements (not only storeys and spaces) are drawn.

Acceptance:
- A sample IFC with 10 storeys maps to 10 floor nodes, and the 3D space draws the model's storeys in place of the generated floors.

### H3. Road corridor depth

Pays back 103, 104, 109 and 111.

- Cross-section templates by chainage range (widenings, tapers, junction flares, pavement design changes), prefilled from typical cross-section drawings or a corridor model (LandXML, Civil 3D).
- Structures (culverts, bridges, junctions) as location nodes with their own shapes and panels in the corridor.
- Bevel or round joins with inner-edge clipping in the corridor sweep, so tight bends and hairpins draw clean ribbons.
- Long alignments (past about 50 km) split into tiles with their own origins, or an Earth-centred frame, so the corridor stays on its map position.

Depends on Phase A, and on H1 for reading cross-section drawings.

Acceptance:
- A road with a widening from 7 m to 10.5 m between 4+000 and 4+200 draws the taper, and coverage still colours by chainage.
- A culvert node at 6+350 is drawn across the corridor and opens its panel.
- The seeded U-turn near 2+000 on SH-17 draws without folded or crossing ribbons, peeled or not.

### H4. AI estimates in the time slider

Pays back 105.

- Each timeline frame carries the AI estimates known at its date, from the observations received up to then.

Depends on Phase A.

Acceptance:
- Scrubbing to a month before an observation was received shows no AI estimate for its allocation in the "AI vs reported" mode.

### H5. Documents in the node panel

Pays back 106.

- A documents tab in the node panel listing the drawings and documents linked to the node and its subtree.

Depends on the documents module (domain model 16).

Acceptance:
- A drawing linked to Floor 3 shows on Floor 3's documents tab and on its tower's.

### H6. Statutory approvals upkeep

Pays back 147 to 153.

- Notifications and tasks when a document is submitted or decided; reminders before due dates and before `valid_until`.
- Status suggested from verified documents; a standard approval list per vertical pack.
- Move onto the approval engine if multi-step verification is needed; fold into the documents module with H5; one hourly sweep job instead of a timer per process.

Depends on Phase F (jobs and notifications).

Acceptance:
- Submitting a document notifies the people who may verify it.
- An approval due in 7 days with no submitted document reminds the project manager.

## Decisions needed from the product owner

| Item | Decision |
|---|---|
| A4 | Source of demo photos. |
| A5 | MapTiler key for production. |
| B3 | Freeze point: the first progress entry by stage on the project (proposed), or project creation. Whether a frozen project may take a company change to a category it has no stage progress on yet (proposed: no, one freeze per project). |
| C1 | Default BOQ confirmation workflow. |
| C2 | Work ahead of variation approval (open question 11). |
| C3 | Short certification reasons; default actual cash basis (open question 9). |
| C4 | Default working calendar. |
| D2 | New optional observation fields agreed with Photon. |
| E1 | Decided: MSG91 (DLT registration in India); no SSO; password login for tenant admins only. MSG91 account, DLT entity, sender id `COGNCT` and OTP template approved on 2026-12-17; codes go by SMS on the hosted environment since then. |
| F3 | Production email provider and SMTP account (the SMTP adapter works with any provider). |
| G2 | Whether role suggestions learn across projects of one company. |
| G4 | Default days and roles for gap tasks. |
| G5 | Which customer needs export, P6 depth or a native image, and whether two-way sync is wanted. |
| H1 | DWG converter (ODA File Converter or LibreDWG), after a licence check. |
| H2 | Which customer drives IFC import, and whether elements are drawn. |
| A7 | Decided 2026-12-15: the converter's weaker isolation on Railway (shortcut 113) is accepted until customers who are not fully trusted are onboarded or a security review asks. |
| All | Deployment target decided: Railway (ADR 0030). Decided 2026-12-15: the Railway deployment is a hosted development environment that shares the existing Supabase project (Seoul) and bucket (Mumbai) with local development, with the cross-region latency accepted (shortcut 121); production with its own project and bucket in Singapore is in A7. |
