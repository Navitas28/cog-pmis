# Director (the Admin role)

## Who this is

On a building job the director runs the contracting company: they own every project, sign off the big money decisions and decide who works on what.
In the product this person has the system role with the fixed key `admin`.
Screens show the role as "Admin" (the label of the key, in the sidebar footer under the person's name and on Company settings > "Users"), not "Director".
"Director" is the business name: the home screen code calls the Portfolio the director home ([domain model 19](../domain-model.md#19-dashboards-and-home-screens)), and the seeded demo names an approval step "Director".
A company can rename the role through its labels ([ADR 0003](../adr/0003-keys-and-labels.md)); the guides use the default names.

The rules behind this role are in [ADR 0019](../adr/0019-roles-and-field-visibility.md) and [domain model 5](../domain-model.md#5-access-control).
The role definition is `SYSTEM_ROLES.admin` in `packages/shared/src/access.ts`.

## What the director does day to day

- Opens the "Portfolio" to see every project of the company: status, progress against plan, money position and what needs attention.
- Decides approvals: the "Approvals waiting" card on the Portfolio lists every request they may decide, which is any step submitted by someone else; "Tasks" holds the ones they are asked to decide.
- Onboards people: adds users, gives them a role and chooses their projects.
- Sets company-wide defaults: approval workflows, home screen layout, progress stages, API keys for other systems.
- Starts new projects, or lets a project manager do it.
- Reads the money: contract value, budget cost, margin and net cash, on every screen.

## Screens and menu paths

Sidebar, top:

- "Portfolio" - the home screen, subtitled "Every project in the company", with "New project".
- "Tasks" - the person's tasks across projects, approvals included.

Sidebar, project picker ("Select a project"), then the project menu:

- "Overview", "Locations", "3D view", "BOQ", "Variations", "Schedule", "Progress", "AI observations", "Measurement book", "Running bills", "Item position", "Cash forecast", "Period reviews", "Project settings" (grouped under "Plan", "Execution" and "Commercial").
  The director sees every item of this menu.

Sidebar, bottom:

- "Company settings", with the tabs "General", "Users", "Roles", "Parties", "Integrations", "Approvals", "Home screens" and "Progress stages".
  Only the director (and a custom role with edit on settings or view on users or integrations) gets this link.

## What the director may do

The admin role always has every action on every module, every sensitive field and every project, whatever its stored row says ([ADR 0019](../adr/0019-roles-and-field-visibility.md), "System roles").
In practice:

- See every project of the company without being added to it.
- Create projects ("New project" on the "Portfolio"), and edit project details and "Project settings".
- Delete any project for good, with everything in it ("Delete project" at the end of "Project settings"); only this role can ([ADR 0045](../adr/0045-deleting-a-project.md)).
- Create, edit and delete locations, BOQ items, allocations, variations, schedule activities, measurements and running bills, and import and export them.
- Record progress, accept or reject AI observations, open and close periods and download both period reports.
- Add users ("Add user" on Company settings > "Users"), deactivate them, change their role and choose their projects (the number in the "Projects" column).
- Create, edit and delete custom roles ("New role" on Company settings > "Roles"), and edit the project manager and site engineer roles.
- Create and revoke API keys ("Create API key" on Company settings > "Integrations").
- Decide any approval step submitted by someone else, whatever role or person the step names ([ADR 0011](../adr/0011-approval-engine.md), amendment of 2026-12-15).
  The default workflows for BOQ confirmation, variations, measurements and running bills have one step, "Project manager"; the project managers on the project get the task, and the director gets it only when none of them can decide (for example when the only project manager submitted).
  Either way the request is on the director's "Approvals waiting" card, and the approval page offers "Approve", "Ask for changes" and "Reject".
- Change approval workflows, home screen layouts, progress stages and company defaults.
- Sign in with email and password as well as a phone code ("Company admin? Use email and password"), because the role edits users ([ADR 0016](../adr/0016-phone-otp-login.md)).

## What the director may not do

- Decide an approval they submitted themselves: the API answers "You submitted this request, so someone else must decide it." ([ADR 0011](../adr/0011-approval-engine.md)).
- Change the Admin role itself: it is locked on Company settings > "Roles".
- Change their own role, or leave the company without an active admin.
- Mark or unmark the company as a test company; that is command line only ([ADR 0028](../adr/0028-test-companies.md)).
- Change a person's name, phone or email after they are added ([shortcut 68](../shortcuts.md)).
- See an API key again after the "Copy the key now. It is not shown again." dialog closes.
- Post AI observations from the browser: the Photon intake is for API keys only ([ADR 0006](../adr/0006-photon-observation-api.md)).

## Fields the director cannot see

None.
The admin role sees all three sensitivity tags: "Contract rates and amounts", "Budget and cost" and "Margin" (`packages/shared/src/sensitivity.ts`).
Only the director's Portfolio shows the "Net cash" tile; other roles see "Needs attention" in its place.

## How to sign in as this role in a test company

Test companies and dummy users are described in [ADR 0028](../adr/0028-test-companies.md).

1. Run `make tester-setup CODE=<code>` once from the repo root: it makes a test company with one user per system role and prints their phone numbers; the admin's ends in 001 ([step 00](walkthrough/00-tester-setup.md)).
   To add another director to an existing test company, run `make admin COMPANY=<code> NAME="<name>" EMAIL=<email> PHONE=<phone>`.
2. Open the web app and enter the admin user's mobile number, then "Send code".
3. Locally the development SMS adapter shows the one-time code on screen; type it in.
4. If the admin was made with `ADMIN_PASSWORD` set, "Company admin? Use email and password" also works.

Check the sidebar footer: it shows the person's name with "Admin" under it.

## Checks for testers

Things the director must not be able to do, and where to try them:

- **Approve their own submission.**
  As the director, "Submit for approval" on a project's "BOQ" with draft items, then open the approval from "Tasks" or the BOQ banner.
  The decision buttons must be refused with "You submitted this request, so someone else must decide it.", and the director gets no approval task for it.
- **Edit the Admin role.**
  On Company settings > "Roles", open "Admin": nothing can be changed or saved.
- **Change their own role.**
  On Company settings > "Users", the director's own row is marked "(you)" and its role cannot be changed ("Nobody changes their own role").
- **Remove the last admin.**
  With only one active admin, deactivating that admin or giving them another role must be refused.
- **Find a project of another company.**
  The project picker and the "Portfolio" list only this company's projects; a direct link to another company's project must not open it.
- **Help module outside a test company (once the Help menu is built).**
  Signed in as an admin of a company that is not a test company, no Help menu and no "?" buttons appear ([ADR 0028](../adr/0028-test-companies.md)).
