# ADR 0011 - Approval engine

Date: 2026-12-12. Status: accepted.

## Context

BOQ confirmation was a direct status change (shortcut 4).
Variations (C2), measurement book entries and running bills (C3) also need someone other than the author to approve them, sometimes in several steps and depending on the amount.
Domain model 17 asks for one generic engine for every approvable record.
How approvals are stored and how modules plug into the engine is expensive to change once tenants have history.

## Decision

- One engine in `apps/api/src/approvals`, generic over the record: a request names a **record type key** (`boq`, later `variation`, `measurement`, `running_bill`) and a **record id**.
  The engine never reads or writes the record's own tables; the module that owns the record does, through hooks.
- **Workflows** are per tenant and record type (`approval_workflows`, steps as JSONB validated by `approvalWorkflowInput` in `packages/shared`).
  A tenant without its own workflow uses the record type's built-in default, the same pattern as settings (ADR 0010).
  Admins edit them in Company settings > Approvals; "Use the default" removes the tenant's row.
- A **step** has a name, an approver and an optional minimum amount.
  The approver is a role or a named person, and in both cases someone who can open the project: a project member, or an admin of the tenant.
  A step with a minimum amount applies only when the submitted amount is at least that; a record without an amount skips such steps.
  Steps run in order (sequential only).
  At least one step of a workflow applies to every amount, so nothing is approved without a second person.
- **Submission** (`approval_requests`, `approval_steps`):
  - The record type's hook checks the record, marks it as under approval and returns a title and an amount.
  - The applicable steps are **copied** onto the request, so a later workflow change never moves a pending request.
  - Every step must have at least one approver other than the submitter, or the submission is refused.
  - At most one pending request per record (partial unique index).
- **Decisions**: approve, reject, request changes. Rejecting and requesting changes need a comment.
  Only an approver of the pending step may decide, and never the submitter.
  Each decision keeps who, when and the comment on its step, and is in the audit log.
  Approve moves to the next step, or approves the request after the last; reject and request changes end the request.
  If nobody can approve the next step any more (its approvers left the project), the approval is refused with a message until an approver is added.
- **Tasks**: when a step becomes pending, every approver of it (without the submitter) gets a task with entity type `approval_request` and the request id, so approvals show in "My tasks".
  The tasks close when the step is decided; they cannot be marked done by hand.
- Amounts are compared as exact decimals (`approval-rules.ts`), never as floating point.
- **BOQ confirmation** is the first record type (`boq`, record id = the upstream contract).
  Submitting moves every draft item to Requested, which locks the contract fields (name, description, unit, quantity, rate), deletion, sub-items and re-import until the decision.
  Approval confirms them; rejection or a request for changes returns them to Draft.
  The default workflow is one step by a project manager (product owner decision, backlog C1).

## How to make a record approvable

1. Pick a record type key and add its label key to `SYSTEM_LABELS` if the record is a new domain word.
2. In the owning module, write a provider that implements `ApprovableRecordType` (`apps/api/src/approvals/approval-registry.ts`):
   - `recordType`, `labelKey` and `defaultSteps`;
   - `prepareSubmission(ctx, tx, { projectId, recordId })`: check the record can be submitted, lock it (a status such as `submitted`), return `{ title, amount }`; throw an `HttpException` to refuse;
   - `onApproved`, `onRejected`, `onChangesRequested`: apply the outcome to the record.
   All hooks run inside the engine's transaction; write with `tx` only.
3. Register it: import `ApprovalsModule` in the module, add the provider, and call `registry.register(this)` in `onModuleInit` (see `apps/api/src/boq/boq-approval.ts`).
4. Add a submit endpoint in the module that finds the record and calls `ApprovalsService.submit(ctx, { recordType, projectId, recordId, note })`.
   Deciding and reading are generic: `POST /approvals/:id/decision`, `GET /approvals/:id`, `GET /projects/:projectId/approvals?recordType=&recordId=`.
5. In the web app, add the record's screen to `RECORD_ROUTES` in `apps/web/src/features/approvals/approval-ui.tsx`, and show `ApprovalHistory` and a submit action on the record's screen.
   The approval page, "My tasks" and the workflow settings pick the new type up without changes.
6. Refuse edits to the record while it is under approval in the module's own write paths.

## Consequences

- Variations, measurements and bills reuse the engine with no new tables for approvals.
- Approvers come from the three fixed roles and project membership until configurable roles (E2, shortcut 2) replace the role check.
- Hold, delegate, parallel steps, escalation timers, withdrawing a submission and notifications are not built (shortcut 40).
- An approver added to a project after a step became pending can decide it from the record, but gets no task for it.
