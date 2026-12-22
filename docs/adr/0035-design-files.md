# ADR 0035 - Design files: versions, a review status per version, and a project freeze

Date: 2026-12-17.
Status: accepted.

## Context

Drawings and specifications are issued, reviewed, changed and finally frozen before the BOQ is priced and work starts (domain model 16).
RDash, the reference product, keeps them in folder tabs; each file has versions V1 to Vn with a status (Draft, Reviewed, Approved, Rejected, Client Rejected), comments, and a project-level Design Freeze.
Its role grid gives separate rights to approve, reject, mark reviewed, mark client rejected and freeze.
The version chain, who may decide and what a freeze locks are expensive to change once customers hold their drawing history.

## Decision

- **A file is a chain of versions.** `design_files` holds the name, type and folder; `design_versions` holds the bytes, and the status.
  A file's status is its latest version's.
  Older versions keep their status as record and cannot be decided.
- **Five statuses on a version:** `draft`, `reviewed`, `approved`, `rejected`, `client_rejected`.
  Review is optional.
  Client rejection is recorded against an approved version with a note; a client's approval is not a status (shortcut 150).
- **Maker-checker without the approval engine,** as for snags (ADR 0033): the uploader of a version cannot review, approve or reject it, whatever their role.
  One check by one person needs no configurable workflow.
- **RDash's five approval rights fit our seven actions** (ADR 0019) like this: `design` create uploads files and versions, edit renames and moves, delete deletes, approve marks reviewed, approves and marks client rejected, reject rejects.
  Freezing is a second module, `design_freeze`, because a role that approves drawings is often not allowed to lock the project.
- **Freeze is a project state, kept as history.** `design_freezes` has a row per freeze with who froze and, once reopened, who reopened and why.
  It needs every file's latest version approved.
  While frozen nothing is uploaded, decided, moved or deleted; the way out is a reopen with a note.
  The design status (pending, in review, frozen) is derived, not stored.
- **Bytes go straight to object storage** with a signed link, like photos (ADR 0008), but are not images: the content type comes from the extension on an allowlist (never the browser; no SVG or HTML), the size is checked after the upload, and only PDF and PNG, JPEG or WebP are served inline.
- **Assignment is a task** (ADR 0022): a new version gives the reviewer a task, a rejection gives the uploader a rework task.
  Notifications and emails come from tasks unchanged, so there are no new notification kinds.
  These tasks are managed by the file (`managed_by = design`, ADR 0034): they follow the version, are not closed by hand, and carry the file name when it is renamed.
  A review task is done by the decision; a task a new version replaces is cancelled, not done.
- **History is appended, never overwritten:** `design_events`.

## Consequences

- Deleting a file removes its bytes, comments and history, and cancels its open tasks (those made by hand on it too), which stay on record; a design that was frozen once can be reopened and edited, with the freeze history kept.
- Comments belong to the file, not to one version, and there are no pins yet (shortcuts 148 and 149).
- Upload rows that are never completed are ignored by every list and removed when the same file next gets a version, or with the project.
