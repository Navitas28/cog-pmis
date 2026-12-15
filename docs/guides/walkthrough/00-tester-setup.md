---
id: "00"
title: Tester setup and phone sign-in
track: walkthrough
routes:
  - /login
---

## Goal

A tester has their own test company with one user per role and can sign in as each of them.

## Role

A developer or test lead with the repository makes the company and its users from the command line.
The tester then signs in as the company's admin, project manager and site engineer in turn, each with their own phone number.

## Actions

1. Start the local stack from the repo root as [CLAUDE.md](../../../CLAUDE.md) describes under "Commands": `make up`, `make migrate`, then `make dev` (the same as `docker compose up -d`, `npm run db:migrate` and `npm run dev`).
   With a repo-root `.env`, the app and every `make` target below use the database in `DATABASE_URL`, not the local one, so check which database you mean before making a company.
2. In a second terminal at the repo root, make a test company with one user per system role ([ADR 0028](../../adr/0028-test-companies.md)):

   ```bash
   make tester-setup CODE=qa1
   ```

   `CODE` is the company code: 2 to 40 lowercase letters, digits or dashes, starting with a letter, and not used by another company.
   `NAME="<company>"` is optional; without it the company is called "Test company qa1".
   On any database other than the local one, give the testers' own phones as well, all three:

   ```bash
   make tester-setup CODE=qa1 ADMIN_PHONE="98111 00001" PM_PHONE="98111 00002" SITE_PHONE="98111 00003"
   ```

   Without them it stops before making anything and says the database is not the local one: its API may send codes by real SMS, and a made-up number may be a stranger's.
3. Read what it prints, for example for `CODE=qa1` on the local database:

   ```text
   == Test company and its admin
   Created test company "Test company qa1" (qa1) on local database.
   It is a test company: every user in it sees the Help module.
   Admin qa1 Admin signs in by phone +919396888001.
   == Project manager
   Added qa1 Project Manager as project_manager to test company "Test company qa1" (qa1) on local database.
   Signs in by phone +919396888002.
   Member of no project yet: an admin adds them to projects under Company settings, Users.
   == Site engineer
   Added qa1 Site Engineer as site_engineer to test company "Test company qa1" (qa1) on local database.
   Signs in by phone +919396888003.
   Member of no project yet: an admin adds them to projects under Company settings, Users.

   Sign in with one of the phone numbers above and "Send code".
   Locally (npm run dev) the development SMS provider shows the code on screen.
   The project manager and site engineer are on no project yet: the admin creates one and adds them under Company settings, Users.
   ```

   Without the three phones (local database only), the numbers are +919, six digits worked out from the code, then 001 (admin), 002 (project manager) and 003 (site engineer), so the same code always gives the same numbers.
   The emails are admin@qa1.test, pm@qa1.test and site@qa1.test; locally every email goes to Mailpit at http://localhost:8035.
   Write the three numbers down.
