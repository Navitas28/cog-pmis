# ADR 0019 - Configurable roles and field visibility

Date: 2026-12-12. Status: accepted.

## Context

Three fixed roles (admin, project manager, site engineer) were checked in code (shortcut 2): `@Roles(...)` on endpoints and a few `ctx.role === ...` checks in services and screens.
Money was hidden from site engineers only by the web app, and not on every screen; the API returned rates and amounts to everyone.
Contractors need their own roles (a planning engineer, a quantity surveyor, a director) and must keep rates, budgets and margins from people who should not see them.
How roles are stored, how endpoints declare what they need, and how hidden fields leave responses is expensive to change once tenants have configured roles.

Domain model 5 asks for field visibility from the sensitivity tags of metadata entity definitions (backlog F1).
F1 was not built yet, so this decision brought a small sensitivity registry of its own, shaped to fold into F1's entity definitions.
It now has (ADR 0021): the entities with a definition carry the tags on their fields.

## Decision

### Roles are tenant data

- A **role** (`roles`, with `tenant_id`) has a fixed key, a name, a description, whether it **sees every project** (domain model 5, layer 2), its **module actions** and its **field visibility**.
- **Modules and actions** are defined in code (`packages/shared/src/access.ts`, `MODULES`): projects, locations, BOQ, variations, schedule, progress, AI observations, measurement book, running bills, cash flow, period reviews, tasks, company settings, integrations, users.
  Each module offers only the actions that mean something on it (view, create, edit, delete, approve, reject, export); every action needs view.
  On records with an author (measurements, tasks) the author manages their own drafts with create; edit and delete cover other people's.
- `memberships.role` and `approval_steps.approver_role` hold the role key, with composite foreign keys to `roles (tenant_id, key)`, so a membership can only have a role of its own tenant.
  A custom role's key is made from its name when it is created and never changes.
- **System roles.** Every tenant gets admin, project manager and site engineer (migration `0027_roles`, and the seed for new tenants).
  Their key is fixed, their name is the label of the key (so terminology renames them), and they cannot be deleted.
  Project manager and site engineer can be edited.
  The **admin role cannot change**: it always has every action, every field and every project, whatever its row says, so modules added later reach admins and nobody locks the tenant out.
  The tenant always keeps at least one active admin.
- The seeded system roles **reproduce the fixed roles exactly**. `test/roles-equivalence.test.ts` holds the old `@Roles` matrix of every endpoint, frozen, and runs it against the stored roles, together with the rules that were in services (task and measurement edits, every-project access, the internal report).
  One deliberate change: the Photon intake (`POST /observations`, `GET /observations/feedback`) let an admin's browser session through only because admins passed every role check; it is for API keys alone now.
- A **tenant admin** is a member whose role edits users (`isTenantAdmin`); only they may also sign in with a password (ADR 0016). The rule follows the role model, not a role name.
- Admins manage roles under Company settings: **Users** (who has which role) and **Roles** (create, edit, delete).
  A custom role can be deleted only when nobody has it and no workflow or past approval step names it.
  Every change is audited.
- **Managing roles never raises anyone above the person doing it.** The users module lets a role manage roles and members, so a member who has it without being an admin is bounded by their own access:
  - they create, edit and delete only roles whose module actions, every-project flag and sensitivity tags are all within their own role, before and after the change (`accessBeyond` in `access.ts`);
  - they give a member a role only when both the member's current role and the new one are within their own;
  - only an admin gives the admin role or takes it away;
  - nobody changes their own role, admins included, so stepping down takes another admin, and the tenant keeps an active admin (the last-admin check stays as a second guard).
  The checks read the caller's role inside the transaction that holds the tenant lock, so a concurrent change to the caller's own role cannot slip past them.
  The screens offer only what the API accepts: actions, tags and roles beyond the caller's access are disabled, and their own role is not editable.

### Permission checks

