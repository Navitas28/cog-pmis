---
id: "17"
title: Fresh company and a project manager
track: project-import
routes:
  - /settings/users
---

## Goal

A fresh test company has an admin and a project manager, and the project manager sees only the projects they belong to.

## Role

The admin of a new test company, then the project manager you add.
Run the whole project import track (this step to [step 24](24-clear-the-gaps-then-revert.md)) on its own fresh company, so the counts in the later steps hold.

## Actions

1. From the repo root, make a new test company with its first admin ([ADR 0028](../../adr/0028-test-companies.md)), with a code not used before, for example:

   ```bash
   make test-company CODE=imp1 NAME="Import test 1" ADMIN_NAME="Imp Admin" ADMIN_EMAIL=admin@imp1.test ADMIN_PHONE="98111 40001"
   ```

   It prints `Created test company "Import test 1" (imp1) on local database.` and the admin's phone number.
   The same without make is `npm run tenant:create -- --test --code imp1 --name "Import test 1" --admin-name "Imp Admin" --admin-email admin@imp1.test --admin-phone "98111 40001"`.
   Do not use `make tester-setup` for this track: it adds a project manager for you, and this step checks adding one on screen.
   The made-up number works locally, where the code shows on screen; on a server that sends real SMS, use your own phone ([step 00](00-tester-setup.md)).
2. Open the app, enter the admin's number under "Mobile number" and click "Send code".
3. Locally no SMS is sent: the screen says "No SMS is sent here. Your code is ..." with the code.
   Enter it under "Sign-in code" and click "Sign in".
   "Company admin? Use email and password" is the fallback when the company was made with `ADMIN_PASSWORD` set.
4. Look at the Portfolio before any project exists.
5. Open "Company settings" > "Users" and click "Add user".
6. Fill "Name", "Mobile number" (a second dummy number) and "Email", choose "Project manager" under "Role", tick no project, and click "Add user".
7. Click "Log out" and sign in as the project manager with their number and the code shown on screen.

## What you should see

- As the admin, the Portfolio has a "New project" button, the subtitle "Every project in the company" and the empty state "No projects yet".
- On "Users", the admin's row reads "All" under "Projects", and the new project manager's row reads "0".
- As the project manager, the Portfolio subtitle reads "Your projects" and the list is empty.
- The project manager also has "New project", but no "Company settings" link; opened by address (`/settings`), the settings have no "Users" tab.

## Checks

- The project manager sees only the projects they belong to: none yet.
  After [step 18](18-new-project-from-a-schedule-file.md) (they create the project), the admin's "Users" page shows "1" in their "Projects" cell.
- Project access is given on the "Users" page: click the number in the "Projects" column, tick projects in the "Projects of ..." dialog and "Save".
  There is no member list in the project's own settings.
- A role with every project (the admin) shows "All" and has no checklist to edit.

## Why

- A login belongs to one company with one role ([ADR 0002](../../adr/0002-tenancy-and-identity.md)), and roles stay normal on a test company: there is no tester role ([ADR 0028](../../adr/0028-test-companies.md)).
- Whoever creates a project becomes a member of it, so the project manager who creates the project in step 18 sees it without being added.
- Locally the development SMS adapter shows the code on screen, so dummy users need no real phone.

## Known gaps

- Shortcut 68: there is no sign-up screen, so a company and its first admin are made from the command line; a person added under "Users" is not told, and their name, phone or email cannot be changed on screen ([shortcuts](../../shortcuts.md)).
