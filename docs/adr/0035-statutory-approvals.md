# ADR 0035 - Statutory approvals

Date: 2026-12-21. Status: accepted.

## Context

Every project needs government approvals and no-objection certificates (NOCs), and the documents behind them: applications, supporting papers and the authority's letters.
Contractors track them in spreadsheets and mail.
We need a register per project, files kept as evidence, and a check by a second person, with access by role.
The generic approval engine (ADR 0011) exists, and the documents module (domain model 16) does not.

## Decision

- **Register per project.** `statutory_approvals`: name, authority, status (`not_due`, `not_submitted`, `submitted`, `in_review`, `approved`, `rejected`), due date, a note for the dependency, reference number, approved on and valid until.
  Documents move the status forward on their own: a completed upload makes it `submitted` (from not due, not submitted, in review or rejected), a verification or rejection makes it `in_review` (from not due, not submitted or submitted), and deleting the last document of a `submitted` approval makes it `not_submitted` again.
  These changes are audited with source `auto`, as the person whose action caused them. `approved` and `rejected` are only ever set by people: in the documents drawer, Approve appears once any document is verified and Reject once any is rejected, for people with edit on the module. The status select still allows any change.
  Amended 2026-12-22: the first version left the status entirely to people.
- **Documents per approval.** `statutory_documents`, of kind `application`, `supporting`, `authority_letter` or `other`, each with its own reference number (the authority's inward or acknowledgement number). PDF, JPEG, PNG or WebP, up to 25 MB.
  The first document can be uploaded in the same form that adds the approval; it takes the form's reference number.
- **Upload as in ADR 0008.** The browser gets a signed `PUT` that binds the size and type and uploads straight to storage. The server then checks the size (HEAD) and the type (first bytes) and marks the document submitted.
  Key: `{tenant}/{project}/statutory/{approvalId}/{documentId}/source.ext`. Unfinished uploads are swept hourly.
- **Single-step maker-checker.** A second person verifies a document, or rejects it with a comment (required).
  The uploader can never decide on their own document; a database check constraint enforces it as well as the service.
  Uploader, reviewer, time and comment are kept. A rejected document is replaced by a new upload linked through `replaces_id`.
- **Nothing verified is deleted.** A verified document cannot be deleted, and neither can an approval that holds one.
- **Role based.** Module `statutory`, with the usual actions: `view` lists approvals and opens files; `create` adds approvals, uploads and deletes one's own unverified documents; `edit` changes approval fields; `delete` removes approvals and others' unverified documents; `approve` verifies; `reject` rejects.
  Defaults: project manager every action; site engineer view, create, edit, approve and reject; every other role view only (a data migration gives existing roles `view`). Admins can change this per company in Roles settings.
- **Place.** The Execution group of the project sidebar.

## Alternatives rejected

- **Build on the approval engine now.** One decision per document is enough today; chains, tasks and request-changes would add clicks. A document can become an approvable record type later (ADR 0011).
- **Derive the whole status from documents.** Real approvals depend on the authority, not on our files: documents move only the early steps, people decide approved and rejected.
- **Wait for the documents module.** It has no versions or drawing register yet to share; the register stands alone and can move into it (shortcut 106).

## Consequences

- Notifications, in the app (email off by default, each kind switchable in settings):
  - a submitted document tells the people who may verify it on the project (admins only when nobody else can);
  - a verified or rejected document tells its uploader, never the reviewer;
  - when one reviewer decides, the other reviewers' "new document" notifications are marked read;
  - an approval set to Approved tells everyone on the project except who set it;
  - deleting a document, or an approval with its documents, deletes their notifications.
  No tasks are made for reviewers; the page also shows a waiting count. Shortcuts 148 to 153 list what is left.
- Files are evidence, so verified ones stay for the life of the approval.
- Moving onto the approval engine later needs a migration of the review fields into approval requests.
