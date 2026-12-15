# ADR 0028 - Test companies

Date: 2026-12-15. Status: accepted.

## Context

The help module (`docs/help-module-plan.md`) gives internal testers guides, a Help menu and a test checklist.
Customer users must never see any of it.
Testers have to see the product exactly as each role sees it: half of what they check is what a project manager or a site engineer may not do.
A login belongs to one company with one role in v1 (ADR 0002), so a tester runs the walkthrough by signing in as several dummy users of one dummy company.
Two designs were open: a tester flag on the person, or a mark on the company.

## Decision

- **The company is marked, not the person.** `tenants.test` (boolean, default false) marks a test company.
  Every user of a test company sees the help module, whatever their role.
  No user of any other company does.
- **Set only from the command line.** `npm run tenant:create -- --test` (or `make test-company`) sets it when the company is made.
  No API endpoint sets or clears it, and a company admin cannot change it, following the `demo` mark (`@DemoOnly`).
- **The API enforces it.** Help endpoints (guides, sample files, checklist) answer only callers whose company is a test company, through a guard like `@DemoOnly`, and answer 404 to everyone else, so their existence is not revealed.
  The web hides the Help menu and the `?` buttons unless the session's company is a test company; that is convenience, the guard is the rule.
- **Roles stay normal.** There is no tester role and no extra permission.
  A tester signs in as the test company's admin, project manager or site engineer and sees what that role sees.
  The test company's admins act as test leads: they see every tester's checklist progress.
- **Dummy users from the command line.** `npm run user:create` (or `make admin`, `make pm`, `make site-engineer`) adds a user with a role to an existing company, and `make tester-setup` makes a test company with one user per system role.
  Both refuse a phone a person of another company already has, and `make tester-setup` makes up phone numbers only for the local database; elsewhere the testers' own phones must be given.
  Locally the development SMS adapter shows the one-time code on screen, so dummy users need no real phone.

## Alternatives rejected

- **Tester flag on the person.** It would let a tester work inside a customer's company, which the plan does not want, and it needs its own management screen or command.
  A mark on the company is one column and follows an existing pattern.
- **A tester role with every permission.** A tester with admin rights never meets the limits of the other roles, so permission bugs go unfound.
- **A permission on a role (tenant data, ADR 0019).** A customer admin could grant it to their own users.

## Consequences

- Testing needs a dedicated company; testers cannot use the help module inside the demo or a customer company.
  A company can be both `demo` and `test` if a seeded demo should carry the guides.
- Checklist progress is stored per person and per company, with `tenant_id` like every other table.
- Moving a test company to real use means clearing the mark by hand in the database.
