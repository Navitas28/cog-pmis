# Site engineer

## Who this is

On a building job the site engineer (on many sites also called the supervisor) is on the floors every day.
They report what got done where, take the measurements that bills are built from, and see the AI's camera estimates for the work in front of them.
They do not handle money: rates, budgets and margins are kept from them.
In the product this person has the system role with the fixed key `site_engineer`, shown as "Site engineer".

The rules behind this role are in [ADR 0019](../adr/0019-roles-and-field-visibility.md) and [domain model 5](../domain-model.md#5-access-control).
The role definition is `SYSTEM_ROLES.site_engineer` in `packages/shared/src/access.ts`.
A company admin can change it on Company settings > "Roles", so a customer company may have widened it; this guide describes the role as every company gets it.

## What the site engineer does day to day

- Records progress on their locations, by quantity, with photos ("Record progress update" on "Progress").
  Every update is a new progress entry; nothing is overwritten ([domain model 12](../domain-model.md#12-progress-model)).
- Accepts or rejects AI observations on "AI observations" ("Accept and record progress", or reject with a reason).
- Records measurements in the "Measurement book", from the quantities under "Ready to measure" or directly with "Record measurement", and sends each for checking ("Submit for checking"); a project manager approves it ([ADR 0013](../adr/0013-measurement-book-and-running-bills.md)).
- Reads the schedule, the BOQ quantities and the period targets to know what is due.
- Comments on locations and records, mentions people, and works through "Tasks".

The domain model plans a site engineer home with today's work list for their locations ([domain model 19](../domain-model.md#19-dashboards-and-home-screens)); it is not built (shortcut 112), so the site engineer lands on the "Portfolio" like everyone else.

## Screens and menu paths

Sidebar, top:

- "Portfolio" - subtitled "Your projects": only the projects the site engineer belongs to, without "New project" and without money tiles.
- "Tasks".

Sidebar, project picker ("Select a project"), then the project menu:

- "Overview", "Locations", "3D view", "BOQ", "Variations", "Schedule", "Progress", "AI observations", "Measurement book", "Item position", "Period reviews", "Project settings" (grouped under "Plan" and "Execution").
- "Running bills" and "Cash forecast" are left out of the menu, because they are all money.

Sidebar, bottom: "Company settings", read-only for this role, with the tabs "General", "Parties", "Approvals", "Home screens" and "Progress stages".
"Users", "Roles" and "Integrations" are left out, because the role may not view them.

## What the site engineer may do

- See the projects they are a member of.
- View and export locations, the BOQ (quantities only), the schedule and period reviews; download the "Customer report" of a closed period.
- Use the "3D view": read the scene, open the floor panel, and "Record progress", "Comment" and "Task" from it.
- Record progress ("Record progress update" on "Progress").
- Accept or reject AI observations.
- Record measurements, edit and delete their own drafts, and "Submit for checking".
- Approve or reject BOQ confirmation, variations, measurements and running bills, but only when a workflow step on Company settings > "Approvals" names the site engineer role or the person; the default workflows name the project manager, so by default a site engineer is never asked.
- Comment, mention people and "Make task" from a comment.
- Change the status of tasks assigned to them and the details of tasks they created.
  This includes a recovery action they own: "Mark done" or "Reopen" on it under "Recovery actions from the last review" on "Period reviews".
- Read company settings: "General" defaults, "Parties", "Approvals" workflows, "Home screens" and "Progress stages".

## What the site engineer may not do

- Create projects or change "Project settings" (the page says "Your role cannot change these.").
- Add, edit, duplicate or delete locations, or build or edit the 3D model ("Edit model").
- Create, edit, import or delete BOQ items or allocations, or "Submit for approval" on the BOQ.
  The "Assigned to locations" bar still opens the item's assignments, read-only.
- Raise or edit variations.
- Import or edit the schedule, link work or "Freeze baseline".
- Edit or delete another person's measurement draft.
- Approve their own measurement: the API answers "You submitted this request, so someone else must decide it.", or "You recorded this measurement, so someone else must check it." when a colleague submitted it.
- Open, edit or close periods, set targets or write the variance review; download the "Internal report".
- Open running bills or the cash forecast.
- Assign tasks to other people, or change other people's tasks.
- Change company settings, or reach users, roles or API keys.
- Sign in with email and password; this role signs in with a phone code only ([ADR 0016](../adr/0016-phone-otp-login.md)).

## Fields the site engineer cannot see

The role sees none of the three sensitivity tags, so every field tagged "Contract rates and amounts", "Budget and cost" or "Margin" comes back empty from the API (`packages/shared/src/sensitivity.ts`, [ADR 0019](../adr/0019-roles-and-field-visibility.md) "Field visibility").
Where that shows:

- "BOQ" and "Item position": no rate, amount or budget columns; "Export Excel" has no money columns at all.
- "Variations": no values, only quantities and statuses.
- "Measurement book": quantities, no amounts.
- "Running bills" and "Cash forecast": not in the menu; opened by address they say "Running bills are amounts your role does not see" and "The cash forecast is amounts your role does not see".
- "Portfolio": "On track" and "Behind plan" counts instead of "Contract value" and "Work done (value)", and no money widgets.
- "Overview": no cash flow card and no values; progress is shown as percentages.
- Approvals: no "Amount" row, and approval titles carry no amounts.
- "3D view" floor panel: "Amounts are hidden for your role." under the BOQ tab.
- Period reviews: no "Internal report".

## How to sign in as this role in a test company

Test companies and dummy users are described in [ADR 0028](../adr/0028-test-companies.md).

1. Run `make tester-setup CODE=<code>` once from the repo root: it makes a test company with one user per system role and prints their phone numbers; the site engineer's ends in 003 ([step 00](walkthrough/00-tester-setup.md)).
   To add another site engineer to an existing test company, run `make site-engineer COMPANY=<code> NAME="<name>" EMAIL=<email> PHONE=<phone> PROJECTS="<project code> ..."`.
   `make supervisor` is the same target: there is no supervisor role, and a supervisor is a site engineer.
2. As the director, give the site engineer their projects on Company settings > "Users" (the number in the "Projects" column), unless `PROJECTS` already did; a site engineer cannot create a project, so without this the "Portfolio" is empty.
3. Open the web app, enter the site engineer's mobile number and "Send code".
4. Locally the development SMS adapter shows the one-time code on screen; type it in.

Check the sidebar footer: it shows the person's name with "Site engineer" under it.

## Checks for testers

Things the site engineer must not be able to do or see, and where to try them:

- **See money anywhere.**
  Walk "Portfolio", "Overview", "BOQ", "Item position", "Variations", "Measurement book", "Period reviews", the "3D view" floor panel and an approval page: no rate, amount, value, budget, margin or net cash may appear.
  Use "Export Excel" on the "BOQ" and check the file has no money columns.
- **Open running bills or the cash forecast.**
  They are missing from the project menu; opening `/projects/<id>/bills` or `/projects/<id>/cash-forecast` by address shows the "amounts your role does not see" note and no figures.
- **Approve their own measurement.**
  Record a measurement, "Submit for checking", then open the approval: the decision is refused with "You submitted this request, so someone else must decide it."
- **Edit someone else's draft measurement.**
  As the project manager, record a measurement and leave it a draft; as the site engineer, open it: no "Edit", "Delete draft" or "Submit for checking".
- **Change the BOQ or the schedule.**
  On "BOQ" no cell is editable and there is no "Submit for approval" or "Import BOQ items"; on "Schedule" there is no "Import schedule" or "Freeze baseline".
- **Change locations or the 3D model.**
  On "Locations" there is no "Add inside", "Duplicate", "Rename" or "Delete"; on "3D view" there is no "Edit model".
- **Run a period.**
  On "Period reviews" there is no "Open first period" or "Open" for the next one, targets cannot be set, and a closed period offers only the "Customer report".
- **See another project.**
  A project they are not a member of is missing from the "Portfolio" and the picker, and its direct link does not open it.
- **Change company settings, users or API keys.**
  "Company settings" in the sidebar opens "General" with "Your role cannot change these." and no "Save settings"; there is no "Users", "Roles" or "Integrations" tab.
  `/settings/users` shows "Your role does not show the users." and `/settings/integrations` shows "Your role does not manage API keys."
- **Assign BOQ quantities.**
  On "BOQ", click an item's bar under "Assigned to locations": the drawer reads "Where the quantity is assigned" and has no "Spread", "Assign" or bin.
- **Sign in with a password.**
  "Company admin? Use email and password" with the site engineer's email must not sign them in.
