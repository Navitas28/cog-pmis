# ADR 0044 - Statutory approvals

Date: 2026-12-21. Status: accepted.
Amended 2026-12-22: the status follows the documents (the first version left it entirely to people).
Amended 2026-12-23 after review: uploads go to a separate key, replaced documents are settled, and the delete and complete steps are safe against races.
Amended 2026-12-24 after the second review: changes to an approval's documents lock the approval, uploads leave an answered approval alone, and only people who can view the register hear of an approval granted.
Numbered 0044 because 0035 to 0043 are taken on `main` or on open branches.

## Context

Every project needs government approvals and no-objection certificates (NOCs), and the documents behind them: applications, supporting papers and the authority's letters.
Contractors track them in spreadsheets and mail.
We need a register per project, files kept as evidence, and a check by a second person, with access by role.
The generic approval engine (ADR 0011) exists, and the documents module (domain model 16) does not.

## Decision

- **Register per project.**
  `statutory_approvals`: name, authority, status (`not_due`, `not_submitted`, `submitted`, `in_review`, `approved`, `rejected`), due date, a note for the dependency, reference number, approved on and valid until.
  The page shows five figures above the register: total, approved, waiting for approval (submitted or in review), overdue (past the due date and not approved) and rejected.
- **Status follows the documents.**
  A completed upload makes the approval `submitted` (from not due, not submitted or in review).
  An approval the authority has answered, `approved` or `rejected`, keeps its status, so the authority's letter can be filed against it.
  A verification or rejection makes it `in_review` (from not due, not submitted or submitted).
  Deleting the last document of a `submitted` or `in_review` approval makes it `not_submitted` again; verified documents are never deleted, so nothing reviewed is left.
  These changes are audited with source `auto`, as the person whose action caused them.
  `approved` and `rejected` are only ever set by people.
  In the documents drawer, Approve appears once any document is verified, and Reject once any document is rejected and not replaced, for people with edit on the module.
  The status select still allows any change.
  A change reads the approval locked, so two people approving at once give one change and one notification.
  The edit form sends only the fields changed in it, so it never puts back a status that moved while it was open.
  Every change to an approval's documents (complete, verify or reject, delete) locks the approval first, so they run one after the other, always lock in the same order, and the status follows the documents that are really there.
- **Documents per approval.**
  `statutory_documents`, of kind `application`, `supporting`, `authority_letter` or `other`, each with its own reference number (the authority's inward or acknowledgement number).
  PDF, JPEG, PNG or WebP, up to 25 MB.
  The first document can be uploaded in the same form that adds the approval; it takes the form's reference number.
- **Upload as in ADR 0008, to a separate key.**
  The browser gets a signed `PUT` that binds the size and type, for `{tenant}/{project}/statutory/{approvalId}/{documentId}/upload.ext`.
  Completing the upload copies it to `.../{documentId}/source.ext` and checks the copy: its size (HEAD) and its type (first bytes).
  The upload is deleted only once the document is saved, so a retry after a failure partway still finds it.
  No signed link ever writes to `source.ext`, so the file kept as evidence cannot be replaced while the upload link is still valid.
  Completing locks the document row, so a second call, or the sweep, waits and then finds it done.
  Unfinished uploads are swept hourly, and only while they are still unfinished.
  The sweep is housekeeping for every company at once, so its list is not filtered by tenant; each row is deleted by its own tenant, and no request reaches it.
  This is the one exception to the tenant filter rule, shared with the media sweep (`MediaService.sweepPending`).
- **Single-step maker-checker.**
  A second person verifies a document, or rejects it with a comment (required).
  The uploader can never decide on their own document; a database check constraint enforces it as well as the service.
  Uploader, reviewer, time and comment are kept.
  A rejected document is replaced by a new upload linked through `replaces_id`, once.
  Completing a replacement locks the replaced document, so of two replacements started at once only the first is submitted; the second is refused and removed.
  A replaced document shows what replaced it and leaves the document counts.
- **Nothing verified is deleted.**
  A verified document cannot be deleted, and neither can an approval that holds one.
  Both deletes check inside their transaction, so a verification that lands first wins.
- **Role based.**
  Module `statutory`, with the usual actions: `view` lists approvals and opens files; `create` adds approvals, uploads and deletes one's own unverified documents; `edit` changes approval fields; `delete` removes approvals and anyone's unverified documents; `approve` verifies; `reject` rejects.
  Deleting a document takes `create` (own) or `delete` (anyone's), so its route asks only for `view` and the service decides.
  Defaults: project manager every action; site engineer view, create, edit, approve and reject; every other role view only (a data migration gives existing roles `view`).
  Admins can change this per company in Roles settings.
- **Place.**
  The Execution group of the project sidebar.

## Alternatives rejected

- **Build on the approval engine now.**
  One decision per document is enough today; chains, tasks and request-changes would add clicks.
  A document can become an approvable record type later (ADR 0011).
- **Derive the whole status from documents.**
  Real approvals depend on the authority, not on our files: documents move only the early steps, people decide approved and rejected.
- **Wait for the documents module.**
  It has no versions or drawing register yet to share; the register stands alone and can move into it (shortcut 106).
- **Store the file's ETag and compare it later.**
  That only detects a replaced file; the separate upload key prevents it.

## Consequences

- Notifications, in the app (email off by default, each kind switchable in settings):
  - a submitted document tells the people who may verify it on the project, never its uploader, and the admins only when nobody else can;
  - a verified or rejected document tells its uploader, never the reviewer;
  - when one reviewer decides, the other reviewers' "new document" notifications are marked read;
  - an approval added or set as Approved tells everyone on the project who can view the register, except who did it;
  - deleting a document, or an approval with its documents, deletes their notifications.
- Deleting notifications departs from ADR 0022, which keeps every notification as the record of what was sent.
  These point at records that no longer exist, so they would only lead to a missing page; the audit log keeps what happened.
  `NotificationsService.forget` and `markReadFor` do this, for any module that needs it.
- No tasks are made for reviewers; the page also shows a waiting count.
  Shortcuts 171 to 175 list what is left.
- Files are evidence, so verified ones stay for the life of the approval.
- Moving onto the approval engine later needs a migration of the review fields into approval requests.