4. Open the web app (http://localhost:5180 when running locally).
   The "Sign in" screen opens with "Enter your mobile number to get a sign-in code".
5. Under "Mobile number", check the country code on the left, type the admin's number and click "Send code".
6. The screen reads "We sent a 6-digit code to" and the number.
   Locally a box below it reads "No SMS is sent here. Your code is" followed by the code; click "Use code" to fill it in under "Sign-in code".
7. Click "Sign in".
8. Click "Log out" at the bottom of the sidebar, then sign in the same way as the project manager and as the site engineer.
9. The admin fallback: on the "Sign in" screen click "Company admin? Use email and password", fill in "Email address" and "Password", and click "Sign in".
   It works only when `ADMIN_PASSWORD` (at least 8 characters) was set in the environment when the admin was made, for example `ADMIN_PASSWORD=... make tester-setup CODE=qa1`.
   "Sign in with your phone" goes back to the phone form.

Do not use the "Demo users:" row on the local sign-in screen: it fills in the users of the seeded demo company, not of your test company.

The numbers `make tester-setup` makes up may belong to real people, so it makes them up only for the local database.
A phone number that a person of another company already has is refused by every target below and by `make tester-setup`, naming that person and their company: sign-in by phone would ask the real owner to choose a company, and let them into yours.
If a made-up number is refused, give the three phones yourself.
The same targets add one more user to a test company at any time:

- `make test-company CODE=<code> NAME="<company>" ADMIN_NAME="<name>" ADMIN_EMAIL=<email> ADMIN_PHONE=<phone>` makes a test company with its first admin.
  `make company` takes the same values and makes a customer company, which never sees the Help module; do not use it for testing.
- `make pm COMPANY=<code> NAME="<name>" EMAIL=<email> PHONE=<phone>` adds a project manager.
  `PROJECTS="<project code> ..."` also puts them on those projects; project codes exist only once a project is made ([step 03](03-create-building-project.md)).
- `make site-engineer` takes the same values and adds a site engineer.
  `make supervisor` is the same target: there is no supervisor role, a supervisor is a site engineer.
- `make admin` takes the same values without `PROJECTS` (an admin sees every project) and adds an admin.
- `make user ROLE=<role key>` with the same values adds a user with any role of the company, for example a role made under "Company settings" > "Roles".
  The role key is the last part of the role's address there; a wrong key is refused with the list of the company's role keys.
- Without make: `npm run tenant:create -- --test --code <code> --name "<company>" --admin-name "<name>" --admin-email <email> --admin-phone <phone>` and `npm run user:create -- --company <code> --role <role key> --name "<name>" --email <email> --phone <phone> [--project <project code>]...`.

A phone number is an Indian mobile ("98111 00002") or + and the country code; put values with spaces in double quotes.

## What you should see

- After signing in, the "Portfolio" screen.
- At the bottom of the sidebar, your name with your role under it: "Admin", "Project manager" or "Site engineer".
- As the admin, the subtitle "Every project in the company", a "New project" button and a "Company settings" link in the sidebar.
- As the project manager, the subtitle "Your projects", a "New project" button and a "Company settings" link that opens the settings read-only, without "Users", "Roles" or "Integrations".
- As the site engineer, the subtitle "Your projects", no "New project" button and the same read-only "Company settings".

## Checks

- A wrong code says "The code is not correct. 4 tries left.", counting down with each wrong code.
- After 5 wrong codes the code is locked: "Too many wrong codes. Ask for a new code."
- Under the code field, "Resend code in 30s" counts down, then turns into a "Resend code" link.
- A code works for 5 minutes; after that, or once used, it says "This code has expired or was already used. Ask for a new code."
- A number that belongs to no user still moves on to the code step, but no code box appears, and no code signs in.
- A phone number used by users in several companies makes the code step show a "Company" list and "This phone number is used in more than one company. Choose the company."
  The `make` targets refuse such a number, so this happens only when an admin adds a person under "Company settings" > "Users" with a phone another company has.
- Email and password as the project manager or site engineer is refused: "Password sign-in is only for company admins. Sign in with a code sent to your phone."
- A wrong email or password says "Email or password is incorrect".

## Why

- Everyone signs in with a one-time code sent to their phone; only company admins also have email and password ([ADR 0016](../../adr/0016-phone-otp-login.md)).
- Locally the development SMS adapter sends nothing and shows the code on the screen instead, so dummy users need no real phone (`apps/api/src/auth/sms/sms-sender.ts`).
  With a real SMS provider configured no code box appears; that is not a bug.
- A number nobody has gets the same answer as a real one, so the screen never tells a stranger who has an account.
- A login belongs to one company with one role ([ADR 0002](../../adr/0002-tenancy-and-identity.md)), so a tester sees each role by signing in as a different dummy user of the same test company.
  There is no tester role with every permission, on purpose: half of testing is what a role may not do ([ADR 0028](../../adr/0028-test-companies.md)).
- The admin can only sign in with email and password if a password was set when the admin was made (`ADMIN_PASSWORD` in the environment, see `npm run tenant:create` in [CLAUDE.md](../../../CLAUDE.md)); only admins ever get one, so the other targets drop it.

## Known gaps

- Shortcut 68: there is no sign-up screen, a company and its first users are made from the command line, and nobody can change a user's name, phone or email or reset an admin password on screen ([shortcuts](../../shortcuts.md)).
