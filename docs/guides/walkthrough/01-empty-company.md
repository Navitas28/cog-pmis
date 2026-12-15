---
id: "01"
title: Director first look at an empty company
track: walkthrough
routes:
  - /
  - /settings
  - /settings/roles
  - /settings/parties
  - /settings/approvals
  - /settings/home
---

## Goal

The director sees a clean, empty company: every home widget and every Company settings section shows a sensible empty or default state before any project exists.

## Role

The director, who is the test company's admin (the role shows as "Admin").
Sign in with the admin's phone number as in [step 00](00-tester-setup.md).

## Actions

1. Sign in as the admin; the "Portfolio" screen opens.
2. Read every card on the Portfolio from top to bottom.
3. Click "Company settings" in the sidebar.
4. Open each section in the row of tabs in turn: "General", "Users", "Roles", "Parties", "Integrations", "Approvals", "Home screens" and "Progress stages".
   Change nothing yet.

## What you should see

On the "Portfolio" (title "Portfolio", subtitle "Every project in the company", a "New project" button):

- Four tiles: "Projects" 0 with "0 on track · 0 delayed · 0 critical", "Contract value" ₹0, "Work done (value)" ₹0 with "0.0% overall, weighted by value", and "Net cash" ₹0 with "Received minus paid to vendors".
- No "Map" card; it appears once a project exists.
- "Projects": "No projects yet" with "Projects you are added to appear here."
- "Cash flow vs budget": "No baseline and no recorded money movements yet."
- In the side column: "Needs attention" with "Nothing needs attention right now.", "Approvals waiting" with "Nothing waiting for your decision.", "Cost overrun risk" with "No work done yet to set against the budget.", "Money position" with every row at ₹0, and "My tasks" with "Nothing assigned to you."

Under "Company settings" (subtitle "Defaults for every project. A project can set its own."):

- "General": the cards "AI observations and AI estimate", "Period review", "Running bills", "Project status", "Imports", "Notifications", "Cost loading" and "Working calendar", each setting showing its built-in default; "Discard changes" and "Save settings" stay disabled until something changes.
- "Users": a "Users" card with "Add user"; the admin is listed with "(you)", and "All" in the "Projects" column.
  The project manager and site engineer made in step 00 are listed with 0 projects.
- "Roles": "Admin", "Project manager" and "Site engineer", each marked "System"; "Admin" shows "Every permission"; a "New role" button.
- "Parties": one party, the company itself; "Import Excel" and an export button.
- "Integrations": an "API keys" card with "Create API key" and "No API keys yet".
- "Approvals": one card each for "BOQ", "Variation", "Running bill" and "Measurement", each marked "Default" with a single step approved by the "Project manager" role.
- "Home screens": the "Portfolio" and "Project overview" cards, both "Default", listing their widgets in order.
- "Progress stages": the stage lists by item category, covered in [step 06b](06b-categories-and-stages.md).

## Checks

- Every tile and money row reads 0 or ₹0, never blank, "NaN" or an error.
- Nothing in the Portfolio side column links to a project that does not exist.
- Each settings tab opens its own address (for example `/settings/roles`), and the browser Back button returns to the previous tab.
- The "Approvals" cards say "The person who submits never approves."
- Sign in as the project manager: "Company settings" is in the sidebar, with only the tabs "General", "Parties", "Approvals", "Home screens" and "Progress stages".
  The subtitle ends in "Your role cannot change these.", there is no "Save settings", and no "Users", "Roles" or "Integrations" tab.
  The site engineer sees the same tabs, read-only too.
- Sign in as the site engineer: the Portfolio shows "On track" and "Behind plan" tiles instead of "Contract value" and "Work done (value)", and no money cards, because the role does not see money.

## Why

- The director is the company's admin: the admin role sees every project and every amount ([ADR 0019](../../adr/0019-roles-and-field-visibility.md)).
- The Portfolio widgets and their order come from the company's home layout under "Home screens"; widgets about money appear only for roles that see money ([ADR 0023](../../adr/0023-home-widgets.md)).
- Company settings are defaults every project follows unless the project sets its own ([ADR 0010](../../adr/0010-settings.md)).
- The settings tabs follow the role: a tab shows when the role may view what it holds (view on settings, users, projects for "Parties", or integrations), and opens read-only without edit ([ADR 0019](../../adr/0019-roles-and-field-visibility.md)).
- Approval workflows ship with one step per record kind until the company sets its own ([ADR 0011](../../adr/0011-approval-engine.md)).
- The company itself is a party from the start, so customers and vendors added later sit beside it ([domain model](../../domain-model.md), section 6).
- Screen words such as "Projects" and "Customer" come from labels and may differ in a company that renamed them ([ADR 0003](../../adr/0003-keys-and-labels.md)).

## Known gaps

- Shortcut 68: people are added under "Users" but cannot be edited afterwards, and are not told they were added ([shortcuts](../../shortcuts.md)).
- Shortcut 76: "Parties" is read only; parties come from a new customer on a project or from an Excel import ([shortcuts](../../shortcuts.md)).
- Shortcut 82: the director's risks show schedule slip and cost overrun only, with no quality or snag risks ([shortcuts](../../shortcuts.md)).
- Shortcut 89: "Progress stages" only shows the lists; they cannot be changed ([shortcuts](../../shortcuts.md)).
