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
  An admin may decide every step as well (see the amendment of 2026-12-15 below).
  A step with a minimum amount applies only when the submitted amount is at least that; a record without an amount skips such steps.
  Steps run in order (sequential only).
  At least one step of a workflow applies to every amount, so nothing is approved without a second person.
- **Submission** (`approval_requests`, `approval_steps`):
  - The record type's hook checks the record, marks it as under approval and returns a title and an amount.
  - The applicable steps are **copied** onto the request, so a later workflow change never moves a pending request.
  - Every step must have at least one approver other than the submitter, or the submission is refused. Admins count.
  - At most one pending request per record (partial unique index).
- **Decisions**: approve, reject, request changes. Rejecting and requesting changes need a comment.
  Only an approver of the pending step or an admin may decide, and never the submitter, an admin included.
  Each decision keeps who, when and the comment on its step, and is in the audit log.
  Approve moves to the next step, or approves the request after the last; reject and request changes end the request.
  If nobody can approve the next step any more (its approvers left the project), the approval is refused with a message until an approver is added.
- **Tasks**: when a step becomes pending, every approver of it (without the submitter) gets a task with entity type `approval_request` and the request id, so approvals show in "My tasks".
  When the step names nobody who can decide it, the admins (without the submitter) get the task instead.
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
- Hold, delegate, parallel steps, escalation timers and withdrawing a submission are not built (shortcut 40).
  Approvers are told through their task, in the app and by email (ADR 0022).
- An approver added to a project after a step became pending can decide it from the record, but gets no task for it.

## Amendment 2026-12-15 - an admin may decide any step

Product owner decision.
The admin role always has every action and every project (ADR 0019), but the approver rule matched only the role a step names.
Under the default workflows (one "Project manager" step for BOQ, variations, measurements and bills) an admin could never decide, and a project manager alone on a project could not even submit: nobody else could approve.

- **Deciding:** an admin may approve, reject or ask for changes on any step of any request, whatever role the step names.
- **Named person steps:** an admin may decide them too, so a request never gets stuck when the named person leaves the company or the project.
- **Never their own:** the submitter never decides their own request, an admin included.
- **Submitting:** the check that someone other than the submitter can decide every step counts admins.
  So the refusal "No one other than you can approve" now happens only when the submitter is the company's only admin and nobody else holds the step's role.
- **Tasks:** an admin is asked (gets the task, and its notification) only when the step names them (an admin step, or them as the named person), or when nobody the step names can decide it.
  Giving every admin a task for every project manager step would bury their task list; they still see every request they may decide in "Approvals waiting" on the portfolio, and can decide it from the approval page.
  A submitter sees the people asked under "Waiting for".
- **Refusals** name the admin as the alternative: "Only a project manager on this project or an admin can decide this step.", "Only the named approver or an admin can decide this step.".
- The rule lives in `isApprover` (`apps/api/src/approvals/approval-rules.ts`); who is asked lives in `approvers` (`approvals.service.ts`).

## Amendment 2026-12-29 - the maker of a record never decides it

The submitter was the only person kept from deciding a request.
Anyone with edit on the measurement book may submit a colleague's draft, so the person who measured could approve their own measurement when somebody else submitted it, against ADR 0013.
The same held for a running bill prepared by one project manager and submitted by another.

- A record type may name the **maker** of its records (`maker` in `ApprovableRecordType`).
  The makers are whoever created the record and whoever changed its quantities (read from the audit log): none of them decides the request, whoever submitted it, an admin included. They get no task, are not listed under "Waiting for", and the API refuses them with the record type's own message.
- Every step needs an approver other than the submitter and the makers, or the submission is refused. Admins count, as before.
- Measurements name the person who recorded them and anyone who changed their quantity or place, and running bills the person who prepared them and anyone who changed their claims. Other record types name nobody, so only their submitter is kept out, as before.
- The makers are read when they are needed, so requests already waiting follow the rule too, without a migration.
  Their tasks are not moved, though: tasks are created only when a step opens.
  Before deploying, run the query below. For each request it lists, an admin asks for changes and the record is submitted again, so the right people get the task.

```sql
select r.tenant_id, r.id, r.title, t.assignee_id
from approval_requests r
join tasks t on t.tenant_id = r.tenant_id and t.entity_type = 'approval_request' and t.entity_id = r.id and t.managed_by = 'approval' and t.status = 'open'
where r.status = 'pending' and r.record_type in ('measurement', 'running_bill') and (
  exists (select 1 from measurements m where m.id = r.record_id and m.tenant_id = r.tenant_id and m.created_by = t.assignee_id)
  or exists (select 1 from running_bills b where b.id = r.record_id and b.tenant_id = r.tenant_id and b.created_by = t.assignee_id)
  or exists (select 1 from audit_log a where a.tenant_id = r.tenant_id and a.entity_id = r.record_id and a.actor_id = t.assignee_id and (a.action = 'update_claims'
    or (a.entity_type = 'measurement' and a.action = 'update' and ((a.before->>'quantity')::numeric <> (a.after->>'quantity')::numeric or a.before->>'allocationId' <> a.after->>'allocationId'))))
);
```
- On a project with two project managers, a bill prepared by one and submitted by the other goes to an admin. Submitting it oneself leaves the other project manager to approve it.
