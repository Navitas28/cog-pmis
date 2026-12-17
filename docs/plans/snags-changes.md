# Snags: code and database changes

Date: 2026-12-16. On the branch `order-and-client-billing`, on top of its commit `969692f`.
Why it works this way: `docs/adr/0033-snags.md` and `docs/domain-model.md` section 15.1.

## 1. Database

One migration: `apps/api/drizzle/0002_snags.sql` (with its drizzle snapshot and journal entry).
It adds two tables, changes no existing table, and updates rows in `roles`.

### New table `snags`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid | primary key |
| `tenant_id` | uuid, required | `tenants` |
| `project_id` | uuid, required | `projects`, deleted with the project |
| `number` | integer, required | per project, shown as SNG-001 |
| `title` | text, required | |
| `description` | text | |
| `location_node_id` | uuid, required | `location_nodes` |
| `spot` | text | exact spot, free text |
| `raised_for` | text, default `own` | `own`, `customer` |
| `boq_item_id` | uuid | `boq_items`, cleared if the item goes |
| `party_id` | uuid | company to fix it, `parties`, cleared if it goes |
| `assignee_id` | uuid | `identities` |
| `due_date` | date | expected date of closure |
| `status` | text, default `open` | `open`, `resolved`, `closed` |
| `resolution` | text | `fixed`, `not_applicable` |
| `resolution_remarks` | text | |
| `resolved_by`, `resolved_at` | uuid, timestamptz | who marked it fixed |
| `closed_by`, `closed_at` | uuid, timestamptz | who checked it |
| `reopened_at` | timestamptz | last send back; a new fix photo must be later |
| `fix_task_id`, `check_task_id` | uuid | `tasks`, cleared if the task goes |
| `created_by`, `created_at` | uuid, timestamptz | |

Indexes: unique (`project_id`, `number`); (`tenant_id`, `project_id`, `status`); (`location_node_id`).

### New table `snag_events` (history, only added to)

`id`, `tenant_id`, `snag_id` (deleted with the snag), `kind`, `note`, `actor_id`, `created_at`.
Index: (`tenant_id`, `snag_id`, `created_at`).

### Data change in `roles` (every company's system roles)

| Role | New `snags` permissions |
|---|---|
| `admin`, `project_manager` | view, create, edit, delete, approve, reject, export |
| `site_engineer` | view, create, edit, export |

Custom roles are not changed.

### Existing tables that now hold snag rows (no structure change)

- `media`, `media_links`: photos, linked as `snag` (the defect) or `snag_fix` (the fix).
- `tasks`: the fix task and the check task.
- `comments`, `notifications`, `audit` records: entity type `snag`.

### Seed data

`apps/api/src/db/seed/snags.ts` adds four snags to WFR-01 and two to SH17-W, without photos or assignees.
The seeded planning engineer role gets `snags: view`.

### Where the migration has run

Only on local databases made for testing and the demo (`pmis_test`, `pmis_test_snags`, `pmis_snags_e2e`, `pmis_snags_demo`).
**Not on Supabase (shared with the hosted environment) and not on the local `pmis` database.**
It runs after that branch's `0001_order_and_client_billing.sql`.

## 2. API

New module `apps/api/src/snags/` (controller, service, report, module). Routes under `/api/v1/projects/:projectId/snags`:

| Method and path | Permission | Does |
|---|---|---|
| `GET /` | view | list with counts |
| `GET /options` | view | people, companies, locations, BOQ items for the forms |
| `GET /report?format=pdf\|xlsx` | export | report, by status or company |
| `POST /` | create | raise |
| `GET /:id` | view | one snag with photos, history and allowed actions |
| `PATCH /:id` | view, then checked per snag | change |
| `DELETE /:id` | delete | delete; a closed one is refused |
| `POST /:id/resolve` | view, assignee or edit | mark fixed |
| `POST /:id/close` | approve, not the person who fixed it | close |
| `POST /:id/send-back` | reject | send back or reopen |
| `POST /:id/photos/uploads` | view, then checked per snag | get upload links |
| `POST /:id/photos/complete` | view, then checked per snag | finish upload |
| `GET /:id/photos/:mediaId` | view | photo |

### Changes to existing API behaviour

| File | Change |
|---|---|
| `tasks/tasks.service.ts` | a snag's own tasks cannot be changed by hand (409) |
| `media/media.controller.ts` | the project upload endpoint accepts progress photos only |
| `media/media.service.ts` | snag photos are reachable only through snag endpoints and are left off the map |
| `locations/locations.service.ts`, `location-import.adapter.ts` | a location with snags cannot be removed, also by reverting an import |
| `common/entity-refs.ts` | snags can have comments, tasks and notifications |
| `common/pdf.ts` (new), `periods/period-report.ts` | PDF font setup moved to a shared file |
| `app.module.ts`, `db/schema.ts`, `db/seed/index.ts` | registration, table definitions, seed |

## 3. Shared package (`packages/shared/src`)

- `snags.ts` (new): statuses, codes, input schemas.
- `access.ts`: module `snags` and the role permissions.
- `collaboration.ts`: record type `snag`. `contracts.ts`: photo types `snag`, `snag_fix`. `labels.ts`: Snag / Snags. `index.ts`: export.

## 4. Web (`apps/web/src`)

- New `features/snags/`: `SnagsPage`, `SnagPage`, `SnagFormModal`, `snag-ui`, `types`.
- `router.tsx`, `components/project-nav.ts`: two routes, Snags menu entry under Execution.
- `components/AppShell.tsx`: menu rows 2 px shorter, so the menu still fits a 900 px high screen.
- `lib/uploads.ts`, `components/media/PhotoViewer.tsx`: now also work with a record's own photo endpoints.
- `features/collaboration/` (`records`, `tasks-ui`, `types`), `features/home/MyTasksCard.tsx`, `lib/types.ts`: snag tasks link to the snag and have no "Mark done".

## 5. Tests and docs

- New: `apps/api/test/snags.test.ts` (8 tests), `e2e/snags.spec.ts`.
- Updated: `apps/api/test/roles-equivalence.test.ts` (13 new endpoints), `e2e/shell.spec.ts` (menu list).
- Docs: `adr/0033-snags.md` (new), `domain-model.md`, `shortcuts.md` (82 updated, 132 to 136 new), `demo-script.md`, this file.

## 6. Test results on `order-and-client-billing`

- Lint and typecheck pass.
- API tests: 1 known failure, `database-tls.test.ts` (Node here words the certificate error differently); 3 skipped; the rest pass.
  `redaction-coverage.test.ts` lists the snag list's `summary.total` as reviewed: it is a count, not money.
- Web and shared tests pass.
- Browser tests run here (snags, menu, collaboration, roles): all pass but one.
  `shell.spec.ts` "on a short screen ...": with the Procurement group and Snags, the project menu no longer fits a 900 px high screen.