- The guard loads the caller's role on every request (one query) and puts its access on the request context, so a role change applies to the next request, and a deactivated membership is refused at once.
- Every endpoint declares exactly one of `@Public()`, `@Permission(module, action)` (optionally also for API keys), `@SignedIn()` (the caller's own data, or data the service filters) or `@AdapterOnly()`.
  An endpoint without a declaration is refused, and the equivalence test fails, so a new endpoint cannot be open by accident.
- The three access layers of domain model 5 stay: tenant (every query filters by `tenant_id`), project membership (`ProjectAccessService`, except roles that see every project), role permissions (the guard).
- `GET /auth/me` returns the access, and the web app's `useAccess()` offers only what the API will accept: navigation, buttons and editable cells follow `can(module, action)`.

### Field visibility

- **Sensitivity tags**: `contract_money` (what the customer pays: BOQ rates and amounts, contract and variation values, bills, receipts, planned and earned value, cash in), `cost` (budget rates and amounts, budget cost, payments, cash out) and `margin` (contract minus cost, net cash).
  Margin needs both other tags.
- **Registry**: `packages/shared/src/sensitivity.ts` lists the sensitive fields of every record the API returns, by entity and field name (`SENSITIVE_FIELDS`). A field's tag can depend on the row (a cash forecast line is contract money coming in and cost going out).
  The records of entities with a metadata definition (BOQ items, allocations, activities) take their tags from the definition's fields (ADR 0021); other records are listed by hand.
- **Responses**: each endpoint that returns sensitive records declares where they are with `@Redact({ path: entity })`; a global interceptor sets every field whose tag the role lacks to null.
  Paths are dot-separated, with `[]` for arrays, so one declaration covers nested records (a bill's lines and receipts).
- **Coverage is checked**: `test/redaction-coverage.test.ts` finds every route through Nest's metadata and reads each handler's return type with the TypeScript checker.
  Any property named like a tagged field must sit under a tagged field of the entity its `@Redact` declares at that path, or be listed in the test as reviewed (a column index named `rate`, a count named `received`, an untyped GeoJSON geometry); a `@Redact` path that is not in the response fails too.
  The check goes by field names, so it cannot see money in untyped cells or in files: the BOQ import analysis blanks the sample cells of the columns mapped to rate, amount and budget rate for a role without their tag, and Excel and PDF follow the registry where they are built.
- **Excel exports** are built from the entity definitions (ADR 0021): the columns are the fields the role sees, so a hidden field has no column at all rather than an empty one.
  Import templates follow the same rule.
- **Reports**: the internal period report needs `contract_money`; its budget cost and margin columns and figures appear only with `cost` and `margin`. The customer version never has money.
- **Text**: approval titles carry no amounts any more (a running bill was titled "claim of ..."), since task lists show them to everyone; the migration strips existing ones.
- **Screens** read the access and leave out columns, tiles and cards the role does not see, or show one "your role does not show these amounts" note on a screen that is all money (running bills, cash forecast); counts and percentages take the place of values where they make sense.
- Adapters (API keys) see no sensitive fields; the endpoints they may call carry none.

### Approvals

- Each approvable record type names its module (`boq`, `variations`, `measurements`, `bills`).
  An approver of a step is the named person or anyone with the named role on the project, **and only if their role has approve on that module**; deciding to reject or ask for changes also needs reject.
  So removing approve from the project manager role stops those people getting BOQ approval tasks and deciding BOQ approvals, while they still approve variations.
  The admin role, which always has every action, may decide every step whatever it names (2026-12-15, see the amendment in ADR 0011).
- The workflow editor lists every role and marks the ones that cannot approve the record type.
- Approve and reject go to every system role, as before: who is asked is the workflow's choice (ADR 0011).

## Consequences

- Adding a module or action is a code change in `MODULES`; existing roles do not get it until an admin grants it (admins always do). A data migration can grant it to system roles where the old behaviour needs it.
- Adding an endpoint means choosing its permission, and if it returns money, adding the fields to `SENSITIVE_FIELDS` and a `@Redact` declaration. The redaction coverage test fails until it does, and the roles test scans the money screens of a role without money for any non-null tagged field.
- Module help texts on the role screen and the sensitivity tag help live in shared config with `{label key}` placeholders, filled through the label helper (`withLabels`), so terminology renames them like every other screen.
- Entity definitions (ADR 0021) carry the field tags of BOQ items, allocations and activities, and every Excel export is built from them; the BOQ export keeps its columns.
- The site engineer now sees no money anywhere. Before, the web app hid it on the BOQ, variations, item position and measurements, but showed it on running bills, the cash forecast, the cash flow card and the home screens; the API never hid it.
- Party scoping and location scoping (domain model 5) are not built (shortcut 69).
- Approval workflow thresholds (the amount from which a step applies) are contract money (`approval_step`), on workflows and on the steps of approval requests.
  A role without it sees them empty, and may not set them, nor save or reset a workflow that has them, which would drop thresholds it cannot see.
