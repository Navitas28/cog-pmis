# ADR 0049 - Deleting a project for good

Date: 2026-12-28.
Status: accepted.

## Context

There was no way to remove a project: a wrong or test project stayed in the portfolio forever.
Only a failed project import deleted its project, and a reverted one archived it (ADR 0026).
Business records are otherwise cancelled, not deleted (domain model, principle 7), so deleting a project with bills in it needed a decision.
The product owner decided: an admin may delete any project, permanently, after one confirmation.

## Decision

- **Any project, for good.** Nothing in it blocks the deletion: confirmed BOQ items, progress, bills, orders, payments and closed periods go with it. An archived project can be deleted too.
  The only refusal is a project whose import is still being saved.
- **Admins only, by role.** The API checks the admin role itself and answers 403 to anyone else.
  It is not a module action, so it never shows in the role editor and a custom role cannot be given it.
- **One question first.** The popup says the deletion is permanent and lists what will be lost with counts (`GET /projects/:projectId/deletion`). There is no code to type.
- **One transaction.** `DELETE /projects/:projectId` locks the project row, empties the tables whose foreign keys do not cascade in a fixed order (`FIRST` in `project-deletion.service.ts`), deletes the project, which cascades to the rest, and writes the audit entry.
  The files under the project's prefix, and those of the project import that made it, go after the commit.
- **What stays.** The audit log: a `delete` entry with the project's fields and its record counts, and every earlier entry. Company records: parties, calendars, roles, people.
- **Background jobs are left alone.** Every handler looks its record up first and stops when it is gone.

## Alternatives

- **Recoverable (hide and restore).** Recommended first, since a mistake destroys billing history; the product owner wants a real deletion.
- **Refuse a project with work in it.** Chosen for a moment, then dropped: the admin decides.

## Consequences

- A deletion cannot be undone except from a database backup, and files not at all (shortcut 179).
- A new table whose foreign key to another project record does not cascade must be added to `FIRST`; the test that deletes the seeded demo projects fails until it is.
