# Project manager

## Who this is

On a building job the project manager runs one or a few projects for the contractor.
They own the BOQ, the schedule and the bills of their projects, set the monthly targets, check the site engineers' measurements and answer to the director for progress and money.
In the product this person has the system role with the fixed key `project_manager`, shown as "Project manager".

The rules behind this role are in [ADR 0019](../adr/0019-roles-and-field-visibility.md) and [domain model 5](../domain-model.md#5-access-control).
The role definition is `SYSTEM_ROLES.project_manager` in `packages/shared/src/access.ts`.
Unlike the Admin role, a company admin can change it on Company settings > "Roles", so a customer company may have narrowed it; this guide describes the role as every company gets it.

## What the project manager does day to day

- Opens a project's "Overview": the "Setup incomplete" pill and the project setup card, status, this period's target against achieved, milestones, hindrances and the S-curves ([domain model 19](../domain-model.md#19-dashboards-and-home-screens)).
- Keeps the BOQ, allocations and schedule up to date, and submits the BOQ for approval.
- Records progress, and accepts or rejects AI observations.
- Checks and approves measurements recorded by site engineers.
- Prepares running bills, records the certification and the receipts.
- Raises variations once the BOQ is confirmed.
- Opens periods, sets targets, reviews items behind target with reasons and recovery actions, and closes the period.
- Works through "Tasks": approvals, recovery actions and tasks made from comments.

## Screens and menu paths

Sidebar, top:

- "Portfolio" - subtitled "Your projects": only the projects the project manager belongs to, with "New project".
- "Tasks".

Sidebar, project picker ("Select a project"), then the project menu:

- "Overview", "Locations", "3D view", "BOQ", "Variations", "Schedule", "Progress", "AI observations", "Measurement book", "Running bills", "Item position", "Cash forecast", "Period reviews", "Project settings" (grouped under "Plan", "Execution" and "Commercial").
  The project manager sees every item of this menu.

Sidebar, bottom: "Company settings", read-only for this role.
It shows the tabs "General", "Parties", "Approvals", "Home screens" and "Progress stages"; "Users", "Roles" and "Integrations" are left out, because the role may not view them.
"Progress stages" is where [step 06b](walkthrough/06b-categories-and-stages.md) reads the stage lists.

## What the project manager may do

- See and work on the projects they are a member of; a project they create makes them a member.
- Create projects ("New project" on the "Portfolio", including "Create from a schedule file"), and edit "Project settings" and customer.
- Create, edit and delete locations, and build and edit the 3D model ("Edit model" on "3D view").
- Create, edit, delete, import and export BOQ items and allocations; "Submit for approval" on the "BOQ".
- Raise, edit and submit variations ("Raise variation" on "Variations").
- Import and edit the schedule ("Import schedule"), or build it from the BOQ ("Build from BOQ"), link work and "Freeze baseline".
- Record progress ("Record progress update" on "Progress", "Record progress" on the 3D floor panel).
- Accept or reject AI observations on "AI observations".
- Record measurements ("Record measurement"), edit or delete other people's drafts, and approve or reject measurements.
- Create and edit running bills ("New bill"), "Record certification", "Raise invoice" and "Record payment", and set the payment terms.
- Open periods, set targets, run the variance review, close periods and download both the "Customer report" and the "Internal report".
- Approve or reject BOQ confirmation, variations, measurements and running bills when a workflow step names the project manager role (every default workflow does) and someone else submitted.
- Submit for approval when they are the only project manager on the project: the director (any admin) may decide any step, so the admins get the task and the approval page shows "Waiting for" their names ([ADR 0011](../adr/0011-approval-engine.md), amendment of 2026-12-15).
- Change other people's tasks and assign tasks to others.

## What the project manager may not do

- See or open a project they are not a member of.
  Only someone who manages users gives project access, on Company settings > "Users" (the number in the "Projects" column).
- Add, deactivate or change users, or create and edit roles.
- Create or revoke API keys.
- Change company settings: "General" defaults, "Approvals" workflows, "Home screens" and "Progress stages" are read only for this role.
- Approve their own submission ("You submitted this request, so someone else must decide it.").
- Delete a project; no role can, a project is archived by reverting its import ([domain model 20.5](../domain-model.md#205-project-import-and-data-gaps)).
- Post AI observations from the browser: the Photon intake is for API keys only ([ADR 0006](../adr/0006-photon-observation-api.md)).

## Fields the project manager cannot see

None by default.
The role sees all three sensitivity tags: "Contract rates and amounts", "Budget and cost" and "Margin" (`packages/shared/src/sensitivity.ts`).
The "Portfolio" still shows "Needs attention" where the director sees "Net cash": that tile is for roles that see every project.
If a company admin removes a tag from the role, the screens follow the site engineer's pattern (see [site-engineer.md](site-engineer.md)).

## How to sign in as this role in a test company

Test companies and dummy users are described in [ADR 0028](../adr/0028-test-companies.md).

1. Run `make tester-setup CODE=<code>` once from the repo root: it makes a test company with one user per system role and prints their phone numbers; the project manager's ends in 002 ([step 00](walkthrough/00-tester-setup.md)).
   To add another project manager to an existing test company, run `make pm COMPANY=<code> NAME="<name>" EMAIL=<email> PHONE=<phone> PROJECTS="<project code> ..."`; a second project manager lets one project manager's submission be approved by another, without asking the director.
2. As the director, give the project manager their projects on Company settings > "Users" (the number in the "Projects" column), unless they create the project themselves or `PROJECTS` already did.
3. Open the web app, enter the project manager's mobile number and "Send code".
4. Locally the development SMS adapter shows the one-time code on screen; type it in.
   There is no email and password sign-in for this role.

Check the sidebar footer: it shows the person's name with "Project manager" under it.

## Checks for testers

Things the project manager must not be able to do, and where to try them:

- **Sign in with a password.**
  "Company admin? Use email and password" with the project manager's email must not sign them in ([ADR 0016](../adr/0016-phone-otp-login.md)).
- **See another project.**
  As the director, create a project and do not add the project manager.
  As the project manager, it must be missing from the "Portfolio" and the project picker, and its direct link must not open it.
- **Change company settings, users or API keys.**
  "Company settings" in the sidebar opens "General" with "Your role cannot change these." at the end of the subtitle and no "Save settings".
  There is no "Users", "Roles" or "Integrations" tab; opening `/settings/users` by address shows "Your role does not show the users.", and `/settings/integrations` shows "Your role does not manage API keys."
  On "General", "Approvals" and "Home screens" nothing can be saved.
- **Approve their own submission.**
  "Submit for approval" on the "BOQ" with a second project manager on the project, then open the approval: the decision is refused with "You submitted this request, so someone else must decide it."
