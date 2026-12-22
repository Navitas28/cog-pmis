# Design module: RDASH parity and build plan

Date: 2026-12-17.
Branch `order-and-client-billing`.
Source: "RDASH - Complete Product Functional Documentation", section 4.4 (pages 18 to 20), the Design rows of the role grid (page 59), feature DES-05/07 (page 54) and workflow WF-03.
Why it works this way: `docs/adr/0035-design-files.md`.
Where it sits in the larger plan: phase 4 of `docs/plans/rdash-parity.md`.

## 1. What RDASH does (Verified in the recording)

| ID | Behaviour |
|---|---|
| DES-01 | Folder tabs with a file count each, a "+" to add a tab |
| DES-02 | File table: name, type, uploaded by, uploaded on, status, size, actions |
| DES-03 | Filters: name search, type, uploaded by, status, uploaded on date, clear |
| DES-04 | Collapsible sub-folders inside a tab, with their own counts |
| DES-05 | Versions V1 to Vn; a badge opens "Previous versions" with each version's uploader, date and status |
| DES-06 | Type tags on a file (chips) |
| DES-07 | Statuses Draft, Reviewed, Approved, Rejected, Client Rejected |
| DES-09 | Viewer: approve and reject, download, comments |
| DES-10 | Comments with mentions, "assign as task", "request for approval", pins |
| DES-11 | "Design Status" chip with history; Design Freeze is a project stage |
| Roles | View per status; Edit: can download, can edit and upload, can delete; Approval: can approve, reject, mark reviewed, mark client rejected, freeze |
| Notifications | design approved, rejected, reviewed, client rejected, freeze, new version uploaded |

Not verified in the recording (we design it ourselves): who may see which status, what exactly freeze checks, how a client approves.

## 2. Mapping onto Cognecto

RDASH is interiors (furniture, sanitaryware).
We build the same structure on our model, with no vertical words in code: a **folder** is a tab, a **file** has a **type** that is free text with suggestions (drawing, specification, model, calculation ...), a **version** is one uploaded revision.

| RDASH | Here |
|---|---|
| Folder tabs and sub-folders | `design_folders`, one level of sub-folder, tab counts are files under the tab |
| File with V1..Vn | `design_files` (numbered DSG-001 per project) and `design_versions` |
| Statuses | `draft`, `reviewed`, `approved`, `rejected`, `client_rejected` on a version; a file shows its latest version's status |
| Design Freeze stage and status history | `design_freezes`, one row per freeze, with who reopened it; the project's design status is derived: pending, in review, frozen |
| Permission grid | Module `design` (view, create, edit, delete, approve, reject) and module `design_freeze` (view, edit). See ADR 0035 for what each action means |
| Comment thread | The existing comments (ADR 0022) on entity type `design_file` |
| Notifications | Tasks for the reviewer and for the person who must rework (ADR 0022 already notifies and emails tasks) |

## 3. Rules

1. Any file type from an allowlist of extensions is accepted up to 100 MB.
   The server derives the content type from the extension, never from the browser.
   Only PDF and PNG/JPEG/WebP open inline; everything else downloads.
2. Uploading a file makes V1 `draft`.
   A new version of a file can be uploaded at any time while the design is not frozen; older versions keep their status and only the latest can be decided.
3. `draft` to `reviewed` (optional step), then `approved` or `rejected`.
   Approve and reject also work straight from `draft`.
   An `approved` version can be marked `client_rejected` with a note.
4. Maker-checker: nobody reviews, approves or rejects a version they uploaded.
   Rejected and client rejected need a note.
5. Freeze needs at least one file and every file's latest version `approved`.
   While frozen, nothing is uploaded, decided, moved or deleted.
   Reopening needs a note and keeps the history.
6. A new version gives the reviewer (an active member with `approve` on `design`, not the uploader, the project manager first) a task.
   Rejection and client rejection give the uploader a task to rework.
   A decision finishes the review task; a new version cancels the tasks it replaces.
   They are managed tasks (`managed_by = design`, ADR 0034): never closed by hand.
7. Every step is an appended row in `design_events`.
8. Deleting a file removes its bytes and comments and cancels its open tasks; it is refused when the design is frozen.
   A folder can be deleted only when empty.

## 4. Database (migration `0006_design.sql`)

New tables: `design_folders`, `design_files`, `design_versions`, `design_events`, `design_freezes`.
All carry `tenant_id` and `project_id` (versions and events through their file), all queries filter by them.
Data change: `roles` of system roles get the new modules (project manager: every action on both; site engineer: `design: view`).
Custom roles are not changed.
Files are stored at `{tenantId}/{projectId}/design/{versionId}/{fileName}`, inside the project prefix, so they are removed with the project.

The same migration widens the check constraint `tasks_managed_by` to allow `design` (ADR 0034), so a version's review and rework tasks are managed by it.

## 5. API (`/api/v1/projects/:projectId/design`)

| Route | Permission |
|---|---|
| `GET /` folders, files with versions, design status | `design` view |
| `POST /folders`, `PATCH /folders/:id`, `DELETE /folders/:id` | edit |
| `POST /files/uploads` (new file and V1) | create |
| `POST /files/:id/versions/uploads` | create |
| `POST /files/:id/versions/:versionId/complete` | create |
| `GET /files/:id` | view |
| `PATCH /files/:id` (name, type, folder) | edit |
| `DELETE /files/:id` | delete |
| `POST /files/:id/review`, `/approve`, `/client-reject` | approve |
| `POST /files/:id/reject` | reject |
| `GET /files/:id/versions/:versionId/content?download=1` | view |
| `POST /freeze`, `POST /reopen` | `design_freeze` edit |

## 6. Web

Route `/projects/$projectId/design` (tabs, sub-folder groups, filters, version badges with previous versions, upload dialog, status chip with history, freeze button) and `/projects/$projectId/design/$fileId` (viewer, version switcher, decision buttons, history, comments).
Menu entry "Design" under Plan.

## 7. Left out on purpose (docs/shortcuts.md 148 to 152)

Pins on drawings, per-status view rights, a separate "mark reviewed" right, client sign-in for client approval, in-browser viewing of 3D models (DXF is drawn, ADR 0036; DWG downloads until the server converts it), thumbnails, notification events per role, comments tied to one version.

## 8. Order of work and acceptance

1. Shared contracts, access modules, labels, entity type.
   Done when `npm run typecheck` shows what else must know the new types.
2. Schema, migration, role update.
   Done when `db:migrate` runs on a fresh database.
3. API service, controller, module, entity refs.
   Done when `apps/api/test/design.test.ts` passes: upload and complete, versions, status flow, maker-checker, tasks, freeze and reopen, tenant isolation, permissions.
4. Web pages.
   Done when the Playwright test `e2e/design.spec.ts` uploads a file, approves it as another user and freezes.
5. Docs: ADR 0035, domain model section 16, shortcuts, demo script.
   `npm run check` passes.
