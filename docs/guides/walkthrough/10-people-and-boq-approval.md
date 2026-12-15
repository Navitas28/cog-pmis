---
id: "10"
title: People and BOQ approval
track: walkthrough
routes:
  - /settings/users
  - /projects/$projectId/approvals/$requestId
---

## Goal

Prove that an admin adds people with a role and projects, and that the BOQ is confirmed only when someone other than the submitter approves it.

## Role

The admin from [step 00](00-tester-setup.md) adds a person and submits the BOQ.
A project manager on the project approves it, signed in with their own phone number as in step 00.
The project manager from step 00 has been on the project since [step 03](03-create-building-project.md); this step still adds one more person on screen, because adding people under "Users" is what it tests.
Have one more phone number for that person; locally the development SMS adapter shows the code on screen, so it need not be a real phone.
Where a later step only needs a user to exist, make it from the command line instead (step 00).

## Actions

1. As the admin, click "Company settings" at the bottom of the sidebar, then the "Users" tab.
2. Click "Add user".
3. Fill "Name", pick the country and type the "Mobile number", fill "Email", choose "Project manager" under "Role", tick the project under "Projects", and click "Add user".
   This is a second project manager; the first is the one from step 00.
4. Optionally add a "Site engineer" the same way.
5. Open the project's "BOQ" and click "Submit for approval".
6. Read "Who decides", type a "Note for the approver" and click "Submit".
7. Click "Open approval" on the banner above the BOQ.
8. Click "Log out" at the bottom of the sidebar and sign in as either project manager with their mobile number and the code.
9. Open "Tasks" in the sidebar, or the project's "BOQ" and "Open approval".
10. On the approval page, click "Approve".
11. Open the project's "BOQ" again.

## What you should see

- "Add user" says "They sign in with a one-time code sent to their mobile, so no password is needed."
- After adding, a toast says the person was added and that they sign in with a code sent to their number.
- The "Users" table lists "Name", "Mobile", "Role" and "Projects": the admin reads "All" projects, each project manager 1.
- "Submit BOQ for approval" says how many draft BOQ items (and their value) will wait for a decision, and "Who decides" lists "Project manager · Any project manager on the project".
- After submitting, a toast says "Submitted for approval", the items read "Waiting for approval", and the banner reads "Waiting for approval: Project manager" with "Submitted by" your name and "Submitted items are locked until the decision."
- On the approval page as the admin, "Steps" shows "Project manager" "Deciding now", "Submission" shows the project, "Submitted by", "Submitted", "Amount" and your note, and "Your decision" reads "You submitted this request, so someone else must decide it." and "Waiting for" the project managers' names.
- As the project manager, "Your decision" has "Comment", "Approve", "Ask for changes" and "Reject".
- After "Approve", a toast says "Approved", the badge reads "Approved" and the step shows "Approved by" the project manager with the time.
- On the BOQ, the items read "Confirmed", the "Confirmed" tile reads 100% ("Share of value approved") and the banner is gone.

## Checks

- On a project with no project manager on it (for example a new empty one), the admin's own submission is refused while they are the company's only admin: "No one other than you can approve the step "Project manager" on this project. Add an approver to the project or change the approval workflow."
- The admin, who submitted, cannot decide: there are no decision buttons for them.
- The other way round works too: when a project manager submits, the admin may decide it, because an admin may decide any step.
  The admin sees it under "Approvals waiting" on the Portfolio, and on the approval page "Your decision" has "Approve", "Ask for changes" and "Reject".
  The admin gets a task (and its notification) for it only when nobody else the step names can decide it, for example when the submitter is the only project manager on the project.
- "Ask for changes" and "Reject" stay disabled until a comment is typed; either returns the items to draft and the BOQ banner reads "Changes requested by ...: back in draft" (or "Rejected by ...") with the comment.
- While the BOQ waits, its items cannot be edited, and "Submit for approval" is gone.
- The project manager sees only the projects ticked for them on the Portfolio and in the project switcher.
- On your own row in "Users", the role cannot be changed ("Nobody changes their own role").
- While a BOQ item has no rate, quantity or unit, "Submit for approval" is disabled and says why.
- After approval, editing a confirmed quantity or rate offers a variation instead of saving ([step 13](13-variation-after-confirmation.md)).

## Why

- Nobody approves their own submission, not even an admin, and every step must have an approver other than the submitter before anything is submitted; admins count, since an admin may decide any step ([ADR 0011](../../adr/0011-approval-engine.md), amendment of 2026-12-15).
- The default BOQ workflow is one step decided by a project manager on the project; Company settings > "Approvals" changes it per record type, with steps by amount.
- Approval fixes the money: the confirmed quantities and rates become the original values, which never change afterwards; assigning work to locations stays open ([step 06](06-assign-quantities.md), [ADR 0012](../../adr/0012-variations.md)).
- A role decides what a person can do and see, and someone can give only roles within their own access ([ADR 0019](../../adr/0019-roles-and-field-visibility.md)).
- A project manager sees only the projects they belong to; an admin sees every project.

## Known gaps

- Shortcut 40: there is no withdraw, hold, delegate or parallel step, and someone added to the project after submitting gets no task for the step already waiting ([shortcuts](../../shortcuts.md)).
- Shortcut 68: a person added is not told, and their name, phone or email cannot be changed on screen afterwards ([shortcuts](../../shortcuts.md)).
- Shortcut 69: no party or location scoping of a person ([shortcuts](../../shortcuts.md)).
